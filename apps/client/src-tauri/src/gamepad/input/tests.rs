use super::*;
use crate::gamepad::{Bindings, ButtonBinding};

fn button(code: &str) -> ButtonInput {
    ButtonInput {
        code: code.into(),
        label: code.into(),
        direction: None,
    }
}

fn config() -> GamepadConfig {
    let binding = |code: &str| {
        Some(ButtonBinding {
            code: code.into(),
            label: code.into(),
        })
    };
    GamepadConfig {
        enabled: true,
        device_id: Some("chosen".into()),
        device_name: Some("Xbox Controller".into()),
        bindings: Bindings {
            confirm: binding("south"),
            cancel: binding("east"),
            refresh: binding("north"),
            skip: binding("west"),
        },
        mode: Mode::Actions,
    }
}

struct PadTest {
    monitor: InputMonitor,
    start: Instant,
    events: Vec<InputEvent>,
}

impl PadTest {
    fn new() -> Self {
        let mut monitor = InputMonitor::default();
        monitor.configure(config());
        monitor.select(Some("chosen".into()));
        let mut pad = Self {
            monitor,
            start: Instant::now(),
            events: Vec::new(),
        };
        pad.sample(0, &[]);
        pad
    }

    fn sample(&mut self, ms: u64, codes: &[&str]) {
        self.sample_from(
            "chosen",
            ms,
            codes.iter().map(|code| button(code)).collect(),
        );
    }

    fn sample_from(&mut self, id: &str, ms: u64, buttons: Vec<ButtonInput>) {
        self.monitor.sample(
            id,
            self.start + Duration::from_millis(ms),
            buttons,
            |event| {
                assert_eq!(event.device_id, "chosen");
                self.events.push(event.event);
            },
        );
    }
}

#[test]
fn single_press_debounces_each_action_at_250_ms_and_ignores_repeat() {
    let mut pad = PadTest::new();
    pad.sample(1, &["south", "south"]);
    pad.sample(2, &["south"]);
    pad.sample(10, &[]);
    pad.sample(100, &["south", "east"]);
    pad.sample(200, &[]);
    pad.sample(250, &["south"]);
    pad.sample(250, &[]);
    pad.sample(251, &["south", "north"]);
    assert_eq!(
        pad.events,
        [
            InputEvent::Press {
                action: Action::Confirm
            },
            InputEvent::Press {
                action: Action::Cancel
            },
            InputEvent::Press {
                action: Action::Confirm
            },
            InputEvent::Press {
                action: Action::Refresh
            },
        ]
    );
}

#[test]
fn holding_skip_reports_progress_and_finishes_once_at_1500_ms() {
    let mut pad = PadTest::new();
    pad.sample(1, &["west"]);
    pad.sample(50, &["west"]);
    pad.sample(751, &["west"]);
    pad.sample(1500, &["west"]);
    pad.sample(1501, &["west"]);
    pad.sample(3000, &["west"]);
    pad.sample(3001, &[]);
    assert_eq!(
        pad.events,
        [
            InputEvent::SkipProgress { percent: 0 },
            InputEvent::SkipProgress { percent: 50 },
            InputEvent::SkipProgress { percent: 99 },
            InputEvent::SkipProgress { percent: 100 },
            InputEvent::SkipCompleted,
        ]
    );
}

#[test]
fn early_release_cancels_and_disconnect_can_cancel_a_new_attempt() {
    let mut pad = PadTest::new();
    pad.sample(1, &["west"]);
    pad.sample(1499, &[]);
    pad.sample(1500, &[]);
    assert_eq!(
        pad.events,
        [
            InputEvent::SkipProgress { percent: 0 },
            InputEvent::SkipCancelled
        ]
    );
    pad.sample(1501, &["west"]);
    let cancelled = pad.monitor.select(None).unwrap();
    assert_eq!(cancelled.device_id, "chosen");
    assert_eq!(cancelled.event, InputEvent::SkipCancelled);
    assert!(pad.monitor.select(None).is_none());
    pad.monitor.select(Some("chosen".into()));
    pad.sample(1502, &["west"]);
    assert_eq!(
        pad.events.len(),
        3,
        "held input is the baseline after reconnect"
    );
}

