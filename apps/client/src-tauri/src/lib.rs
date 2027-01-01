mod commands;
mod daken_api;
mod gamepad;
mod models;
mod overlay;
use tauri::Manager;

use commands::{
    overlay_get_status, overlay_set_enabled, overlay_update_snapshot,
    save_event_result_json, save_local_result_json, show_match_history_window,
    write_e2e_binary_file, write_e2e_text_file,
};
use commands::{dev_control_identity, dev_control_state, dev_control_command, dev_control_poll,
    dev_control_report, dev_control_finish, dev_control_export, dev_control_restart, dev_control_adapter_state, dev_control_capture, dev_control_commit_capture, dev_control_focus};

#[cfg(any(target_os = "linux", all(debug_assertions, windows)))]
fn should_skip_deep_link_registration() -> bool {
    match std::env::var("INF_ARENA_DISABLE_DEEP_LINK_REGISTER") {
        Ok(value) => {
            let normalized = value.trim().to_ascii_lowercase();
            matches!(normalized.as_str(), "1" | "true" | "yes" | "on")
        }
        Err(_) => false,
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();

    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|_app, _argv, _cwd| {}));
    }

    builder
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|_app| {
            _app.manage(daken_api::DakenApiClientManager::new(_app.handle().clone()));
            _app.manage(gamepad::GamepadManager::new(_app.handle().clone()));
            _app.manage(overlay::OverlayService::new(overlay::OverlayAssets::load(_app)));
            #[cfg(any(target_os = "linux", all(debug_assertions, windows)))]
            {
                use tauri_plugin_deep_link::DeepLinkExt;

                if !should_skip_deep_link_registration() {
                    _app.deep_link().register_all()?;
                }
            }

            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main" {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    if window.state::<overlay::OverlayService>().shutdown() {
                        api.prevent_close();
                        let window = window.clone();
                        tauri::async_runtime::spawn(async move {
                            tokio::time::sleep(overlay::SHUTDOWN_DELAY).await;
                            let _ = window.destroy();
                        });
                    }
                }
            }
            if cfg!(debug_assertions) && window.label() == "dev-control" && window.app_handle().config().identifier.starts_with("com.infinitas.arena.dev.") {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            overlay_get_status,
            overlay_set_enabled,
            overlay_update_snapshot,
            daken_api::configure_daken_api,
            daken_api::fetch_daken_api_state,
            daken_api::fetch_daken_api_snapshot,
            gamepad::list_gamepads,
            gamepad::configure_gamepad,
            save_local_result_json,
            save_event_result_json,
            show_match_history_window,
            write_e2e_binary_file,
            write_e2e_text_file,
            dev_control_identity,
            dev_control_state,
            dev_control_command,
            dev_control_poll,
            dev_control_adapter_state,
            dev_control_report,
            dev_control_finish,
            dev_control_export,
            dev_control_capture,
            dev_control_commit_capture,
            dev_control_focus,
            dev_control_restart
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            if let tauri::RunEvent::ExitRequested { code, api, .. } = event {
                if app.state::<overlay::OverlayService>().shutdown() {
                    api.prevent_exit();
                    let app = app.clone();
                    tauri::async_runtime::spawn(async move {
                        tokio::time::sleep(overlay::SHUTDOWN_DELAY).await;
                        app.exit(code.unwrap_or(0));
                    });
                }
            }
        });
}
