//! Calls into swift/phone.swift, and the Markdown export that uses the share sheet.
use crate::commands::AppDb;
use crate::files::{self, OutFile, OutImage};
use std::ffi::{c_char, CString};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

type Result<T> = std::result::Result<T, String>;

extern "C" {
    fn phone_setup();
    fn phone_open_url(url: *const c_char);
    fn phone_share(path: *const c_char, is_folder: bool);
}

fn export_dir(app: &AppHandle) -> Result<PathBuf> {
    Ok(app.path().app_cache_dir().map_err(|e| e.to_string())?.join("export"))
}

pub fn setup(app: &AppHandle) {
    // Exports are readable by anyone, so none may stay behind from an earlier run.
    if let Ok(dir) = export_dir(app) {
        let _ = std::fs::remove_dir_all(dir);
    }
    unsafe { phone_setup() }
}

pub fn open_url(url: &str) -> Result<()> {
    let url = CString::new(url).map_err(|e| e.to_string())?;
    unsafe { phone_open_url(url.as_ptr()) }
    Ok(())
}

/// Writes the export to a temporary folder and hands it to iOS: a lone file is shared, anything more is saved as a folder.
#[tauri::command(async)]
pub fn share_markdown(app: AppHandle, name: String, files: Vec<OutFile>, images: Vec<OutImage>, dirs: Vec<String>) -> Result<()> {
    let root = export_dir(&app)?;
    let _ = std::fs::remove_dir_all(&root);
    std::fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    let base = files::new_dir(&root, &name)?;
    let images = app.state::<AppDb>().export_images(images)?;
    files::write(&base, &files, &images, &dirs)?;
    let single = files.len() == 1 && images.is_empty() && dirs.is_empty();
    let target: PathBuf = if single { base.join(Path::new(&files[0].path)) } else { base };
    let path = CString::new(target.to_string_lossy().as_bytes()).map_err(|e| e.to_string())?;
    unsafe { phone_share(path.as_ptr(), !single) }
    Ok(())
}
