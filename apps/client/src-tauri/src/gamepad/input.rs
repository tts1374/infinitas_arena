use super::{Device, GamepadConfig, Mode};
use serde::Serialize;
use std::{
    collections::HashSet,
    time::{Duration, Instant},
};

const DEBOUNCE: Duration = Duration::from_millis(250);
const SKIP_HOLD: Duration = Duration::from_millis(1500);
const PROGRESS_INTERVAL: Duration = Duration::from_millis(50);

pub(super) const MAPPED_CODES: &[&str] = &[
    "south",
    "east",
    "west",
    "north",
    "back",
    "guide",
    "start",
    "leftStick",
    "rightStick",
    "leftShoulder",
    "rightShoulder",
    "misc1",
    "paddle1",
    "paddle2",
    "paddle3",
    "paddle4",
    "touchpad",
];

impl GamepadConfig {
    #[cfg(windows)]
    pub(super) fn validate(&self) -> Result<(), String> {
        let bindings = [
            &self.bindings.confirm,
            &self.bindings.cancel,
            &self.bindings.refresh,
            &self.bindings.skip,
        ];
        let mut codes = HashSet::new();
        for binding in bindings {
            let binding = binding.as_ref().ok_or("Missing gamepad binding")?;
            let numbered = binding
                .code
                .strip_prefix("button:")
                .and_then(|index| index.parse::<u8>().ok())
                .is_some_and(|index| binding.code == format!("button:{index}"));
            if binding.label.trim().is_empty()
                || (!numbered && !MAPPED_CODES.contains(&binding.code.as_str()))
                || !codes.insert(&binding.code)
            {
                return Err("Invalid gamepad bindings".to_owned());
            }
        }
        Ok(())
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) enum Direction {
    Up,
    Down,
    Left,
    Right,
}

impl Direction {
    pub(super) fn button(self) -> ButtonInput {
        let (code, label) = match self {
            Self::Up => ("dpadUp", "十字キー ↑"),
            Self::Down => ("dpadDown", "十字キー ↓"),
            Self::Left => ("dpadLeft", "十字キー ←"),
            Self::Right => ("dpadRight", "十字キー →"),
        };
        ButtonInput {
            code: code.into(),
            label: label.into(),
            direction: Some(self),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ButtonInput {
    pub(super) code: String,
    pub(super) label: String,
    pub(super) direction: Option<Direction>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(super) enum InputEvent {
    Raw { button: ButtonInput },
    Move { direction: Direction },
    Press { action: Action },
    SkipProgress { percent: u8 },
    SkipCancelled,
    SkipCompleted,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) enum Action {
    Confirm,
    Cancel,
    Refresh,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct DeviceInput {
    pub(super) device_id: String,
    #[serde(flatten)]
    pub(super) event: InputEvent,
}

struct Hold {
    start: Instant,
    last_progress: Instant,
}

#[derive(Default)]
pub(super) struct InputMonitor {
    pub(super) config: GamepadConfig,
    active_device: Option<String>,
    previous: Option<HashSet<String>>,
    last_press: [Option<Instant>; 3],
    skip_hold: Option<Hold>,
}

impl InputMonitor {
    pub(super) fn configure(&mut self, config: GamepadConfig) -> Option<DeviceInput> {
        if self.config == config {
            return None;
        }
        let cancelled = self.reset();
        self.config = config;
        cancelled
    }

    pub(super) fn select(&mut self, device_id: Option<String>) -> Option<DeviceInput> {
        let cancelled = self.reset();
        self.active_device = device_id;
        cancelled
    }

    fn reset(&mut self) -> Option<DeviceInput> {
        self.previous = None;
        self.last_press = [None; 3];
        self.skip_hold
            .take()
            .zip(self.active_device.as_ref())
            .map(|(_, id)| DeviceInput {
                device_id: id.clone(),
                event: InputEvent::SkipCancelled,
            })
    }

    pub(super) fn sample(
        &mut self,
        device_id: &str,
        now: Instant,
        buttons: Vec<ButtonInput>,
        mut emit: impl FnMut(DeviceInput),
    ) {
        if !self.config.enabled || self.active_device.as_deref() != Some(device_id) {
            return;
        }
        let mut send = |event| {
            emit(DeviceInput {
                device_id: device_id.to_owned(),
                event,
            })
        };

        // On a new selection, configuration or connection, take a baseline so
        // an already held button cannot trigger an action until re-pressed.
        let current: HashSet<_> = buttons.iter().map(|button| button.code.clone()).collect();
        let Some(mut previous) = self.previous.replace(current.clone()) else {
            return;
        };
        let skip = self
            .config
            .bindings
            .skip
            .as_ref()
            .map(|binding| binding.code.as_str());
        for button in buttons {
            if !previous.insert(button.code.clone()) {
                continue;
            }
            if self.config.mode == Mode::Test {
                send(InputEvent::Raw { button });
            } else if let Some(direction) = button.direction {
                send(InputEvent::Move { direction });
            } else if skip == Some(button.code.as_str()) {
                self.skip_hold = Some(Hold {
                    start: now,
                    last_progress: now,
                });
                send(InputEvent::SkipProgress { percent: 0 });
            } else {
                let single_presses = [
                    (Action::Confirm, &self.config.bindings.confirm),
                    (Action::Cancel, &self.config.bindings.cancel),
                    (Action::Refresh, &self.config.bindings.refresh),
                ];
                for ((action, binding), last_press) in
                    single_presses.into_iter().zip(&mut self.last_press)
                {
                    if binding
                        .as_ref()
                        .is_some_and(|binding| binding.code == button.code)
                        && last_press.is_none_or(|last| now.duration_since(last) >= DEBOUNCE)
                    {
                        *last_press = Some(now);
                        send(InputEvent::Press { action });
                    }
                }
            }
        }

        if let Some(hold) = &mut self.skip_hold {
            let elapsed = now.duration_since(hold.start);
            if skip.is_none_or(|code| !current.contains(code)) {
                self.skip_hold = None;
                send(InputEvent::SkipCancelled);
            } else if elapsed >= SKIP_HOLD {
                self.skip_hold = None;
                send(InputEvent::SkipProgress { percent: 100 });
                send(InputEvent::SkipCompleted);
            } else if now.duration_since(hold.last_progress) >= PROGRESS_INTERVAL {
                hold.last_progress = now;
                let percent = (elapsed.as_millis() * 100 / SKIP_HOLD.as_millis()) as u8;
                send(InputEvent::SkipProgress { percent });
            }
        }
    }
}

pub(super) fn is_iidx_candidate(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    ["phoenixwan", "iidx", "beatmania", "infinitas"]
        .iter()
        .any(|hint| name.contains(hint))
        || name
            .split(|ch: char| !ch.is_ascii_alphanumeric())
            .any(|word| matches!(word, "dao" | "djdao" | "gamo2"))
}

#[derive(Default)]
pub(super) struct DeviceSelection {
    requested_id: Option<String>,
    ambiguous_name: bool,
}

impl DeviceSelection {
    pub(super) fn resolve<'a>(
        &mut self,
        config: &GamepadConfig,
        devices: &'a [Device],
    ) -> Option<&'a Device> {
        if self.requested_id != config.device_id {
            self.requested_id.clone_from(&config.device_id);
            self.ambiguous_name = false;
        }
        let requested_id = config.device_id.as_deref()?;
        let exact = devices.iter().find(|device| device.id == requested_id);
        let name = exact
            .map(|device| device.name.as_str())
            .or(config.device_name.as_deref());
        let mut matches = devices
            .iter()
            .filter(|device| Some(device.name.as_str()) == name);
        let first = matches.next();
        self.ambiguous_name |= matches.next().is_some();
        if !config.enabled {
            return None;
        }
        exact.or_else(|| if self.ambiguous_name { None } else { first })
    }
}

#[cfg(test)]
mod tests;
