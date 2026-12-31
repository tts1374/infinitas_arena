use super::{
    input::{
        is_iidx_candidate, ButtonInput, DeviceInput, DeviceSelection, Direction, InputMonitor,
    },
    AppHandle, Device, DeviceSnapshot, Request,
};
use sdl2::{
    controller::{Button, GameController},
    hint::{self, Hint},
    joystick::{HatState, Joystick},
    sys, GameControllerSubsystem, JoystickSubsystem,
};
use std::{
    ffi::CStr,
    sync::mpsc::{self, RecvTimeoutError, Sender},
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::Emitter;

const POLL_INTERVAL: Duration = Duration::from_millis(8);
const SCAN_INTERVAL: Duration = Duration::from_millis(500);
const DEVICES_EVENT: &str = "gamepad://devices";
// Raw (test mode) and action events (normal mode) share one ordered stream.
const INPUT_EVENT: &str = "gamepad://input";

struct DetectedDevice {
    device: Device,
    index: u32,
    instance: u32,
}

enum Pad {
    Mapped(GameController),
    Unmapped(Joystick),
}

impl Pad {
    fn open(
        detected: &DetectedDevice,
        controllers: &GameControllerSubsystem,
        joysticks: &JoystickSubsystem,
    ) -> Option<Self> {
        let pad = if controllers.is_game_controller(detected.index) {
            Self::Mapped(controllers.open(detected.index).ok()?)
        } else {
            Self::Unmapped(joysticks.open(detected.index).ok()?)
        };
        let instance = match &pad {
            Self::Mapped(pad) => pad.instance_id(),
            Self::Unmapped(pad) => pad.instance_id(),
        };
        (instance == detected.instance && pad.attached()).then_some(pad)
    }

    fn attached(&self) -> bool {
        match self {
            Self::Mapped(pad) => pad.attached(),
            Self::Unmapped(pad) => pad.attached(),
        }
    }

    fn buttons(&self, device: &Device) -> Vec<ButtonInput> {
        use Direction::{Down, Left, Right, Up};
        let mut buttons = Vec::new();
        let directions = match self {
            Self::Mapped(pad) => {
                // SDL maps these by physical position. Preserve the printed
                // face-button labels on the common stock layouts.
                let face_labels = device.face_labels;
                let mapped = [
                    (Button::A, "south", face_labels[0]),
                    (Button::B, "east", face_labels[1]),
                    (Button::X, "west", face_labels[2]),
                    (Button::Y, "north", face_labels[3]),
                    (Button::Back, "back", "戻るボタン"),
                    (Button::Guide, "guide", "ホームボタン"),
                    (Button::Start, "start", "スタートボタン"),
                    (Button::LeftStick, "leftStick", "左スティック押し込み"),
                    (Button::RightStick, "rightStick", "右スティック押し込み"),
                    (Button::LeftShoulder, "leftShoulder", "左ショルダーボタン"),
                    (Button::RightShoulder, "rightShoulder", "右ショルダーボタン"),
                    (Button::Misc1, "misc1", "追加ボタン"),
                    (Button::Paddle1, "paddle1", "パドル 1"),
                    (Button::Paddle2, "paddle2", "パドル 2"),
                    (Button::Paddle3, "paddle3", "パドル 3"),
                    (Button::Paddle4, "paddle4", "パドル 4"),
                    (Button::Touchpad, "touchpad", "タッチパッド押し込み"),
                ];
                for (button, code, label) in mapped {
                    if pad.button(button) {
                        buttons.push(ButtonInput {
                            code: code.into(),
                            label: label.into(),
                            direction: None,
                        });
                    }
                }
                [
                    (Up, pad.button(Button::DPadUp)),
                    (Down, pad.button(Button::DPadDown)),
                    (Left, pad.button(Button::DPadLeft)),
                    (Right, pad.button(Button::DPadRight)),
                ]
            }
            Self::Unmapped(pad) => {
                for index in 0..pad.num_buttons().min(256) {
                    if pad.button(index).unwrap_or(false) {
                        buttons.push(ButtonInput {
                            code: format!("button:{index}"),
                            label: format!("ボタン {}", index + 1),
                            direction: None,
                        });
                    }
                }
                let hat = pad.hat(0).unwrap_or(HatState::Centered) as u8;
                [
                    (Up, hat & HatState::Up as u8 != 0),
                    (Down, hat & HatState::Down as u8 != 0),
                    (Left, hat & HatState::Left as u8 != 0),
                    (Right, hat & HatState::Right as u8 != 0),
                ]
            }
        };
        buttons.extend(
            directions
                .into_iter()
                .filter(|&(_, down)| down)
                .map(|(direction, _)| direction.button()),
        );
        buttons
    }
}

fn face_labels(vendor_id: Option<u16>, xinput: bool) -> [&'static str; 4] {
    match vendor_id {
        Some(0x054c) => ["× ボタン", "○ ボタン", "□ ボタン", "△ ボタン"],
        Some(0x057e) => ["B ボタン", "A ボタン", "Y ボタン", "X ボタン"],
        // 8BitDo can enter several modes and is sold with both face layouts.
        Some(0x2dc8) => ["下のボタン", "右のボタン", "左のボタン", "上のボタン"],
        _ if xinput || vendor_id == Some(0x045e) => {
            ["A ボタン", "B ボタン", "X ボタン", "Y ボタン"]
        }
        _ => ["下のボタン", "右のボタン", "左のボタン", "上のボタン"],
    }
}

fn enumerate(joysticks: &JoystickSubsystem, session: u128) -> Result<Vec<DetectedDevice>, String> {
    let mut devices = Vec::new();
    for index in 0..joysticks.num_joysticks()? {
        let index_i32 = index as i32;
        let instance = unsafe { sys::SDL_JoystickGetDeviceInstanceID(index_i32) };
        let Ok(instance) = u32::try_from(instance) else {
            continue;
        };
        let Ok(name) = joysticks.name_for_index(index) else {
            continue;
        };
        // SDL owns the path. Copy it immediately on the joystick thread.
        let (path, vendor_id, product_id, bus) = unsafe {
            let path = sys::SDL_JoystickPathForIndex(index_i32);
            let path =
                (!path.is_null()).then(|| CStr::from_ptr(path).to_bytes().to_ascii_lowercase());
            let vendor = sys::SDL_JoystickGetDeviceVendor(index_i32);
            let product = sys::SDL_JoystickGetDeviceProduct(index_i32);
            let guid = sys::SDL_JoystickGetDeviceGUID(index_i32);
            let bus = u16::from_le_bytes([guid.data[0], guid.data[1]]);
            (
                path,
                (vendor != 0).then_some(vendor),
                (product != 0).then_some(product),
                bus,
            )
        };
        let xinput = path
            .as_ref()
            .is_some_and(|path| path.starts_with(b"xinput#"));
        let connection = match (xinput, bus) {
            (true, _) => Some("xinput"),
            (_, 3) => Some("usb"),
            (_, 5) => Some("bluetooth"),
            _ => None,
        };
        let id = if let Some(path) = path.filter(|path| !xinput && !path.is_empty()) {
            // Stable FNV-1a identifier so the native path stays local to Rust.
            let hash = path.iter().fold(0xcbf29ce484222325u64, |hash, &byte| {
                (hash ^ u64::from(byte)).wrapping_mul(0x100000001b3)
            });
            format!(
                "sdl:{:04x}:{:04x}:{hash:016x}",
                vendor_id.unwrap_or(0),
                product_id.unwrap_or(0)
            )
        } else {
            format!("sdl-session:{session:x}:{instance}")
        };
        // SDL can append the XInput slot to a generic name. The slot isn't part
        // of the model name and would hide ambiguity during name recovery.
        let name = if xinput && name.starts_with("XInput Controller #") {
            "XInput Controller".into()
        } else {
            name
        };
        let device = Device {
            id,
            iidx_candidate: is_iidx_candidate(&name),
            name,
            vendor_id,
            product_id,
            connection,
            face_labels: face_labels(vendor_id, xinput),
        };
        devices.push(DetectedDevice {
            device,
            index,
            instance,
        });
    }
    devices.sort_by(|a, b| (&a.device.name, &a.device.id).cmp(&(&b.device.name, &b.device.id)));
    Ok(devices)
}

struct Worker {
    input: InputMonitor,
    selection: DeviceSelection,
    active: Option<(DetectedDevice, Pad)>,
    snapshot: DeviceSnapshot,
}

impl Worker {
    fn scan(
        &mut self,
        controllers: &GameControllerSubsystem,
        joysticks: &JoystickSubsystem,
        session: u128,
        app: &AppHandle,
    ) {
        let detected = enumerate(joysticks, session);
        let failed = detected.is_err();
        let detected = detected.unwrap_or_default();
        let devices: Vec<_> = detected
            .iter()
            .map(|detected| detected.device.clone())
            .collect();
        let selected = self.selection.resolve(&self.input.config, &devices);
        let selected = selected.and_then(|device| {
            detected
                .into_iter()
                .find(|entry| entry.device.id == device.id)
        });
        let still_active = self.active.as_ref().is_some_and(|(active, pad)| {
            pad.attached()
                && selected.as_ref().is_some_and(|entry| {
                    entry.instance == active.instance && entry.device.id == active.device.id
                })
        });
        let could_not_open = if still_active {
            false
        } else {
            self.close(app);
            let needs_open = selected.is_some();
            self.active = selected.and_then(|entry| {
                let pad = Pad::open(&entry, controllers, joysticks)?;
                self.input.select(Some(entry.device.id.clone()));
                Some((entry, pad))
            });
            needs_open && self.active.is_none()
        };
        let next = DeviceSnapshot {
            revision: self.snapshot.revision,
            devices,
            requested_device_id: self.input.config.device_id.clone(),
            selected_device_id: self
                .active
                .as_ref()
                .map(|(entry, _)| entry.device.id.clone()),
            failed: failed || could_not_open,
        };
        if self.snapshot != next {
            self.snapshot = next;
            self.snapshot.revision += 1;
            let _ = app.emit_to("main", DEVICES_EVENT, &self.snapshot);
        }
    }

    fn close(&mut self, app: &AppHandle) {
        self.active = None;
        if let Some(cancelled) = self.input.select(None) {
            emit_input(app, cancelled);
        }
    }
}

fn emit_input(app: &AppHandle, event: DeviceInput) {
    let _ = app.emit_to("main", INPUT_EVENT, event);
}

pub(super) fn start(app: AppHandle) -> Option<Sender<Request>> {
    let (sender, receiver) = mpsc::channel::<Request>();
    thread::Builder::new()
        .name("gamepad".into())
        .spawn(move || {
            for (name, value) in [
                ("SDL_JOYSTICK_ALLOW_BACKGROUND_EVENTS", "1"),
                ("SDL_JOYSTICK_WGI", "0"),
                ("SDL_JOYSTICK_RAWINPUT", "0"),
                ("SDL_JOYSTICK_HIDAPI", "1"),
                ("SDL_JOYSTICK_HIDAPI_JOY_CONS", "1"),
                ("SDL_JOYSTICK_HIDAPI_COMBINE_JOY_CONS", "0"),
                ("SDL_GAMECONTROLLER_USE_BUTTON_LABELS", "0"),
            ] {
                hint::set_with_priority(name, value, &Hint::Override);
            }
            let Ok(sdl) = sdl2::init() else { return };
            let Ok(joysticks) = sdl.joystick() else {
                return;
            };
            let Ok(controllers) = sdl.game_controller() else {
                return;
            };
            // Poll one snapshot per tick. SDL's joystick and controller event queues
            // would describe overlapping input; leave both disabled.
            controllers.set_event_state(false);
            joysticks.set_event_state(false);
            let session = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos();
            let mut worker = Worker {
                input: InputMonitor::default(),
                selection: DeviceSelection::default(),
                active: None,
                snapshot: DeviceSnapshot::default(),
            };
            let mut next_scan = Instant::now();
            loop {
                let timeout = if worker.active.is_some() {
                    POLL_INTERVAL
                } else {
                    SCAN_INTERVAL
                };
                let request = match receiver.recv_timeout(timeout) {
                    Ok(request) => Some(request),
                    Err(RecvTimeoutError::Timeout) => None,
                    Err(RecvTimeoutError::Disconnected) => break,
                };
                let now = Instant::now();
                joysticks.update();
                let reply = request.map(|Request { config, reply }| {
                    if let Some(config) = config {
                        if let Some(cancelled) = worker.input.configure(config) {
                            emit_input(&app, cancelled);
                        }
                    }
                    reply
                });
                let detached = worker
                    .active
                    .as_ref()
                    .is_some_and(|(_, pad)| !pad.attached());
                if reply.is_some() || detached || now >= next_scan {
                    worker.scan(&controllers, &joysticks, session, &app);
                    next_scan = now + SCAN_INTERVAL;
                }
                if let Some((entry, pad)) = &worker.active {
                    let buttons = pad.buttons(&entry.device);
                    worker
                        .input
                        .sample(&entry.device.id, Instant::now(), buttons, |event| {
                            emit_input(&app, event)
                        });
                }
                if let Some(reply) = reply {
                    let _ = reply.send(worker.snapshot.clone());
                }
            }
        })
        .ok()?;
    Some(sender)
}

#[cfg(test)]
#[test]
fn polls_a_virtual_pad_and_detects_its_removal_without_video() {
    let sdl = sdl2::init().unwrap();
    let joysticks = sdl.joystick().unwrap();
    let controllers = sdl.game_controller().unwrap();
    controllers.set_event_state(false);
    joysticks.set_event_state(false);

    let index = unsafe {
        sys::SDL_JoystickAttachVirtual(sys::SDL_JoystickType::SDL_JOYSTICK_TYPE_UNKNOWN, 0, 4, 1)
    };
    assert!(index >= 0);
    let list = enumerate(&joysticks, 1).unwrap();
    let device = list
        .iter()
        .find(|device| device.index == index as u32)
        .unwrap();
    let pad = Pad::open(device, &controllers, &joysticks).unwrap();
    let joystick = unsafe { sys::SDL_JoystickFromInstanceID(device.instance as i32) };
    assert!(!joystick.is_null());
    assert_eq!(
        unsafe { sys::SDL_JoystickSetVirtualButton(joystick, 0, 1) },
        0
    );
    assert_eq!(
        unsafe { sys::SDL_JoystickSetVirtualHat(joystick, 0, HatState::RightUp as u8) },
        0
    );
    joysticks.update();
    let buttons = pad.buttons(&device.device);
    let codes: Vec<_> = buttons.iter().map(|button| button.code.as_str()).collect();
    assert_eq!(codes, ["button:0", "dpadUp", "dpadRight"]);
    assert_eq!(unsafe { sys::SDL_WasInit(sys::SDL_INIT_VIDEO) }, 0);
    assert_eq!(unsafe { sys::SDL_JoystickDetachVirtual(index) }, 0);
    assert!(!pad.attached());
    assert!(enumerate(&joysticks, 1)
        .unwrap()
        .iter()
        .all(|entry| entry.instance != device.instance));
}
