//! Reading and writing Markdown files outside the app's own folder.
use serde::{Deserialize, Serialize};
use std::path::{Component, Path, PathBuf};

type Result<T> = std::result::Result<T, String>;

fn e<E: std::fmt::Display>(err: E) -> String {
    err.to_string()
}

#[derive(Deserialize)]
pub struct OutFile {
    pub path: String,
    pub content: String,
}

#[derive(Deserialize)]
pub struct OutImage {
    pub path: String,
    pub name: String,
}

#[derive(Serialize, Debug)]
pub struct InFile {
    /// Path relative to the chosen folder, with forward slashes.
    pub path: String,
    pub content: String,
    /// Absolute folder of the file, for finding its images.
    pub dir: String,
}

fn inside(base: &Path, rel: &str) -> Result<PathBuf> {
    let rel = Path::new(rel);
    if rel.as_os_str().is_empty() || !rel.components().all(|c| matches!(c, Component::Normal(_))) {
        return Err(format!("Invalid path: {}", rel.display()));
    }
    Ok(base.join(rel))
}

/// Creates a new folder, adding a number if the name is taken, so an export never overwrites anything.
pub fn new_dir(parent: &Path, name: &str) -> Result<PathBuf> {
    inside(parent, name)?;
    for i in 1..1000 {
        let dir = parent.join(if i == 1 { name.to_string() } else { format!("{name} {i}") });
        match std::fs::create_dir(&dir) {
            Ok(()) => return Ok(dir),
            Err(err) if err.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(err) => return Err(e(err)),
        }
    }
    Err("No free folder name".into())
}

pub fn write(base: &Path, files: &[OutFile], images: &[(Vec<u8>, String)], dirs: &[String]) -> Result<()> {
    for d in dirs {
        std::fs::create_dir_all(inside(base, d)?).map_err(e)?;
    }
    for f in files {
        let to = inside(base, &f.path)?;
        std::fs::create_dir_all(to.parent().unwrap()).map_err(e)?;
        std::fs::write(to, &f.content).map_err(e)?;
    }
    for (bytes, rel) in images {
        let to = inside(base, rel)?;
        std::fs::create_dir_all(to.parent().unwrap()).map_err(e)?;
        std::fs::write(to, bytes).map_err(e)?;
    }
    Ok(())
}

fn is_md(p: &Path) -> bool {
    p.extension().and_then(|x| x.to_str()).is_some_and(|x| matches!(x.to_ascii_lowercase().as_str(), "md" | "markdown"))
}

fn collect(base: &Path, p: &Path, out: &mut Vec<InFile>) -> Result<()> {
    let hidden = p.file_name().is_some_and(|n| n.to_string_lossy().starts_with('.'));
    if p != base && (hidden || p.is_symlink()) {
        return Ok(());
    }
    if p.is_dir() {
        let mut entries: Vec<_> = std::fs::read_dir(p).map_err(e)?.filter_map(|x| x.ok()).map(|x| x.path()).collect();
        entries.sort();
        for x in entries {
            collect(base, &x, out)?;
        }
    } else if is_md(p) {
        let bytes = std::fs::read(p).map_err(e)?;
        let rel = p.strip_prefix(base).map_err(e)?;
        out.push(InFile {
            path: rel.components().map(|c| c.as_os_str().to_string_lossy()).collect::<Vec<_>>().join("/"),
            content: String::from_utf8_lossy(&bytes).trim_start_matches('\u{feff}').to_string(),
            dir: p.parent().unwrap_or(base).to_string_lossy().into_owned(),
        });
    }
    Ok(())
}

/// Reads the chosen Markdown files, and every Markdown file inside the chosen folders.
pub fn read(paths: &[String]) -> Result<Vec<InFile>> {
    let mut out = vec![];
    for p in paths.iter().map(Path::new) {
        let base = if p.is_dir() { p } else { p.parent().unwrap_or(p) };
        collect(base, p, &mut out)?;
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn export_then_read_back() {
        let t = tempfile::tempdir().unwrap();
        let dir = new_dir(t.path(), "ייצוא").unwrap();
        let second = new_dir(t.path(), "ייצוא").unwrap();
        assert_ne!(dir, second);
        let f = |p: &str| OutFile { path: p.into(), content: "# שלום".into() };
        write(&dir, &[f("עבודה/פגישה.md"), f("a.md")], &[], &["ריקה".into()]).unwrap();
        assert!(dir.join("ריקה").is_dir());
        let mut got: Vec<_> = read(&[dir.to_string_lossy().into()]).unwrap().into_iter().map(|x| x.path).collect();
        got.sort();
        assert_eq!(got, ["a.md", "עבודה/פגישה.md"]);
        assert_eq!(read(&[dir.join("a.md").to_string_lossy().into()]).unwrap()[0].path, "a.md");
    }

    #[test]
    fn refuses_paths_outside_the_export() {
        let t = tempfile::tempdir().unwrap();
        for p in ["../x.md", "/tmp/x.md", "a/../../x.md", ""] {
            assert!(write(t.path(), &[OutFile { path: p.into(), content: String::new() }], &[], &[]).is_err(), "{p}");
        }
    }
}
