use super::*;
use serde_json::{json, Value};

fn http() -> reqwest::Client {
    reqwest::Client::builder().no_proxy().build().unwrap()
}

async fn open_service() -> (OverlayService, String) {
    let service = OverlayService::new(OverlayAssets::from_sources());
    assert!(service.status().port.is_none());
    let status = service.set_enabled(true).await;
    assert!(status.error.is_none());
    let url = format!("http://127.0.0.1:{}", status.port.unwrap());
    (service, url)
}

#[test]
fn binds_to_ipv4_loopback_and_falls_back_from_default_port() {
    let occupied = match TcpListener::bind((Ipv4Addr::LOCALHOST, DEFAULT_PORT)) {
        Ok(socket) => Some(socket),
        Err(error) if error.kind() == io::ErrorKind::AddrInUse => None,
        Err(error) => panic!("failed to reserve preferred port: {error}"),
    };
    let fallback = bind(DEFAULT_PORT).unwrap();
    let address = fallback.local_addr().unwrap();
    assert_eq!(address.ip(), Ipv4Addr::LOCALHOST);
    assert_ne!(address.port(), DEFAULT_PORT);
    assert_ne!(address.port(), 0);
    assert_eq!(
        TcpListener::bind(address).unwrap_err().kind(),
        io::ErrorKind::AddrInUse
    );
    drop(occupied);
}

#[tokio::test]
async fn serves_overlay_assets_and_health_on_the_reported_port() {
    let (_service, url) = open_service().await;
    let client = http();
    let page = client
        .get(format!("{url}/overlay?layout=board"))
        .send()
        .await
        .unwrap();
    assert_eq!(page.status(), StatusCode::OK);
    assert_eq!(page.headers()[CONTENT_TYPE], "text/html; charset=utf-8");
    assert!(page.text().await.unwrap().contains("id=\"overlay\" hidden"));
    let script = client
        .get(format!("{url}/overlay-assets/overlay.js"))
        .send()
        .await
        .unwrap();
    assert_eq!(script.status(), StatusCode::OK);
    assert!(script
        .text()
        .await
        .unwrap()
        .contains("new EventSource(\"/events\")"));
    let css = client
        .get(format!("{url}/overlay-assets/overlay.css"))
        .send()
        .await
        .unwrap();
    assert!(css
        .text()
        .await
        .unwrap()
        .contains("background: transparent"));
    let health = client.get(format!("{url}/health")).send().await.unwrap();
    assert_eq!(health.text().await.unwrap(), "ok");

    let foreign_host = client
        .get(format!("{url}/events"))
        .header(HOST, "external.example")
        .send()
        .await
        .unwrap();
    assert_eq!(foreign_host.status(), StatusCode::FORBIDDEN);
    let foreign_origin = client
        .get(format!("{url}/events"))
        .header(ORIGIN, "https://external.example")
        .send()
        .await
        .unwrap();
    assert_eq!(foreign_origin.status(), StatusCode::FORBIDDEN);
    assert_eq!(
        client
            .get(format!("{url}/index.html"))
            .send()
            .await
            .unwrap()
            .status(),
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        client
            .post(format!("{url}/events"))
            .send()
            .await
            .unwrap()
            .status(),
        StatusCode::METHOD_NOT_ALLOWED
    );
}

fn lobby() -> Value {
    let mut lobby = serde_json::to_value(OverlaySnapshot::idle()).unwrap();
    lobby["active"] = json!(true);
    lobby["phase"] = json!("LOBBY");
    lobby
}

async fn next_snapshot(response: &mut reqwest::Response, buffer: &mut String) -> Value {
    tokio::time::timeout(Duration::from_secs(2), async {
        loop {
            if let Some(end) = buffer.find("\n\n") {
                let event: String = buffer.drain(..end + 2).collect();
                if let Some(json) = event.strip_prefix("event: snapshot\ndata: ") {
                    return serde_json::from_str(json.trim_end()).unwrap();
                }
            } else {
                let data = response
                    .chunk()
                    .await
                    .unwrap()
                    .expect("SSE ended before the snapshot");
                buffer.push_str(std::str::from_utf8(&data).unwrap());
            }
        }
    })
    .await
    .expect("snapshot did not arrive")
}

#[tokio::test]
async fn sse_sends_latest_snapshot_then_updates_and_clears_on_shutdown() {
    let (service, url) = open_service().await;
    let first = lobby();
    service
        .update(serde_json::from_value(first.clone()).unwrap())
        .unwrap();
    let mut first_viewer = http().get(format!("{url}/events")).send().await.unwrap();
    assert_eq!(first_viewer.headers()[CONTENT_TYPE], "text/event-stream");
    let mut first_buffer = String::new();
    assert_eq!(
        next_snapshot(&mut first_viewer, &mut first_buffer).await,
        first
    );

    let mut second = first;
    second["phase"] = json!("SELECTING");
    service
        .update(serde_json::from_value(second.clone()).unwrap())
        .unwrap();
    let mut third = second.clone();
    third["phase"] = json!("PLAYING");
    service
        .update(serde_json::from_value(third.clone()).unwrap())
        .unwrap();
    assert_eq!(
        next_snapshot(&mut first_viewer, &mut first_buffer).await,
        second
    );
    assert_eq!(
        next_snapshot(&mut first_viewer, &mut first_buffer).await,
        third
    );
    let mut second_viewer = http().get(format!("{url}/events")).send().await.unwrap();
    let mut second_buffer = String::new();
    assert_eq!(
        next_snapshot(&mut second_viewer, &mut second_buffer).await,
        third
    );

    assert!(service.shutdown());
    assert!(service.status().port.is_none());
    for (viewer, buffer) in [
        (&mut first_viewer, &mut first_buffer),
        (&mut second_viewer, &mut second_buffer),
    ] {
        let idle = next_snapshot(viewer, buffer).await;
        assert_eq!(idle["active"], false);
        assert_eq!(idle["phase"], "IDLE");
    }
}

#[tokio::test]
async fn sse_preserves_pending_and_confirmed_event_round_counts() {
    let (service, url) = open_service().await;
    let mut event = lobby();
    event["roomMode"] = json!("HOST_EVENT");
    event["phase"] = json!("FINAL");
    event["round"] = json!({ "current": null, "total": null });
    service
        .update(serde_json::from_value(event.clone()).unwrap())
        .unwrap();

    let mut viewer = http().get(format!("{url}/events")).send().await.unwrap();
    let mut buffer = String::new();
    assert_eq!(next_snapshot(&mut viewer, &mut buffer).await, event);

    event["round"] = json!({ "current": 2, "total": 2, "label": "TRACK 2 / 2" });
    service
        .update(serde_json::from_value(event.clone()).unwrap())
        .unwrap();
    assert_eq!(next_snapshot(&mut viewer, &mut buffer).await, event);
}

#[test]
fn rejects_extra_and_missing_required_fields_at_the_native_boundary() {
    let mut extra = lobby();
    extra["roomId"] = json!("private-room");
    assert!(serde_json::from_value::<OverlaySnapshot>(extra).is_err());
    let mut nested = lobby();
    nested["round"]["joinCode"] = json!("private-code");
    assert!(serde_json::from_value::<OverlaySnapshot>(nested).is_err());
    for field in ["current", "total"] {
        let mut missing = lobby();
        missing["round"].as_object_mut().unwrap().remove(field);
        assert!(serde_json::from_value::<OverlaySnapshot>(missing).is_err());
    }
}
