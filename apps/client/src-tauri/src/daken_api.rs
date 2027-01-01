use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::time::Duration;
use tauri::{AppHandle, Emitter, State};
use tokio::{sync::watch, time};
use tokio_tungstenite::{connect_async, tungstenite::Message};

const PLAY_INTERVAL: Duration = Duration::from_millis(750);
const INITIAL_RETRY: Duration = Duration::from_millis(500);
const MAX_RETRY: Duration = Duration::from_secs(8);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(3);

#[derive(Clone, Default, PartialEq, Eq)]
struct Configuration {
    revision: String,
    port: Option<u16>,
}

pub struct DakenApiClientManager(watch::Sender<Configuration>);

impl DakenApiClientManager {
    pub fn new(app: AppHandle) -> Self {
        let (sender, receiver) = watch::channel(Configuration::default());
        tauri::async_runtime::spawn(run(receiver, move |event| {
            let _ = match event {
                Event::Status(payload) => app.emit("daken-api-status", &payload),
                Event::Play(payload) => app.emit("daken-api-play", &payload),
                Event::Result(payload) => app.emit("daken-api-result", &payload),
                Event::Screen(payload) => app.emit("daken-api-screen", &payload),
                Event::Select(payload) => app.emit("daken-api-select", &payload),
            };
        }));
        Self(sender)
    }
}

#[tauri::command]
pub async fn fetch_daken_api_state(port: u16) -> Result<Value, String> {
    if port == 0 {
        return Err("Invalid local API port".into());
    }
    // The local API is loopback-only, including when the machine uses an HTTP proxy.
    reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(CONNECT_TIMEOUT)
        .build()
        .map_err(|error| error.to_string())?
        .get(format!("http://127.0.0.1:{port}/api/v1/state"))
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|error| error.to_string())?
        .json()
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn fetch_daken_api_snapshot(port: u16) -> Result<Value, String> {
    if port == 0 {
        return Err("Invalid local API port".into());
    }
    time::timeout(CONNECT_TIMEOUT, read_daken_snapshot(port))
        .await
        .map_err(|_| "Local API snapshot timed out".to_string())?
}

async fn read_daken_snapshot(port: u16) -> Result<Value, String> {
    let endpoint = format!("ws://127.0.0.1:{port}/api/v1?topics=screen,select");
    let (mut socket, _) = connect_async(endpoint).await.map_err(|error| error.to_string())?;
    let mut snapshot = serde_json::Map::new();
    let mut session = None;
    while let Some(message) = socket.next().await {
        let message = message.map_err(|error| error.to_string())?;
        if let Message::Ping(_) = message {
            socket.flush().await.map_err(|error| error.to_string())?;
        }
        let Message::Text(text) = message else { continue };
        let Ok(envelope) = serde_json::from_str::<Envelope>(&text) else { continue };
        if envelope.version != 1 || !envelope.data.is_object()
            || !matches!(envelope.topic.as_str(), "screen" | "select")
        {
            continue;
        }
        if session.as_ref() != Some(&envelope.session_id) {
            snapshot.clear();
            session = Some(envelope.session_id.clone());
        }
        snapshot.insert(envelope.topic.clone(), serde_json::to_value(envelope).map_err(|error| error.to_string())?);
        if snapshot.len() == 2 {
            return Ok(Value::Object(snapshot));
        }
    }
    Err("Local API snapshot was incomplete".into())
}

#[tauri::command]
pub fn configure_daken_api(
    manager: State<'_, DakenApiClientManager>,
    port: Option<u16>,
    revision: String,
) -> Result<(), &'static str> {
    if port == Some(0) {
        return Err("Invalid local API port");
    }
    let next = Configuration { revision, port };
    manager.0.send_replace(next);
    Ok(())
}

