mod snapshot;
#[cfg(test)]
mod tests;

pub use snapshot::OverlaySnapshot;

use futures_util::stream;
use http_body_util::{combinators::UnsyncBoxBody, BodyExt, Full, StreamBody};
use hyper::body::{Bytes, Frame, Incoming};
use hyper::header::{
    CACHE_CONTROL, CONNECTION, CONTENT_SECURITY_POLICY, CONTENT_TYPE, HOST, ORIGIN,
};
use hyper::server::conn::http1;
use hyper::service::service_fn;
use hyper::{Method, Request, Response, StatusCode};
use hyper_util::rt::{TokioIo, TokioTimer};
use serde::Serialize;
use std::convert::Infallible;
use std::io;
use std::net::{Ipv4Addr, TcpListener};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::{broadcast, Semaphore};

const DEFAULT_PORT: u16 = 18181;
const BIND_ADDRESS: Ipv4Addr = Ipv4Addr::LOCALHOST;
const PING_INTERVAL: Duration = Duration::from_secs(12);
// Let active HTTP connections send the last transparent frame before the process closes.
pub const SHUTDOWN_DELAY: Duration = Duration::from_millis(150);

#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OverlayStatus {
    port: Option<u16>,
    fallback: bool,
    error: Option<String>,
}

pub struct OverlayAssets {
    html: Bytes,
    js: Bytes,
    css: Bytes,
}

impl OverlayAssets {
    pub fn load(app: &tauri::App) -> Self {
        let mut assets = Self::from_sources();
        let resolver = app.asset_resolver();
        for (path, target) in [
            ("overlay.html", &mut assets.html),
            ("overlay-assets/overlay.js", &mut assets.js),
            ("overlay-assets/overlay.css", &mut assets.css),
        ] {
            // The resolver can fall back to index.html for missing paths.
            if resolver
                .iter()
                .any(|(key, _)| key.trim_start_matches('/') == path)
            {
                if let Some(asset) = resolver.get(path.into()) {
                    *target = Bytes::from(asset.bytes);
                }
            }
        }
        assets
    }

    fn from_sources() -> Self {
        Self {
            html: Bytes::from_static(include_bytes!("../../overlay.html")),
            js: Bytes::from_static(include_bytes!("../../public/overlay-assets/overlay.js")),
            css: Bytes::from_static(include_bytes!("../../public/overlay-assets/overlay.css")),
        }
    }
}

struct Server {
    port: u16,
    snapshots: Arc<Mutex<SnapshotFeed>>,
    listener: Option<tauri::async_runtime::JoinHandle<()>>,
}

struct SnapshotFeed {
    latest: Bytes,
    updates: Option<broadcast::Sender<Bytes>>,
}

impl SnapshotFeed {
    fn publish(&mut self, event: Bytes) {
        if self.latest != event {
            self.latest = event;
            if let Some(updates) = &self.updates {
                let _ = updates.send(self.latest.clone());
            }
        }
    }

    fn subscribe(&self) -> (Bytes, Option<broadcast::Receiver<Bytes>>) {
        (
            self.latest.clone(),
            self.updates.as_ref().map(|updates| updates.subscribe()),
        )
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.stop();
    }
}

impl Server {
    fn stop(&mut self) -> Option<tauri::async_runtime::JoinHandle<()>> {
        let listener = self.listener.take()?;
        let mut feed = self.snapshots.lock().unwrap();
        feed.publish(snapshot_event(&OverlaySnapshot::idle()).expect("idle snapshot serializes"));
        feed.updates = None;
        listener.inner().abort();
        Some(listener)
    }
}

#[derive(Default)]
struct ServiceState {
    server: Option<Server>,
    error: Option<String>,
    shutting_down: bool,
}

pub struct OverlayService {
    assets: Arc<OverlayAssets>,
    state: Mutex<ServiceState>,
    enable_lock: tokio::sync::Mutex<()>,
}

impl OverlayService {
    pub fn new(assets: OverlayAssets) -> Self {
        Self {
            assets: Arc::new(assets),
            state: Mutex::default(),
            enable_lock: tokio::sync::Mutex::default(),
        }
    }

    pub fn status(&self) -> OverlayStatus {
        self.state.lock().unwrap().status()
    }

    pub async fn set_enabled(&self, enabled: bool) -> OverlayStatus {
        let _operation = self.enable_lock.lock().await;
        let stopped = {
            let mut state = self.state.lock().unwrap();
            if state.shutting_down {
                return OverlayStatus::default();
            }
            state.error = None;
            if enabled && state.server.is_none() {
                match Server::start(DEFAULT_PORT, self.assets.clone()) {
                    Ok(server) => state.server = Some(server),
                    Err(error) => state.error = Some(error.to_string()),
                }
            }
            if enabled {
                None
            } else {
                state.server.take().and_then(|mut server| server.stop())
            }
        };
        if let Some(listener) = stopped {
            // Release the listening socket before a subsequent enable can try the same port.
            let _ = listener.await;
        }
        self.status()
    }

    pub fn update(&self, snapshot: OverlaySnapshot) -> Result<(), String> {
        let event = snapshot_event(&snapshot.sanitize()?).map_err(|error| error.to_string())?;
        if let Some(server) = &self.state.lock().unwrap().server {
            server.snapshots.lock().unwrap().publish(event);
        }
        Ok(())
    }

    pub fn shutdown(&self) -> bool {
        let mut state = self.state.lock().unwrap();
        state.shutting_down = true;
        state.server.take().is_some()
    }
}

impl ServiceState {
    fn status(&self) -> OverlayStatus {
        let port = self.server.as_ref().map(|server| server.port);
        OverlayStatus {
            port,
            fallback: port.is_some_and(|port| port != DEFAULT_PORT),
            error: self.error.clone(),
        }
    }
}

