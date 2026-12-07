// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::Manager;

#[tauri::command]
fn get_desktop_environment_info() -> serde_json::Value {
    serde_json::json!({
        "platform": "macos",
        "app_name": "Meridian Social AI",
        "version": "2.0.0",
        "is_desktop": true,
        "capabilities": {
            "native_dialogs": true,
            "native_notifications": true,
            "deep_linking": true,
            "offline_cache": true
        }
    })
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_os::init())
        .invoke_handler(tauri::generate_handler![get_desktop_environment_info])
        .setup(|app| {
            #[cfg(target_os = "macos")]
            {
                // Set native macOS window title bar and visual polish if needed
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.set_title("Meridian Social AI");
                }
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Meridian Social AI desktop application");
}