#[derive(Debug, Deserialize, Serialize)]
struct Envelope {
    version: u32,
    #[serde(rename = "type")]
    topic: String,
    session_id: String,
    play_id: Option<String>,
    sequence: u64,
    timestamp_ms: u64,
    data: Value,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Status {
    revision: String,
    connection: u64,
    connected: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ResultUpdate {
    revision: String,
    connection: u64,
    snapshot: bool,
    envelope: Envelope,
}

#[derive(Debug, Serialize)]
struct ScreenUpdate {
    revision: String,
    connection: u64,
    snapshot: bool,
    envelope: Envelope,
}

#[derive(Debug, Serialize)]
struct SelectUpdate {
    revision: String,
    connection: u64,
    snapshot: bool,
    envelope: Envelope,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct PlayUpdate {
    revision: String,
    connection: u64,
    first_note_at_ms: Option<u64>,
    envelope: Envelope,
}

enum Event {
    Status(Status),
    Play(PlayUpdate),
    Result(ResultUpdate),
    Screen(ScreenUpdate),
    Select(SelectUpdate),
}

#[derive(Default)]
struct FirstNote {
    play: Option<(String, String)>,
    at_ms: Option<u64>,
}

impl FirstNote {
    fn observe(&mut self, envelope: &Envelope) -> Option<u64> {
        if envelope.data["active"].as_bool() == Some(false)
            && self.play.as_ref().is_some_and(|(session, id)| {
                session == &envelope.session_id
                    && envelope.play_id.as_ref().is_none_or(|play_id| play_id == id)
            })
        {
            // Capture can go dark before the valid terminal observation arrives.
            if envelope.data["valid"].as_bool() == Some(true) {
                self.play = None;
                return self.at_ms.take();
            }
            return None;
        }
        let play = envelope
            .play_id
            .as_ref()
            .map(|id| (&envelope.session_id, id));
        if self.play.as_ref().map(|(session, id)| (session, id)) != play {
            self.play = play.map(|(session, id)| (session.clone(), id.clone()));
            self.at_ms = None;
        }
        if envelope.data["active"].as_bool() != Some(true) || self.play.is_none() {
            self.at_ms = None;
            self.play = None;
            return None;
        }
        if self.at_ms.is_none()
            && envelope.data["valid"].as_bool() == Some(true)
            && ["pg", "gr", "gd", "bd", "pr"].iter().any(|judge| {
                envelope.data["judge"][*judge]
                    .as_u64()
                    .is_some_and(|value| value > 0)
            })
        {
            self.at_ms = Some(
                envelope.data["observed_at_ms"]
                    .as_u64()
                    .unwrap_or(envelope.timestamp_ms),
            );
        }
        self.at_ms
    }
}

async fn run(mut settings: watch::Receiver<Configuration>, emit: impl Fn(Event)) {
    let mut connection = 0;
    loop {
        let Configuration { revision, port } = settings.borrow_and_update().clone();
        if let Some(port) = port {
            tokio::select! {
                biased;
                changed = settings.changed() => {
                    if changed.is_err() { return; }
                }
                () = reconnect(port, &revision, &mut connection, &emit) => {}
            }
        } else if settings.changed().await.is_err() {
            return;
        }
    }
}

async fn reconnect(port: u16, revision: &str, connection: &mut u64, emit: &impl Fn(Event)) {
    let endpoint = format!("ws://127.0.0.1:{port}/api/v1?topics=play,result,screen,select");
    let mut retry = INITIAL_RETRY;
    loop {
        // The URL-only request adds the WS headers and no Origin.
        if let Ok(Ok((mut socket, _))) =
            time::timeout(CONNECT_TIMEOUT, connect_async(&endpoint)).await
        {
            *connection += 1;
            emit(Event::Status(Status {
                revision: revision.into(),
                connection: *connection,
                connected: true,
            }));
            let mut first_note = FirstNote::default();
            let mut first_result = true;
            let mut first_screen = true;
            let mut first_select = true;
            let mut pending_start = None;
            let mut pending_play = None;
            let mut play_is_usable = false;
            let connected_at = time::Instant::now();
            let mut tick = time::interval_at(connected_at + PLAY_INTERVAL, PLAY_INTERVAL);
            tick.set_missed_tick_behavior(time::MissedTickBehavior::Skip);
            loop {
                tokio::select! {
                    biased;
                    _ = tick.tick() => {
                        if let Some(update) = pending_start.take().or_else(|| pending_play.take()) {
                            emit(Event::Play(update));
                        }
                    }
                    message = socket.next() => {
                        match message {
                            Some(Ok(Message::Text(text))) => {
                                let Ok(envelope) = serde_json::from_str::<Envelope>(&text) else { continue };
                                if envelope.version != 1 || !envelope.data.is_object() { continue; }
                                match envelope.topic.as_str() {
                                    "play" => {
                                        let previous_start = first_note.at_ms;
                                        let first_note_at_ms = first_note.observe(&envelope);
                                        let usable = envelope.data["active"].as_bool() == Some(true)
                                            && envelope.data["valid"].as_bool() == Some(true);
                                        let update = PlayUpdate {
                                            revision: revision.into(), connection: *connection,
                                            first_note_at_ms, envelope,
                                        };
                                        if !usable {
                                            let finished = update.envelope.data["active"].as_bool()
                                                == Some(false)
                                                && update.envelope.data["valid"].as_bool() == Some(true);
                                            if finished {
                                                pending_start = None;
                                                pending_play = None;
                                            } else {
                                                for pending in [pending_start.take(), pending_play.take()]
                                                    .into_iter()
                                                    .flatten()
                                                {
                                                    emit(Event::Play(pending));
                                                }
                                            }
                                            if play_is_usable || (finished && first_note_at_ms.is_some()) {
                                                emit(Event::Play(update));
                                            }
                                        } else if first_note_at_ms.is_some() && previous_start != first_note_at_ms {
                                            // Preserve the sample at the origin even if a newer sample arrives before the tick.
                                            pending_start = Some(update);
                                            pending_play = None;
                                        } else {
                                            pending_play = Some(update);
                                        }
                                        play_is_usable = usable;
                                    }
                                    "result" => {
                                        let snapshot = std::mem::take(&mut first_result);
                                        if envelope.data["status"] == "confirmed" {
                                            emit(Event::Result(ResultUpdate { revision: revision.into(), connection: *connection, snapshot, envelope }));
                                        }
                                    }
                                    "screen" => emit(Event::Screen(ScreenUpdate {
                                        revision: revision.into(), connection: *connection,
                                        snapshot: std::mem::take(&mut first_screen), envelope,
                                    })),
                                    "select" if envelope.data.get("music").is_some_and(|music| music.is_null() || music.is_object()) => {
                                        emit(Event::Select(SelectUpdate {
                                            revision: revision.into(), connection: *connection,
                                            snapshot: std::mem::take(&mut first_select), envelope,
                                        }));
                                    }
                                    _ => {}
                                }
                            }
                            Some(Ok(Message::Ping(_))) => {
                                if socket.flush().await.is_err() { break; }
                            }
                            Some(Ok(Message::Close(_))) | Some(Err(_)) | None => break,
                            _ => {}
                        }
                    }
                }
            }
            // Keep backing off when a server repeatedly accepts and immediately closes.
            if connected_at.elapsed() >= MAX_RETRY {
                retry = INITIAL_RETRY;
            }
        }
        emit(Event::Status(Status {
            revision: revision.into(),
            connection: *connection,
            connected: false,
        }));
        time::sleep(retry).await;
        retry = (retry * 2).min(MAX_RETRY);
    }
}

#[cfg(test)]
mod tests;
