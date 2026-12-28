mod commands;
mod db;
mod files;
mod shell;
mod vault;

use commands::*;
use tauri::Manager;

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .register_asynchronous_uri_scheme_protocol("ptakim-image", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            std::thread::spawn(move || responder.respond(serve_image(&app, request.uri().path())));
        })
        .manage(shell::Failed::default())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            app.manage(AppDb(std::sync::Mutex::new(db::Db::open(&dir)?)));
            shell::register_shortcuts(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            load, note_content, create_note, save_note, move_note, set_favorite, set_tags, create_folder, rename_folder,
            move_folder, trash_note, trash_folder, restore, purge, search, backlinks, save_image, import_image,
            read_markdown, write_markdown, open_url, quit,
            vault_setup, vault_unlock, vault_unlock_with_code, vault_new_code, vault_use_code, vault_lock, secure_folder,
            shell::failed_shortcuts, shell::open_main, shell::hide_main
        ])
        .build(tauri::generate_context!())
        .expect("error while starting the app")
        .run(|_app, _event| {
            // The Dock icon was clicked. The main window may be closed while the app keeps running.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = _event {
                shell::show_main(_app);
            }
        });
}
