use super::*;
use serde_json::json;
use tokio::{io::{AsyncReadExt, AsyncWriteExt}, net::TcpListener, sync::mpsc};
use tokio_tungstenite::{
    accept_hdr_async,
    tungstenite::handshake::server::{Request, Response},
};

fn frame(topic: &str, sequence: u64, data: Value) -> Message {
    Message::Text(
        json!({
            "version": 1, "type": topic, "sequence": sequence,
            "session_id": "session", "play_id": "play", "timestamp_ms": 1000 + sequence,
            "data": data,
        })
        .to_string()
        .into(),
    )
}

#[test]
fn first_note_is_scoped_to_active_play_and_session() {
    let mut play: Envelope = serde_json::from_value(json!({
        "version": 1, "type": "play", "session_id": "first", "play_id": "play",
        "sequence": 1, "timestamp_ms": 850,
        "data": {"active": true, "valid": true, "judge": {"pr": 1}, "observed_at_ms": 800},
    }))
    .unwrap();
    let mut first = FirstNote::default();
    assert_eq!(first.observe(&play), Some(800));
    play.data["observed_at_ms"] = json!(900);
    assert_eq!(first.observe(&play), Some(800));
    play.data["active"] = json!(false);
    assert_eq!(first.observe(&play), Some(800));
    play.data["active"] = json!(true);
    assert_eq!(first.observe(&play), Some(900));
    play.session_id = "second".into();
    play.data["observed_at_ms"] = json!(1000);
    assert_eq!(first.observe(&play), Some(1000));
    play.play_id = Some("another-play".into());
    play.data["observed_at_ms"] = json!(1100);
    assert_eq!(first.observe(&play), Some(1100));
}

#[test]
fn terminal_frame_with_null_play_id_keeps_only_the_same_sessions_first_note() {
    let mut envelope: Envelope = serde_json::from_value(json!({
        "version": 1, "type": "play", "session_id": "session", "play_id": "play",
        "sequence": 1, "timestamp_ms": 850,
        "data": {"active": true, "valid": true, "judge": {"pg": 1}, "observed_at_ms": 800},
    }))
    .unwrap();
    let mut first = FirstNote::default();
    assert_eq!(first.observe(&envelope), Some(800));

    envelope.play_id = None;
    envelope.data["active"] = json!(false);
    envelope.data["valid"] = json!(false);
    assert_eq!(first.observe(&envelope), None);
    envelope.data["valid"] = json!(true);
    assert_eq!(first.observe(&envelope), Some(800));
    assert_eq!(first.observe(&envelope), None);

    envelope.play_id = Some("play".into());
    envelope.data["active"] = json!(true);
    assert_eq!(first.observe(&envelope), Some(800));
    envelope.session_id = "other-session".into();
    envelope.play_id = None;
    envelope.data["active"] = json!(false);
    assert_eq!(first.observe(&envelope), None);
}

async fn listener() -> (TcpListener, u16) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    (listener, port)
}

async fn accept(
    listener: &TcpListener,
) -> tokio_tungstenite::WebSocketStream<tokio::net::TcpStream> {
    let (stream, _) = time::timeout(Duration::from_secs(5), listener.accept())
        .await
        .unwrap()
        .unwrap();
    accept_hdr_async(stream, |request: &Request, response: Response| {
        assert_eq!(request.uri(), "/api/v1?topics=play,result,screen,select");
        assert!(!request.headers().contains_key("origin"));
        Ok(response)
    })
    .await
    .unwrap()
}

#[tokio::test]
async fn select_forwards_null_snapshot_and_recognized_chart_without_coalescing() {
    let (server, port) = listener().await;
    let (events, mut received) = mpsc::unbounded_channel();
    let transport = tokio::spawn(async move {
        reconnect(port, "picker", &mut 0, &|event| { let _ = events.send(event); }).await;
    });
    let mut socket = accept(&server).await;
    assert!(matches!(next(&mut received).await, Event::Status(Status { connected: true, .. })));
    socket.send(frame("select", 1, json!({"music": 1}))).await.unwrap();
    socket.send(frame("select", 2, json!({"music": null}))).await.unwrap();
    assert!(matches!(next(&mut received).await, Event::Select(SelectUpdate {
        snapshot: true, connection: 1, revision, envelope,
    }) if revision == "picker" && envelope.sequence == 2 && envelope.data["music"].is_null()));
    socket.send(frame("select", 3, json!({"music": {
        "title": "MENDES", "style": "SP", "difficulty": "ANOTHER", "level": 12, "notes": 1831,
    }}))).await.unwrap();
    assert!(matches!(next(&mut received).await, Event::Select(SelectUpdate {
        snapshot: false, envelope, ..
    }) if envelope.sequence == 3 && envelope.data["music"]["notes"] == 1831));
    transport.abort();
}

