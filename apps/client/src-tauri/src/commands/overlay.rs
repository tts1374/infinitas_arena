use crate::overlay::{OverlayService, OverlaySnapshot, OverlayStatus};
use tauri::State;

#[tauri::command]
pub fn overlay_get_status(overlay: State<'_, OverlayService>) -> OverlayStatus {
    overlay.status()
}

#[tauri::command]
pub async fn overlay_set_enabled(
    enabled: bool,
    overlay: State<'_, OverlayService>,
) -> Result<OverlayStatus, String> {
    Ok(overlay.set_enabled(enabled).await)
}

#[tauri::command]
pub fn overlay_update_snapshot(
    snapshot: OverlaySnapshot,
    overlay: State<'_, OverlayService>,
) -> Result<(), String> {
    overlay.update(snapshot)
}
