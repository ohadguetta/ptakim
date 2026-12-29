mod commands;
mod db;
mod files;
#[cfg(target_os = "ios")]
mod phone;
#[cfg(desktop)]
mod shell;
mod vault;

use commands::*;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default().plugin(tauri_plugin_dialog::init());
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_global_shortcut::Builder::new().build()).manage(shell::Failed::default());
    builder
        .register_asynchronous_uri_scheme_protocol("ptakim-image", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            std::thread::spawn(move || responder.respond(serve_image(&app, request.uri().path())));
        })
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            app.manage(AppDb(std::sync::Mutex::new(db::Db::open(&dir)?)));
            #[cfg(desktop)]
            shell::register_shortcuts(app.handle());
            #[cfg(target_os = "ios")]
            phone::setup(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            load, note_content, create_note, save_note, move_note, set_favorite, set_tags, create_folder, rename_folder,
            move_folder, trash_note, trash_folder, restore, purge, search, backlinks, save_image, import_image,
            read_markdown, write_markdown, open_url, quit,
            vault_setup, vault_unlock, vault_unlock_with_code, vault_new_code, vault_use_code, vault_lock, secure_folder,
            #[cfg(desktop)]
            shell::failed_shortcuts,
            #[cfg(desktop)]
            shell::open_main,
            #[cfg(desktop)]
            shell::hide_main,
            #[cfg(target_os = "ios")]
            phone::share_markdown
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