#[tokio::test]
async fn fetch_daken_api_state_uses_loopback_get_and_reports_http_failure() {
    let (server, port) = listener().await;
    let serve = tokio::spawn(async move {
        for (status, body) in [
            ("200 OK", r#"{"screen":{"mode":"select"},"select":null}"#),
            ("503 Service Unavailable", "{}"),
        ] {
            let (mut socket, _) = server.accept().await.unwrap();
            let mut request = Vec::new();
            while !request.ends_with(b"\r\n\r\n") {
                request.push(socket.read_u8().await.unwrap());
            }
            assert!(request.starts_with(b"GET /api/v1/state HTTP/1.1\r\n"));
            let response = format!("HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
            socket.write_all(response.as_bytes()).await.unwrap();
        }
    });
    let state = fetch_daken_api_state(port).await.unwrap();
    assert_eq!(state["screen"]["mode"], "select");
    assert!(state["select"].is_null());
    assert!(fetch_daken_api_state(port).await.is_err());
    assert!(fetch_daken_api_state(0).await.is_err());
    serve.await.unwrap();
}

#[tokio::test]
async fn fetch_snapshot_reads_screen_and_select_from_the_v1_websocket() {
    let (server, port) = listener().await;
    let serve = tokio::spawn(async move {
        let (stream, _) = server.accept().await.unwrap();
        let mut socket = accept_hdr_async(stream, |request: &Request, response: Response| {
            assert_eq!(request.uri(), "/api/v1?topics=screen,select");
            Ok(response)
        }).await.unwrap();
        socket.send(frame("screen", 1, json!({"mode":"select","capture_ready":true}))).await.unwrap();
        socket.send(frame("select", 2, json!({"music":null}))).await.unwrap();
    });
    let state = fetch_daken_api_snapshot(port).await.unwrap();
    assert_eq!(state["screen"]["data"]["mode"], "select");
    assert_eq!(state["select"]["sequence"], 2);
    assert!(state["select"]["data"]["music"].is_null());
    serve.await.unwrap();
}

fn configure(sender: &watch::Sender<Configuration>, revision: &str, port: Option<u16>) {
    sender
        .send(Configuration {
            revision: revision.into(),
            port,
        })
        .unwrap();
}

async fn next(receiver: &mut mpsc::UnboundedReceiver<Event>) -> Event {
    time::timeout(Duration::from_secs(5), receiver.recv())
        .await
        .unwrap()
        .unwrap()
}

#[tokio::test]
async fn reconnects_and_closes_old_connection_on_port_change_and_stop() {
    let (first, first_port) = listener().await;
    let (second, second_port) = listener().await;
    let (sender, settings) = watch::channel(Configuration::default());
    let (emit, mut events) = mpsc::unbounded_channel();
    let runner = tokio::spawn(run(settings, move |event| emit.send(event).unwrap()));

    configure(&sender, "first", Some(first_port));
    let initial = accept(&first).await;
    assert!(matches!(
        next(&mut events).await,
        Event::Status(Status {
            connected: true,
            connection: 1,
            ..
        })
    ));
    drop(initial);
    assert!(matches!(
        next(&mut events).await,
        Event::Status(Status {
            connected: false,
            connection: 1,
            ..
        })
    ));
    let mut reconnected = accept(&first).await;
    assert!(matches!(
        next(&mut events).await,
        Event::Status(Status {
            connected: true,
            connection: 2,
            ..
        })
    ));

    configure(&sender, "second", Some(second_port));
    let mut switched = accept(&second).await;
    assert!(
        matches!(next(&mut events).await, Event::Status(Status { connected: true, connection: 3, revision }) if revision == "second")
    );
    assert!(!matches!(
        time::timeout(Duration::from_secs(2), reconnected.next())
            .await
            .unwrap(),
        Some(Ok(_))
    ));
    configure(&sender, "stop", None);
    assert!(!matches!(
        time::timeout(Duration::from_secs(2), switched.next())
            .await
            .unwrap(),
        Some(Ok(_))
    ));
    drop(sender);
    runner.await.unwrap();
}

#[tokio::test]
async fn coalesces_play_and_keeps_first_valid_note_while_forwarding_screen_and_result_immediately()
{
    let (listener, port) = listener().await;
    let (sender, settings) = watch::channel(Configuration::default());
    let (emit, mut events) = mpsc::unbounded_channel();
    let runner = tokio::spawn(run(settings, move |event| emit.send(event).unwrap()));
    configure(&sender, "play", Some(port));
    let mut socket = accept(&listener).await;
    assert!(matches!(
        next(&mut events).await,
        Event::Status(Status {
            connected: true,
            ..
        })
    ));
    for (sequence, data) in [
        (
            1,
            json!({"active": true, "valid": false, "observed_at_ms": 800, "judge": {"pg": 3}}),
        ),
        (
            2,
            json!({"active": true, "valid": true, "observed_at_ms": 900, "judge": {"cb": 1}}),
        ),
        (
            3,
            json!({"active": true, "valid": true, "observed_at_ms": 1000, "judge": {"gd": 1}}),
        ),
        (
            4,
            json!({"active": true, "valid": true, "observed_at_ms": 1100, "judge": {"pg": 1, "gd": 1}}),
        ),
    ] {
        socket.send(frame("play", sequence, data)).await.unwrap();
    }
    socket
        .send(frame("result", 1, json!({"status": "inactive"})))
        .await
        .unwrap();
    socket
        .send(frame("screen", 1, json!({"mode": "play"})))
        .await
        .unwrap();
    socket
        .send(frame("result", 2, json!({"status": "confirmed"})))
        .await
        .unwrap();
    assert!(
        matches!(next(&mut events).await, Event::Screen(ScreenUpdate { envelope, .. }) if envelope.sequence == 1)
    );
    assert!(
        matches!(next(&mut events).await, Event::Result(ResultUpdate { snapshot: false, envelope, .. }) if envelope.sequence == 2)
    );
    assert!(
        matches!(next(&mut events).await, Event::Play(PlayUpdate { first_note_at_ms: Some(1000), envelope, .. }) if envelope.sequence == 3)
    );
    assert!(
        matches!(next(&mut events).await, Event::Play(PlayUpdate { first_note_at_ms: Some(1000), envelope, .. }) if envelope.sequence == 4)
    );
    socket.send(frame("play", 5, json!({
        "active": true, "valid": true, "observed_at_ms": 1200, "ex_score": 2800
    }))).await.unwrap();
    socket.send(frame("play", 6, json!({"active": true, "valid": false}))).await.unwrap();
    assert!(
        matches!(next(&mut events).await, Event::Play(PlayUpdate { first_note_at_ms: Some(1000), envelope, .. })
            if envelope.sequence == 5 && envelope.data["ex_score"] == 2800)
    );
    assert!(
        matches!(next(&mut events).await, Event::Play(PlayUpdate { first_note_at_ms: Some(1000), envelope, .. })
            if envelope.sequence == 6 && envelope.data["valid"] == false)
    );
    socket.send(frame("play", 7, json!({
        "active": true, "valid": true, "observed_at_ms": 1400, "ex_score": 3000
    }))).await.unwrap();
    socket.send(frame("play", 8, json!({
        "active": false, "valid": true, "observed_at_ms": 1500, "ex_score": 3102, "bp": 7
    }))).await.unwrap();
    assert!(
        matches!(next(&mut events).await, Event::Play(PlayUpdate { first_note_at_ms: Some(1000), envelope, .. })
            if envelope.sequence == 8 && envelope.data["ex_score"] == 3102 && envelope.data["bp"] == 7)
    );
    drop(sender);
    runner.await.unwrap();
}
