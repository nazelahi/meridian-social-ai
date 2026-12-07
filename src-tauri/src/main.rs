// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::sync::Mutex;
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager, State, WindowEvent,
};
use tauri_plugin_deep_link::DeepLinkExt;

/// Deep links received before the webview finished loading (cold start) are
/// buffered here; the frontend drains them via `take_pending_deep_links`.
struct PendingDeepLinks(Mutex<Vec<String>>);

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

#[tauri::command]
fn take_pending_deep_links(state: State<PendingDeepLinks>) -> Vec<String> {
    let mut guard = state.0.lock().unwrap_or_else(|e| e.into_inner());
    std::mem::take(&mut *guard)
}

/// Forward a meridian:// deep link into the webview as a DOM CustomEvent so the
/// React layer can complete flows like the Meta OAuth callback. The URL is
/// also buffered natively so cold-start links survive webview boot.
fn handle_deep_link_url(app: &AppHandle, url: &str) {
    if let Some(state) = app.try_state::<PendingDeepLinks>() {
        if let Ok(mut guard) = state.0.lock() {
            guard.push(url.to_string());
        }
    }
    if let Some(window) = app.get_webview_window("main") {
        let payload = serde_json::to_string(url).unwrap_or_else(|_| "\"\"".to_string());
        let js = format!(
            "window.dispatchEvent(new CustomEvent('meridian:deep-link',{{detail:{}}}));",
            payload
        );
        let _ = window.eval(&js);
    }
}

fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn hide_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.hide();
    }
}

/// Dispatch a JS-side navigation request (e.g. open a specific view) and show the window.
fn open_view(app: &AppHandle, view: &str) {
    show_main_window(app);
    if let Some(window) = app.get_webview_window("main") {
        let payload = serde_json::to_string(view).unwrap_or_else(|_| "\"dashboard\"".to_string());
        let js = format!(
            "window.dispatchEvent(new CustomEvent('meridian:navigate',{{detail:{}}}));",
            payload
        );
        let _ = window.eval(&js);
    }
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .manage(PendingDeepLinks(Mutex::new(Vec::new())))
        .invoke_handler(tauri::generate_handler![
            get_desktop_environment_info,
            take_pending_deep_links
        ])
        .setup(|app| {
            #[cfg(target_os = "macos")]
            {
                // Set native macOS window title bar and visual polish if needed
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.set_title("Meridian Social AI");
                }
            }

            // Warm deep links (app already running)
            let handle = app.handle().clone();
            app.deep_link().on_open_url(move |event| {
                for url in event.urls() {
                    handle_deep_link_url(&handle, url.as_str());
                }
            });

            // Cold-start deep link (app launched BY the meridian:// URL)
            if let Ok(Some(urls)) = app.deep_link().get_current() {
                for url in urls {
                    handle_deep_link_url(app.handle(), url.as_str());
                }
            }

            // ---- Menu bar tray ----
            let open_item = MenuItem::with_id(app, "open", "Open Dashboard", true, None::<&str>)?;
            let hide_item = MenuItem::with_id(app, "hide", "Hide Window", true, None::<&str>)?;
            let status_item = MenuItem::with_id(app, "status", "Show Automation Status", true, None::<&str>)?;
            let settings_item = MenuItem::with_id(app, "settings", "Settings", true, None::<&str>)?;
            let login_item = MenuItem::with_id(app, "login_toggle", "Launch at Login", true, None::<&str>)?;
            let sep = PredefinedMenuItem::separator(app)?;
            let quit_item = MenuItem::with_id(app, "quit", "Quit Application", true, None::<&str>)?;
            let menu = Menu::with_items(
                app,
                &[&open_item, &hide_item, &status_item, &sep, &settings_item, &login_item, &sep, &quit_item],
            )?;

            // Dedicated monochrome glyph for the menu bar (template-rendered
            // by macOS for light/dark appearance). The full-color app icon
            // looks wrong when forced into template mode.
            let tray_icon = tauri::image::Image::from_bytes(include_bytes!("../icons/tray-icon.png"))
                .expect("embedded tray icon must be valid PNG");
            let app_handle = app.handle().clone();
            let _tray = TrayIconBuilder::new()
                .icon_templated(tray_icon)
                .tooltip("Meridian Social AI")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(move |app, event| match event.id.as_ref() {
                    "open" => show_main_window(app),
                    "hide" => hide_main_window(app),
                    "status" => open_view(app, "automation"),
                    "settings" => open_view(app, "settings"),
                    // Frontend toggles the real autostart registration and reports back
                    "login_toggle" => open_view(app, "settings"),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(move |_tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        // Toggle: if window visible, hide to menu bar; else restore
                        if let Some(window) = app_handle.get_webview_window("main") {
                            if window.is_visible().unwrap_or(false) {
                                let _ = window.hide();
                            } else {
                                let _ = window.show();
                                let _ = window.set_focus();
                            }
                        }
                    }
                })
                .build(app)?;

            // ---- Close button hides to menu bar instead of quitting ----
            if let Some(window) = app.get_webview_window("main") {
                let win = window.clone();
                window.on_window_event(move |event| {
                    if let WindowEvent::CloseRequested { api, .. } = event {
                        api.prevent_close();
                        let _ = win.hide();
                    }
                });
            }

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Meridian Social AI desktop application");
}