fn bind(preferred_port: u16) -> io::Result<TcpListener> {
    match TcpListener::bind((BIND_ADDRESS, preferred_port)) {
        Err(error) if error.kind() == io::ErrorKind::AddrInUse => {
            TcpListener::bind((BIND_ADDRESS, 0))
        }
        result => result,
    }
}

impl Server {
    fn start(preferred_port: u16, assets: Arc<OverlayAssets>) -> io::Result<Self> {
        let listener = bind(preferred_port)?;
        let port = listener.local_addr()?.port();
        listener.set_nonblocking(true)?;
        let runtime = tauri::async_runtime::handle();
        let _entered = runtime.inner().enter();
        let listener = tokio::net::TcpListener::from_std(listener)?;
        let snapshots = Arc::new(Mutex::new(SnapshotFeed {
            latest: snapshot_event(&OverlaySnapshot::idle())?,
            updates: Some(broadcast::channel(16).0),
        }));
        let listener = runtime.spawn(serve(listener, port, assets, snapshots.clone()));
        Ok(Self {
            port,
            snapshots,
            listener: Some(listener),
        })
    }
}

type Body = UnsyncBoxBody<Bytes, Infallible>;

async fn serve(
    listener: tokio::net::TcpListener,
    port: u16,
    assets: Arc<OverlayAssets>,
    snapshots: Arc<Mutex<SnapshotFeed>>,
) {
    let slots = Arc::new(Semaphore::new(32));
    let host: Arc<str> = format!("{BIND_ADDRESS}:{port}").into();
    let origin: Arc<str> = format!("http://{host}").into();
    loop {
        let socket = match listener.accept().await {
            Ok((socket, _)) => socket,
            Err(_) => {
                tokio::time::sleep(Duration::from_millis(100)).await;
                continue;
            }
        };
        let Ok(slot) = slots.clone().try_acquire_owned() else {
            continue;
        };
        let (assets, snapshots, host, origin) = (
            assets.clone(),
            snapshots.clone(),
            host.clone(),
            origin.clone(),
        );
        tokio::spawn(async move {
            let _slot = slot;
            let service = service_fn(move |request| {
                std::future::ready(Ok::<_, Infallible>(respond(
                    request, &host, &origin, &assets, &snapshots,
                )))
            });
            let _ = http1::Builder::new()
                .keep_alive(false)
                .max_buf_size(8_192)
                .timer(TokioTimer::new())
                .header_read_timeout(Duration::from_secs(5))
                .serve_connection(TokioIo::new(socket), service)
                .await;
        });
    }
}

fn respond(
    request: Request<Incoming>,
    host: &str,
    origin: &str,
    assets: &OverlayAssets,
    snapshots: &Arc<Mutex<SnapshotFeed>>,
) -> Response<Body> {
    let headers = request.headers();
    let (status, content_type, body) = if headers.get(HOST).and_then(|value| value.to_str().ok())
        != Some(host)
        || headers.get(ORIGIN).is_some_and(|value| value != origin)
    {
        (StatusCode::FORBIDDEN, "text/plain", full(""))
    } else if request.method() != Method::GET {
        (StatusCode::METHOD_NOT_ALLOWED, "text/plain", full(""))
    } else {
        match request.uri().path() {
            "/overlay" => (
                StatusCode::OK,
                "text/html; charset=utf-8",
                full(assets.html.clone()),
            ),
            "/overlay-assets/overlay.js" => (
                StatusCode::OK,
                "text/javascript; charset=utf-8",
                full(assets.js.clone()),
            ),
            "/overlay-assets/overlay.css" => (
                StatusCode::OK,
                "text/css; charset=utf-8",
                full(assets.css.clone()),
            ),
            "/health" => (StatusCode::OK, "text/plain; charset=utf-8", full("ok")),
            "/events" => (
                StatusCode::OK,
                "text/event-stream",
                event_body(snapshots.clone()),
            ),
            _ => (StatusCode::NOT_FOUND, "text/plain", full("")),
        }
    };
    Response::builder()
        .status(status)
        .header(CACHE_CONTROL, "no-store")
        .header(CONNECTION, "close")
        .header(CONTENT_TYPE, content_type)
        .header(CONTENT_SECURITY_POLICY, "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'")
        .header("X-Content-Type-Options", "nosniff")
        .body(body)
        .expect("static response headers")
}

fn full(bytes: impl Into<Bytes>) -> Body {
    Full::new(bytes.into()).boxed_unsync()
}

fn snapshot_event(snapshot: &OverlaySnapshot) -> serde_json::Result<Bytes> {
    let json = serde_json::to_string(snapshot)?;
    Ok(Bytes::from(format!("event: snapshot\ndata: {json}\n\n")))
}

fn event_body(snapshots: Arc<Mutex<SnapshotFeed>>) -> Body {
    let (latest, updates) = snapshots.lock().unwrap().subscribe();
    let events = stream::unfold(
        (snapshots, Some(latest), updates),
        |(snapshots, first, mut updates)| async move {
            let event = if let Some(first) = first {
                first
            } else {
                tokio::select! {
                    biased;
                    change = updates.as_mut()?.recv() => match change {
                        Ok(event) => event,
                        Err(broadcast::error::RecvError::Closed) => return None,
                        Err(broadcast::error::RecvError::Lagged(_)) => {
                            let (latest, subscribed) = snapshots.lock().unwrap().subscribe();
                            updates = subscribed;
                            latest
                        }
                    },
                    _ = tokio::time::sleep(PING_INTERVAL) => Bytes::from_static(b": ping\n\n")
                }
            };
            Some((Ok(Frame::data(event)), (snapshots, None, updates)))
        },
    );
    StreamBody::new(events).boxed_unsync()
}