#[test]
fn ignores_unselected_or_disabled_input_and_only_test_mode_delivers_raw_edges() {
    let mut pad = PadTest::new();
    pad.sample_from(
        "iidx",
        1,
        vec![button("south"), button("west"), Direction::Up.button()],
    );
    pad.sample_from("chosen", 2, vec![Direction::Left.button()]);
    assert_eq!(
        pad.events,
        [InputEvent::Move {
            direction: Direction::Left
        }]
    );

    pad.monitor.configure(GamepadConfig {
        mode: Mode::Test,
        ..config()
    });
    pad.sample(3, &["west"]);
    pad.sample(4, &[]);
    let dpad = Direction::Down.button();
    pad.sample_from(
        "chosen",
        5,
        vec![dpad.clone(), dpad.clone(), button("west")],
    );
    pad.sample_from("chosen", 1505, vec![dpad.clone(), button("west")]);
    assert_eq!(
        pad.events[1..],
        [
            InputEvent::Raw { button: dpad },
            InputEvent::Raw {
                button: button("west")
            }
        ]
    );

    pad.monitor.configure(GamepadConfig {
        enabled: false,
        ..config()
    });
    pad.sample(1510, &[]);
    pad.sample(1511, &["south", "west"]);
    assert_eq!(pad.events.len(), 3);
}

fn device(id: &str, name: &str) -> Device {
    Device {
        id: id.into(),
        name: name.into(),
        vendor_id: None,
        product_id: None,
        connection: None,
        face_labels: ["A", "B", "X", "Y"],
        iidx_candidate: is_iidx_candidate(name),
    }
}

#[test]
fn hotplug_prefers_id_then_single_name_without_ambiguity() {
    let preferred = device("chosen", "Xbox Controller");
    let replacement = device("reconnected", "Xbox Controller");
    let unrelated = device("other", "PHOENIXWAN+");
    let mut selection = DeviceSelection::default();
    let config = config();
    assert!(selection.resolve(&config, &[]).is_none());
    assert!(selection
        .resolve(&config, std::slice::from_ref(&unrelated))
        .is_none());
    assert_eq!(
        selection.resolve(&config, std::slice::from_ref(&preferred)),
        Some(&preferred)
    );
    assert!(selection.resolve(&config, &[]).is_none());
    assert_eq!(
        selection.resolve(&config, std::slice::from_ref(&replacement)),
        Some(&replacement)
    );
    assert_eq!(
        selection.resolve(&config, &[replacement.clone(), preferred.clone()]),
        Some(&preferred)
    );
    assert!(selection.resolve(&config, &[replacement]).is_none());
}

#[test]
fn missing_explicit_selection_stays_inactive_and_iidx_hint_does_not_block_selection() {
    let dedicated = device("other", "Gamo2 PHOENIXWAN");
    let mut selection = DeviceSelection::default();
    let only = std::slice::from_ref(&dedicated);
    assert!(selection
        .resolve(
            &GamepadConfig {
                device_id: None,
                ..config()
            },
            only
        )
        .is_none());
    assert!(selection
        .resolve(
            &GamepadConfig {
                enabled: false,
                ..config()
            },
            only
        )
        .is_none());
    assert_eq!(
        selection.resolve(
            &GamepadConfig {
                device_id: Some("other".into()),
                ..config()
            },
            only
        ),
        Some(&dedicated)
    );
    for name in [
        "PHOENIXWAN+ LMT",
        "DJ DAO Controller",
        "DJDAO Controller",
        "IIDX",
        "beatmania",
        "INFINITAS",
    ] {
        assert!(is_iidx_candidate(name));
    }
    for name in [
        "8BitDo Ultimate",
        "Nintendo Switch Pro",
        "DualSense",
        "Daoyin Gamepad",
    ] {
        assert!(!is_iidx_candidate(name));
    }
}

#[test]
fn event_wire_format_uses_camel_case_and_flat_kind() {
    let event = DeviceInput {
        device_id: "chosen".into(),
        event: InputEvent::SkipProgress { percent: 50 },
    };
    assert_eq!(
        serde_json::to_value(event).unwrap(),
        serde_json::json!({
            "deviceId": "chosen", "kind": "skipProgress", "percent": 50,
        })
    );
}
