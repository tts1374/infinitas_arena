//! Windows background gamepads via SDL2. Gilrs defaults to WGI, which can
//! require foreground focus; its XInput alternative excludes DirectInput/HID.
//! HIDAPI alone reads USB/BT reports without focus on Windows (hid.dll), but
//! needs per-device decoding/mappings plus a separate XInput implementation.
//! SDL2 provides XInput, DirectInput and model-aware HIDAPI mappings (DualSense,
//! Switch Pro/Joy-Con and supported 8BitDo modes). We enable background events
//! and use polling without SDL video, with WGI and Raw Input disabled.
//! Bundled static SDL2 builds with CMake and the runner's MSVC/Windows SDK on
//! windows-latest, with no extra install step or SDL2.dll to ship. Actual
//! coverage depends on driver, connection mode and firmware. DirectInput can
//! take exclusive device access, so only the explicitly selected pad is opened.
//! A native path is preferred for identity. XInput exposes slots, not physical
//! IDs; those and pathless devices use session IDs and unique-name recovery.
//! Hardware with indistinguishable names/IDs can require manual reselection.
//! Unmapped controllers expose numbered buttons and the first POV hat.

#[cfg(any(windows, test))]
mod input;
#[cfg(windows)]
mod windows;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};
use tokio::sync::oneshot;

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct ButtonBinding {
    code: String,
    label: String,
}

#[derive(Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Bindings {
    confirm: Option<ButtonBinding>,
    cancel: Option<ButtonBinding>,
    refresh: Option<ButtonBinding>,
    skip: Option<ButtonBinding>,
}

#[derive(Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
enum Mode {
    #[default]
    Actions,
    Test,
}

#[derive(Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GamepadConfig {
    enabled: bool,
    device_id: Option<String>,
    device_name: Option<String>,
    bindings: Bindings,
    mode: Mode,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
struct Device {
    id: String,
    name: String,
    vendor_id: Option<u16>,
    product_id: Option<u16>,
    connection: Option<&'static str>,
    face_labels: [&'static str; 4],
    iidx_candidate: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DeviceSnapshot {
    revision: u64,
    devices: Vec<Device>,
    requested_device_id: Option<String>,
    selected_device_id: Option<String>,
    failed: bool,
}

struct Request {
    config: Option<GamepadConfig>,
    reply: oneshot::Sender<DeviceSnapshot>,
}

pub(crate) struct GamepadManager {
    sender: Option<std::sync::mpsc::Sender<Request>>,
}

impl GamepadManager {
    pub(crate) fn new(app: AppHandle) -> Self {
        #[cfg(windows)]
        let sender = windows::start(app);
        #[cfg(not(windows))]
        let sender = {
            drop(app);
            None
        };
        Self { sender }
    }

    async fn request(&self, config: Option<GamepadConfig>) -> Result<DeviceSnapshot, String> {
        let unavailable = || "Gamepad monitoring unavailable".to_owned();
        let sender = self.sender.as_ref().ok_or_else(unavailable)?;
        let (reply, response) = oneshot::channel();
        sender
            .send(Request { config, reply })
            .map_err(|_| unavailable())?;
        response.await.map_err(|_| unavailable())
    }
}

#[tauri::command]
pub(crate) async fn list_gamepads(
    manager: State<'_, GamepadManager>,
) -> Result<DeviceSnapshot, String> {
    manager.request(None).await
}

#[tauri::command]
pub(crate) async fn configure_gamepad(
    manager: State<'_, GamepadManager>,
    config: GamepadConfig,
) -> Result<DeviceSnapshot, String> {
    #[cfg(windows)]
    config.validate()?;
    manager.request(Some(config)).await
}
