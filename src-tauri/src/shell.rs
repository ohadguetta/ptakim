//! Running in the background, and the shortcuts that work from any app.
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

/// The shortcuts that could not be registered, for the shortcuts list.
#[derive(Default)]
pub struct Failed(Mutex<Vec<String>>);

pub fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// Each shortcut shows the window, and all but `openApp` then send it a command as an event.
pub fn register_shortcuts(app: &AppHandle) {
    for (code, action) in [(Code::KeyP, "openApp"), (Code::KeyN, "newNote"), (Code::KeyK, "search")] {
        let keys = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), code);
        let result = app.global_shortcut().on_shortcut(keys, move |app, _, event| {
            if event.state() == ShortcutState::Pressed {
                show_main(app);
                if action != "openApp" {
                    let _ = app.emit_to("main", "global-shortcut", action);
                }
            }
        });
        if let Err(error) = result {
            eprintln!("could not register the {action} shortcut: {error}");
            app.state::<Failed>().0.lock().unwrap().push(action.into());
        }
    }
}

#[tauri::command]
pub fn failed_shortcuts(app: AppHandle) -> Vec<String> {
    app.state::<Failed>().0.lock().unwrap().clone()
}

#[tauri::command]
pub fn open_main(app: AppHandle) {
    show_main(&app);
}

/// Closes the window and leaves the app running.
#[tauri::command]
pub fn hide_main(app: AppHandle) {
    let Some(w) = app.get_webview_window("main") else { return };
    if w.is_fullscreen().unwrap_or(false) {
        // Hiding a full-screen window leaves an empty black space, so leave full screen first.
        let _ = w.set_fullscreen(false);
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(900));
            let _ = w.hide();
        });
    } else {
        let _ = w.hide();
    }
}
