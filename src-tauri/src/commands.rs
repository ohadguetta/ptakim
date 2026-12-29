use crate::db::{Db, Hit, Library, NewNote, NoteBody, Result};
use crate::vault::{self, enclave};
use crate::files::{self, InFile, OutFile, OutImage};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{ipc::InvokeBody, ipc::Request, AppHandle, State};

pub struct AppDb(pub Mutex<Db>);
type Store<'a> = State<'a, AppDb>;

impl AppDb {
    fn with<T>(&self, f: impl FnOnce(&mut Db) -> Result<T>) -> Result<T> {
        f(&mut self.0.lock().unwrap_or_else(|p| p.into_inner()))
    }

    /// The bytes and target path of each image in an export. Images that are gone are left out.
    pub fn export_images(&self, images: Vec<OutImage>) -> Result<Vec<(Vec<u8>, String)>> {
        self.with(|db| Ok(images.into_iter().filter_map(|i| db.image_bytes(&i.name).ok().map(|b| (b, i.path))).collect()))
    }
}

macro_rules! commands {
    ($($name:ident($($arg:ident: $ty:ty),*) -> $out:ty = |$db:ident| $body:expr;)*) => {
        $(#[tauri::command(async)]
        pub fn $name(store: Store<'_>, $($arg: $ty),*) -> Result<$out> { store.with(|$db| $body) })*
    };
}

commands! {
    load() -> Library = |db| db.load();
    note_content(id: String) -> Option<String> = |db| db.note_content(&id);
    create_note(note: NewNote) -> () = |db| db.create_note(&note);
    save_note(id: String, body: NoteBody) -> i64 = |db| db.save_note(&id, &body);
    move_note(id: String, folder_id: Option<String>) -> () = |db| db.move_note(&id, folder_id.as_deref());
    set_favorite(id: String, on: bool) -> () = |db| db.set_favorite(&id, on);
    set_tags(id: String, tags: Vec<String>) -> () = |db| db.set_tags(&id, &tags);
    create_folder(id: String, parent_id: Option<String>, name: String) -> () = |db| db.create_folder(&id, parent_id.as_deref(), &name);
    rename_folder(id: String, name: String) -> () = |db| db.rename_folder(&id, &name);
    move_folder(id: String, parent_id: Option<String>) -> () = |db| db.move_folder(&id, parent_id.as_deref());
    trash_note(id: String) -> () = |db| db.trash_note(&id);
    trash_folder(id: String) -> () = |db| db.trash_folder(&id);
    restore(id: String) -> () = |db| db.restore(&id);
    purge(id: Option<String>) -> () = |db| db.purge(id.as_deref());
    search(query: String) -> Vec<Hit> = |db| db.search(&query);
    backlinks(id: String) -> Vec<String> = |db| db.backlinks(&id);
    vault_lock() -> () = |db| { db.lock(); Ok(()) };
    vault_use_code(code: String) -> () = |db| db.new_recovery(&code);
    secure_folder(id: String, on: bool) -> () = |db| db.secure_folder(&id, on);
}

/// Makes a key and returns its recovery code. Nothing is sealed yet, and the vault starts locked,
/// so the interface can check that unlocking works before it relies on it.
#[tauri::command(async)]
pub fn vault_setup(store: Store<'_>) -> Result<String> {
    let (key, code) = (vault::random_key(), vault::new_code());
    let (wrapped, recovery) = (enclave::wrap(&key, true)?, vault::wrap_with_code(&key, &code)?);
    store.with(|db| db.set_vault(&wrapped, &recovery))?;
    Ok(code.to_string())
}

/// Shows the Touch ID prompt. The database stays free while it waits for an answer.
#[tauri::command(async)]
pub fn vault_unlock(store: Store<'_>, reason: String) -> Result<()> {
    let (wrapped, _) = store.with(|db| db.vault())?;
    let key = enclave::unwrap(&wrapped, &reason, true)?;
    store.with(|db| db.unlock(key))
}

/// Opens with the recovery code, and lets this Mac's Touch ID open the vault from now on.
#[tauri::command(async)]
pub fn vault_unlock_with_code(store: Store<'_>, code: String) -> Result<()> {
    let (_, recovery) = store.with(|db| db.vault())?;
    let key = vault::unwrap_with_code(&recovery, &code)?;
    let wrapped = enclave::wrap(&key, true);
    store.with(|db| {
        if let Ok(w) = &wrapped {
            db.set_enclave(w)?;
        }
        db.unlock(key)
    })
}

/// Suggests a recovery code. The current one keeps working until `vault_use_code`.
#[tauri::command]
pub fn vault_new_code() -> String {
    vault::new_code().to_string()
}

/// The image arrives as raw bytes, with its file type in the `x-ext` header and its note in `x-note`.
#[tauri::command(async)]
pub fn save_image(store: Store<'_>, request: Request<'_>) -> Result<String> {
    let InvokeBody::Raw(bytes) = request.body() else { return Err("Expected image bytes".into()) };
    let ext = request.headers().get("x-ext").and_then(|v| v.to_str().ok()).unwrap_or("");
    let note = request.headers().get("x-note").and_then(|v| v.to_str().ok());
    store.with(|db| db.save_image(bytes, ext, note))
}

/// Copies an image that sits next to an imported file into the app. Missing files return None.
#[tauri::command(async)]
pub fn import_image(store: Store<'_>, dir: String, path: String) -> Result<Option<String>> {
    let file = Path::new(&dir).join(&path);
    let ext = file.extension().and_then(|x| x.to_str()).unwrap_or("").to_string();
    match std::fs::read(&file) {
        Ok(bytes) => Ok(store.with(|db| db.save_image(&bytes, &ext, None)).ok()),
        Err(_) => Ok(None),
    }
}

#[tauri::command(async)]
pub fn read_markdown(paths: Vec<String>) -> Result<Vec<InFile>> {
    files::read(&paths)
}

/// Writes an export. With `new_folder`, everything goes into a new folder of that name.
#[tauri::command(async)]
pub fn write_markdown(store: Store<'_>, dir: String, new_folder: Option<String>, files: Vec<OutFile>, images: Vec<OutImage>, dirs: Vec<String>) -> Result<String> {
    let base = match new_folder {
        Some(name) => files::new_dir(Path::new(&dir), &name)?,
        None => PathBuf::from(dir),
    };
    let images = store.export_images(images)?;
    files::write(&base, &files, &images, &dirs)?;
    Ok(base.to_string_lossy().into_owned())
}

#[tauri::command(async)]
pub fn open_url(url: String) -> Result<()> {
    let lower = url.to_ascii_lowercase();
    if !["https://", "http://", "mailto:"].iter().any(|p| lower.starts_with(p)) {
        return Err("Unsupported link".into());
    }
    #[cfg(target_os = "ios")]
    return crate::phone::open_url(&url);
    #[cfg(not(target_os = "ios"))]
    std::process::Command::new("open").arg(url).spawn().map(drop).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn quit(app: AppHandle) {
    app.exit(0);
}

/// Serves stored images to the interface, opening encrypted ones on the way.
pub fn serve_image(app: &AppHandle, path: &str) -> tauri::http::Response<Vec<u8>> {
    use tauri::Manager;
    let name = path.trim_start_matches('/');
    let mime = match name.rsplit('.').next().unwrap_or("") {
        "jpg" | "jpeg" => "image/jpeg",
        "svg" => "image/svg+xml",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "heic" => "image/heic",
        _ => "image/png",
    };
    let found = app.state::<AppDb>().with(|db| db.image_bytes(name));
    let res = tauri::http::Response::builder().header("cache-control", "no-store");
    match found {
        Ok(bytes) => res.header("content-type", mime).body(bytes),
        Err(_) => res.status(404).body(vec![]),
    }
    .expect("valid response")
}
