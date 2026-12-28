//! SQLite storage. Knows nothing about Tauri, so it can be tested and reused on its own.
use crate::vault::{self, Key, LOCKED};
use rusqlite::{params, params_from_iter, Connection, OptionalExtension, Transaction};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

pub type Result<T> = std::result::Result<T, String>;

fn e<E: std::fmt::Display>(err: E) -> String {
    err.to_string()
}

/// Each entry upgrades the schema by one version. Append only; never edit a released entry.
const MIGRATIONS: &[&str] = &["
CREATE TABLE folders (
  id TEXT PRIMARY KEY,
  parent_id TEXT REFERENCES folders(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  trash_root TEXT
);
CREATE TABLE notes (
  id TEXT PRIMARY KEY,
  folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  favorite INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  trash_root TEXT
);
CREATE INDEX notes_folder ON notes(folder_id);
CREATE TABLE tags (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE);
CREATE TABLE note_tags (
  note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  PRIMARY KEY (note_id, tag_id)
);
CREATE TABLE note_links (
  from_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  to_id TEXT NOT NULL,
  PRIMARY KEY (from_id, to_id)
);
CREATE INDEX note_links_to ON note_links(to_id);
CREATE TABLE images (name TEXT PRIMARY KEY, created_at INTEGER NOT NULL);
CREATE TABLE note_text (note_id TEXT PRIMARY KEY REFERENCES notes(id) ON DELETE CASCADE, body TEXT NOT NULL);
CREATE VIRTUAL TABLE notes_fts USING fts5(id UNINDEXED, title, body, tokenize = 'trigram');
", "
-- Secure folders. A sealed note keeps its title, tags and content only in the sealed columns.
ALTER TABLE folders ADD COLUMN secure INTEGER NOT NULL DEFAULT 0;
ALTER TABLE folders ADD COLUMN sealed_name BLOB;
ALTER TABLE notes ADD COLUMN sealed_meta BLOB;
ALTER TABLE notes ADD COLUMN sealed_body BLOB;
CREATE TABLE note_images (
  note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  PRIMARY KEY (note_id, name)
);
CREATE TABLE vault (id INTEGER PRIMARY KEY CHECK (id = 1), enclave BLOB NOT NULL, recovery BLOB NOT NULL);
"];

/// Marks an image file as encrypted.
const SEALED_IMAGE: &[u8] = b"PTAKIM-SEALED-1\n";
/// Folders that are secure, or inside one that is.
const SECURE: &str = "(WITH RECURSIVE s(id) AS (SELECT id FROM folders WHERE secure UNION SELECT f.id FROM folders f JOIN s ON f.parent_id = s.id) SELECT id FROM s)";

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Folder {
    pub id: String,
    pub parent_id: Option<String>,
    pub name: String,
    /// Set on the secure folder itself, not on folders inside it.
    pub secure: bool,
    pub deleted_at: Option<i64>,
    pub trash_root: Option<String>,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NoteMeta {
    pub id: String,
    pub folder_id: Option<String>,
    pub title: String,
    pub favorite: bool,
    pub created_at: i64,
    pub updated_at: i64,
    pub deleted_at: Option<i64>,
    pub trash_root: Option<String>,
    pub tags: Vec<String>,
    pub secure: bool,
}

#[derive(Serialize, Debug, Clone, Copy, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum VaultState {
    /// Nothing is secured.
    None,
    Locked,
    Open,
}

/// While locked, the contents of secure folders are left out.
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Library {
    pub vault: VaultState,
    pub locked_in_trash: i64,
    pub folders: Vec<Folder>,
    pub notes: Vec<NoteMeta>,
}

#[derive(Serialize, Deserialize, Debug, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct NoteBody {
    pub title: String,
    pub content: String,
    pub text: String,
    pub links: Vec<String>,
}

#[derive(Deserialize, Debug, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct NewNote {
    pub id: String,
    pub folder_id: Option<String>,
    #[serde(default)]
    pub favorite: bool,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(flatten)]
    pub body: NoteBody,
}

#[derive(Serialize, Deserialize)]
struct SealedMeta {
    title: String,
    tags: Vec<String>,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Hit {
    pub id: String,
    pub before: String,
    pub hit: String,
    pub after: String,
}

pub struct Db {
    conn: Connection,
    dir: PathBuf,
    /// Present while the secure folders are open.
    key: Option<Key>,
}

pub fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

/// Hebrew vowel points and cantillation marks. The maqaf (05BE) and similar punctuation are kept.
fn is_niqqud(c: char) -> bool {
    matches!(c, '\u{0591}'..='\u{05BD}' | '\u{05BF}' | '\u{05C1}' | '\u{05C2}' | '\u{05C4}' | '\u{05C5}' | '\u{05C7}')
}

pub fn normalize(s: &str) -> String {
    s.chars().filter(|c| !is_niqqud(*c)).flat_map(char::to_lowercase).collect()
}

/// Cuts a short extract around the first match, taken from the original text.
fn snippet(text: &str, term: &str) -> (String, String, String) {
    let orig: Vec<char> = text.chars().map(|c| if c.is_whitespace() { ' ' } else { c }).collect();
    let mut norm: Vec<char> = Vec::new();
    let mut at: Vec<usize> = Vec::new();
    for (i, c) in orig.iter().enumerate().filter(|(_, c)| !is_niqqud(**c)) {
        for l in c.to_lowercase() {
            norm.push(l);
            at.push(i);
        }
    }
    let term: Vec<char> = term.chars().collect();
    let take = |a: usize, b: usize| orig[a..b].iter().collect::<String>();
    let found = (!term.is_empty()).then(|| norm.windows(term.len()).position(|w| w == term.as_slice())).flatten();
    match found {
        Some(p) => {
            let start = at[p];
            let mut end = at[p + term.len() - 1] + 1;
            while end < orig.len() && is_niqqud(orig[end]) {
                end += 1;
            }
            let from = start.saturating_sub(40);
            let to = (end + 80).min(orig.len());
            let lead = if from > 0 { "…" } else { "" };
            let tail = if to < orig.len() { "…" } else { "" };
            (format!("{lead}{}", take(from, start)), take(start, end), format!("{}{tail}", take(end, to)))
        }
        None => (take(0, orig.len().min(120)), String::new(), String::new()),
    }
}

impl Db {
    pub fn open(dir: &Path) -> Result<Db> {
        std::fs::create_dir_all(dir.join("images")).map_err(e)?;
        let conn = Connection::open(dir.join("notes.db")).map_err(e)?;
        conn.pragma_update(None, "journal_mode", "WAL").map_err(e)?;
        conn.pragma_update(None, "foreign_keys", true).map_err(e)?;
        conn.pragma_update(None, "secure_delete", true).map_err(e)?;
        let mut db = Db { conn, dir: dir.to_path_buf(), key: None };
        db.migrate(MIGRATIONS)?;
        Ok(db)
    }

    fn migrate(&mut self, steps: &[&str]) -> Result<()> {
        let version: usize = self.conn.pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0)).map_err(e)? as usize;
        if version > steps.len() {
            return Err("This database was created by a newer version of the app.".into());
        }
        if version == steps.len() {
            return Ok(());
        }
        if version > 0 {
            let backups = self.dir.join("backups");
            std::fs::create_dir_all(&backups).map_err(e)?;
            let file = backups.join(format!("notes-v{version}-{}.db", now()));
            self.conn.execute("VACUUM INTO ?1", [file.to_string_lossy()]).map_err(e)?;
        }
        let tx = self.conn.transaction().map_err(e)?;
        for step in &steps[version..] {
            tx.execute_batch(step).map_err(e)?;
        }
        tx.pragma_update(None, "user_version", steps.len() as i64).map_err(e)?;
        tx.commit().map_err(e)
    }

    fn tx<T>(&mut self, f: impl FnOnce(&Transaction, Option<&Key>) -> Result<T>) -> Result<T> {
        let tx = self.conn.transaction().map_err(e)?;
        let out = f(&tx, self.key.as_ref())?;
        tx.commit().map_err(e)?;
        Ok(out)
    }

    pub fn load(&self) -> Result<Library> {
        let key = self.key.as_ref();
        let mut folders = vec![];
        let mut q = self.conn.prepare("SELECT id, parent_id, name, deleted_at, trash_root, secure, sealed_name FROM folders ORDER BY created_at, rowid").map_err(e)?;
        let mut rows = q.query([]).map_err(e)?;
        while let Some(r) = rows.next().map_err(e)? {
            let mut f = (|| -> rusqlite::Result<_> { Ok(Folder { id: r.get(0)?, parent_id: r.get(1)?, name: r.get(2)?, deleted_at: r.get(3)?, trash_root: r.get(4)?, secure: r.get(5)? }) })().map_err(e)?;
            if let Some(sealed) = r.get::<_, Option<Vec<u8>>>(6).map_err(e)? {
                let Some(key) = key else { continue };
                f.name = open_text(key, &format!("folder:{}", f.id), &sealed)?;
            }
            folders.push(f);
        }
        let mut tags: std::collections::HashMap<String, Vec<String>> = Default::default();
        let mut q = self.conn.prepare("SELECT nt.note_id, t.name FROM note_tags nt JOIN tags t ON t.id = nt.tag_id ORDER BY nt.position").map_err(e)?;
        for row in q.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))).map_err(e)? {
            let (id, tag) = row.map_err(e)?;
            tags.entry(id).or_default().push(tag);
        }
        let mut notes = vec![];
        let mut q = self
            .conn
            .prepare("SELECT id, folder_id, title, favorite, created_at, updated_at, deleted_at, trash_root, sealed_meta FROM notes ORDER BY created_at, rowid")
            .map_err(e)?;
        let mut rows = q.query([]).map_err(e)?;
        while let Some(r) = rows.next().map_err(e)? {
            let mut n = (|| -> rusqlite::Result<_> {
                let id: String = r.get(0)?;
                Ok(NoteMeta {
                    tags: tags.remove(&id).unwrap_or_default(),
                    id,
                    folder_id: r.get(1)?,
                    title: r.get(2)?,
                    favorite: r.get(3)?,
                    created_at: r.get(4)?,
                    updated_at: r.get(5)?,
                    deleted_at: r.get(6)?,
                    trash_root: r.get(7)?,
                    secure: false,
                })
            })()
            .map_err(e)?;
            if let Some(sealed) = r.get::<_, Option<Vec<u8>>>(8).map_err(e)? {
                let Some(key) = key else { continue };
                let meta: SealedMeta = open_json(key, &format!("meta:{}", n.id), &sealed)?;
                (n.title, n.tags, n.secure) = (meta.title, meta.tags, true);
            }
            notes.push(n);
        }
        let vault = match (self.vault_in_use()?, key) {
            (false, _) => VaultState::None,
            (true, None) => VaultState::Locked,
            (true, Some(_)) => VaultState::Open,
        };
        let locked_in_trash = if key.is_some() { 0 } else {
            self.conn
                .query_row("SELECT (SELECT count(*) FROM notes WHERE sealed_meta IS NOT NULL AND trash_root = id) + (SELECT count(*) FROM folders WHERE sealed_name IS NOT NULL AND trash_root = id)", [], |r| r.get(0))
                .map_err(e)?
        };
        Ok(Library { vault, locked_in_trash, folders, notes })
    }

    pub fn note_content(&self, id: &str) -> Result<Option<String>> {
        Ok(read_note(&self.conn, self.key.as_ref(), id)?.map(|n| n.body.content))
    }

    pub fn create_note(&mut self, n: &NewNote) -> Result<()> {
        self.tx(|tx, key| {
            tx.execute(
                "INSERT INTO notes (id, folder_id, title, content, favorite, created_at, updated_at) VALUES (?1, ?2, '', '', ?3, ?4, ?4)",
                params![n.id, n.folder_id, n.favorite, now()],
            )
            .map_err(e)?;
            write_note(tx, key, &n.id, &n.body, &n.tags, is_secure(tx, n.folder_id.as_deref())?)
        })?;
        self.sync_images(&image_names(&n.body.content))
    }

    /// Saves the document, its search text and its links together. Returns the new update time.
    pub fn save_note(&mut self, id: &str, body: &NoteBody) -> Result<i64> {
        let t = self.tx(|tx, key| {
            let old = read_note(tx, key, id)?.ok_or("Note not found")?;
            let t = now();
            tx.execute("UPDATE notes SET updated_at = ?2 WHERE id = ?1", params![id, t]).map_err(e)?;
            write_note(tx, key, id, body, &old.tags, old.sealed)?;
            Ok(t)
        })?;
        self.sync_images(&image_names(&body.content))?;
        Ok(t)
    }

    pub fn move_note(&mut self, id: &str, folder: Option<&str>) -> Result<()> {
        self.tx_settle(|tx, _| tx.execute("UPDATE notes SET folder_id = ?2 WHERE id = ?1", params![id, folder]).map(drop).map_err(e))
    }

    pub fn set_favorite(&mut self, id: &str, on: bool) -> Result<()> {
        self.conn.execute("UPDATE notes SET favorite = ?2 WHERE id = ?1", params![id, on]).map(drop).map_err(e)
    }

    pub fn set_tags(&mut self, id: &str, tags: &[String]) -> Result<()> {
        self.tx(|tx, key| {
            let n = read_note(tx, key, id)?.ok_or("Note not found")?;
            write_note(tx, key, id, &n.body, tags, n.sealed)
        })
    }

    pub fn create_folder(&mut self, id: &str, parent: Option<&str>, name: &str) -> Result<()> {
        self.tx(|tx, key| {
            tx.execute("INSERT INTO folders (id, parent_id, name, created_at, updated_at) VALUES (?1, ?2, '', ?3, ?3)", params![id, parent, now()]).map_err(e)?;
            write_folder_name(tx, key, id, name, is_secure(tx, parent)?)
        })
    }

    pub fn rename_folder(&mut self, id: &str, name: &str) -> Result<()> {
        self.tx(|tx, key| {
            if is_secure(tx, Some(id))? && key.is_none() {
                return Err(LOCKED.into());
            }
            let sealed: bool = tx.query_row("SELECT sealed_name IS NOT NULL FROM folders WHERE id = ?1", [id], |r| r.get(0)).map_err(e)?;
            tx.execute("UPDATE folders SET updated_at = ?2 WHERE id = ?1", params![id, now()]).map_err(e)?;
            write_folder_name(tx, key, id, name, sealed)
        })
    }

    pub fn move_folder(&mut self, id: &str, parent: Option<&str>) -> Result<()> {
        if let Some(p) = parent {
            if subtree(&self.conn, id).map_err(e)?.iter().any(|x| x == p) {
                return Err("A folder cannot be moved into itself.".into());
            }
        }
        self.tx_settle(|tx, _| tx.execute("UPDATE folders SET parent_id = ?2, updated_at = ?3 WHERE id = ?1", params![id, parent, now()]).map(drop).map_err(e))
    }

    // Secure folders

    fn vault_in_use(&self) -> Result<bool> {
        self.conn
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM folders WHERE secure OR sealed_name IS NOT NULL) OR EXISTS(SELECT 1 FROM notes WHERE sealed_meta IS NOT NULL)",
                [],
                |r| r.get(0),
            )
            .map_err(e)
    }

    /// Stores a new wrapped key. Refused once anything is sealed, since the old key would be lost.
    pub fn set_vault(&mut self, enclave: &[u8], recovery: &[u8]) -> Result<()> {
        if self.vault_in_use()? {
            return Err("Secure folders are already set up.".into());
        }
        self.key = None;
        self.conn.execute("INSERT OR REPLACE INTO vault (id, enclave, recovery) VALUES (1, ?1, ?2)", params![enclave, recovery]).map(drop).map_err(e)
    }

    /// The vault key as wrapped by the Secure Enclave, and by the recovery code.
    pub fn vault(&self) -> Result<(Vec<u8>, Vec<u8>)> {
        self.conn.query_row("SELECT enclave, recovery FROM vault", [], |r| Ok((r.get(0)?, r.get(1)?))).map_err(e)
    }

    pub fn set_enclave(&mut self, enclave: &[u8]) -> Result<()> {
        self.conn.execute("UPDATE vault SET enclave = ?1", [enclave]).map(drop).map_err(e)
    }

    pub fn new_recovery(&mut self, code: &str) -> Result<()> {
        let wrapped = vault::wrap_with_code(self.key.as_ref().ok_or(LOCKED)?, code)?;
        self.conn.execute("UPDATE vault SET recovery = ?1", [wrapped]).map(drop).map_err(e)
    }

    pub fn unlock(&mut self, key: Key) -> Result<()> {
        self.key = Some(key);
        // Finishes image work that a crash may have interrupted.
        let names = self.sealed_note_images()?;
        self.sync_images(&names)
    }

    pub fn lock(&mut self) {
        self.key = None;
    }

    pub fn secure_folder(&mut self, id: &str, on: bool) -> Result<()> {
        if self.key.is_none() {
            return Err(LOCKED.into());
        }
        self.tx_settle(|tx, _| tx.execute("UPDATE folders SET secure = ?2 WHERE id = ?1", params![id, on]).map(drop).map_err(e))
    }

    /// Makes a change that may move things in or out of a secure folder, then seals or opens what moved.
    fn tx_settle(&mut self, f: impl FnOnce(&Transaction, Option<&Key>) -> Result<()>) -> Result<()> {
        let (images, sealed) = self.tx(|tx, key| {
            f(tx, key)?;
            settle(tx, key)
        })?;
        self.sync_images(&images)?;
        if sealed { self.scrub() } else { Ok(()) }
    }

    /// Clears readable traces of notes that were just sealed: free pages, the search index, the log and older backups.
    fn scrub(&mut self) -> Result<()> {
        const CLEAN: &str = "INSERT INTO notes_fts(notes_fts) VALUES('optimize'); VACUUM;";
        self.conn.execute_batch(CLEAN).map_err(e)?;
        self.conn.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(())).map_err(e)?;
        let ids: Vec<String> = column(&self.conn, "SELECT id FROM notes WHERE sealed_meta IS NOT NULL", [])?;
        let folders: Vec<String> = column(&self.conn, "SELECT id FROM folders WHERE sealed_name IS NOT NULL", [])?;
        let Ok(backups) = std::fs::read_dir(self.dir.join("backups")) else { return Ok(()) };
        for path in backups.filter_map(|f| f.ok()).map(|f| f.path()).filter(|p| p.extension().is_some_and(|x| x == "db")) {
            let old = Connection::open(path).map_err(e)?;
            old.pragma_update(None, "foreign_keys", true).map_err(e)?;
            old.pragma_update(None, "secure_delete", true).map_err(e)?;
            for id in &ids {
                // Copies that were sealed already are safe to keep. Version 1 has no sealed column.
                let sealed = old.query_row("SELECT sealed_meta IS NOT NULL FROM notes WHERE id = ?1", [id], |r| r.get::<_, bool>(0)).unwrap_or(false);
                if !sealed {
                    old.execute("DELETE FROM notes_fts WHERE id = ?1", [id]).map_err(e)?;
                    old.execute("DELETE FROM notes WHERE id = ?1", [id]).map_err(e)?;
                }
            }
            for id in &folders {
                old.execute("UPDATE folders SET name = '' WHERE id = ?1", [id]).map_err(e)?;
            }
            old.execute("DELETE FROM tags WHERE id NOT IN (SELECT tag_id FROM note_tags)", []).map_err(e)?;
            old.execute_batch(CLEAN).map_err(e)?;
        }
        Ok(())
    }

    fn sealed_note_images(&self) -> Result<Vec<String>> {
        column(&self.conn, "SELECT DISTINCT name FROM note_images", [])
    }

    /// Encrypts images that only sealed notes use, and opens images that a regular note uses.
    fn sync_images(&self, names: &[String]) -> Result<()> {
        let Some(key) = &self.key else { return Ok(()) };
        for name in names {
            let Ok(path) = self.image_path(name) else { continue };
            let Ok(bytes) = std::fs::read(&path) else { continue };
            let (plain, sealed): (bool, bool) = self
                .conn
                .query_row("SELECT EXISTS(SELECT 1 FROM notes WHERE instr(content, ?1) > 0), EXISTS(SELECT 1 FROM note_images WHERE name = ?1)", [name], |r| Ok((r.get(0)?, r.get(1)?)))
                .map_err(e)?;
            let is_sealed = bytes.starts_with(SEALED_IMAGE);
            if plain && is_sealed {
                replace_file(&path, &open_image(key, name, &bytes)?)?;
            } else if !plain && sealed && !is_sealed {
                replace_file(&path, &seal_image(key, name, &bytes)?)?;
            }
        }
        Ok(())
    }

    pub fn trash_note(&mut self, id: &str) -> Result<()> {
        self.conn
            .execute("UPDATE notes SET deleted_at = ?2, trash_root = id WHERE id = ?1 AND deleted_at IS NULL", params![id, now()])
            .map(drop)
            .map_err(e)
    }

    /// Trashes a folder with everything in it. Items already in the trash keep their own entry.
    pub fn trash_folder(&mut self, id: &str) -> Result<()> {
        self.tx(|tx, key| {
            let t = now();
            for f in subtree(tx, id).map_err(e)? {
                if key.is_none() && is_secure(tx, Some(&f))? {
                    return Err(LOCKED.into());
                }
                tx.execute("UPDATE notes SET deleted_at = ?2, trash_root = ?3 WHERE folder_id = ?1 AND deleted_at IS NULL", params![f, t, id]).map_err(e)?;
                tx.execute("UPDATE folders SET deleted_at = ?2, trash_root = ?3 WHERE id = ?1 AND deleted_at IS NULL", params![f, t, id]).map_err(e)?;
            }
            Ok(())
        })
    }

    /// Restores one trash entry (a note, or a folder with its contents).
    /// If its old location is gone or still in the trash, it returns to the top level.
    pub fn restore(&mut self, root: &str) -> Result<()> {
        self.tx_settle(|tx, _| {
            tx.execute("UPDATE folders SET deleted_at = NULL, trash_root = NULL WHERE trash_root = ?1", [root]).map_err(e)?;
            tx.execute("UPDATE notes SET deleted_at = NULL, trash_root = NULL WHERE trash_root = ?1", [root]).map_err(e)?;
            let gone = "IN (SELECT id FROM folders WHERE deleted_at IS NOT NULL)";
            tx.execute(&format!("UPDATE folders SET parent_id = NULL WHERE id = ?1 AND parent_id {gone}"), [root]).map_err(e)?;
            tx.execute(&format!("UPDATE notes SET folder_id = NULL WHERE id = ?1 AND folder_id {gone}"), [root]).map_err(e)?;
            Ok(())
        })
    }

    /// Permanently deletes one trash entry, or the whole trash when `root` is None.
    pub fn purge(&mut self, root: Option<&str>) -> Result<()> {
        let filter = "deleted_at IS NOT NULL AND (?1 IS NULL OR trash_root = ?1)";
        let images = self.tx(|tx, key| {
            let sealed: bool = tx
                .query_row(
                    &format!("SELECT EXISTS(SELECT 1 FROM notes WHERE sealed_meta IS NOT NULL AND {filter}) OR EXISTS(SELECT 1 FROM folders WHERE (secure OR sealed_name IS NOT NULL) AND {filter})"),
                    [root],
                    |r| r.get(0),
                )
                .map_err(e)?;
            if sealed && key.is_none() {
                return Err(LOCKED.into());
            }
            let mut images: Vec<String> = column(tx, &format!("SELECT name FROM note_images WHERE note_id IN (SELECT id FROM notes WHERE {filter})"), [root])?;
            for content in column(tx, &format!("SELECT content FROM notes WHERE {filter}"), [root])? {
                images.extend(image_names(&content));
            }
            tx.execute(&format!("DELETE FROM notes_fts WHERE id IN (SELECT id FROM notes WHERE {filter})"), [root]).map_err(e)?;
            tx.execute(&format!("DELETE FROM notes WHERE {filter}"), [root]).map_err(e)?;
            tx.execute(&format!("DELETE FROM folders WHERE {filter}"), [root]).map_err(e)?;
            tx.execute("DELETE FROM tags WHERE id NOT IN (SELECT tag_id FROM note_tags)", []).map_err(e)?;
            Ok(images)
        })?;
        self.remove_unused_images(&images)
    }

    /// Deletes images no note uses: those of the notes just deleted, and any left over for a day.
    /// Newer ones are kept, because an image may be in a note that is not saved yet, or return with undo.
    fn remove_unused_images(&mut self, from_deleted: &[String]) -> Result<()> {
        let unused = column(
            &self.conn,
            "SELECT name FROM images i WHERE NOT EXISTS (SELECT 1 FROM notes WHERE instr(content, i.name) > 0) AND NOT EXISTS (SELECT 1 FROM note_images WHERE name = i.name)",
            [],
        )?;
        for name in unused {
            let old: bool = self.conn.query_row("SELECT created_at < ?2 FROM images WHERE name = ?1", params![name, now() - 86_400_000], |r| r.get(0)).map_err(e)?;
            if old || from_deleted.contains(&name) {
                let _ = std::fs::remove_file(self.dir.join("images").join(&name));
                self.conn.execute("DELETE FROM images WHERE name = ?1", [&name]).map_err(e)?;
            }
        }
        Ok(())
    }

    pub fn search(&self, query: &str) -> Result<Vec<Hit>> {
        let query = normalize(query);
        let terms: Vec<String> = query.split_whitespace().map(String::from).collect();
        if terms.is_empty() {
            return Ok(vec![]);
        }
        // The trigram index needs three letters; shorter words are matched by scanning.
        let (long, short): (Vec<_>, Vec<_>) = terms.iter().cloned().partition(|t| t.chars().count() >= 3);
        let mut args: Vec<String> = vec![terms[0].clone()];
        let mut wheres = vec!["n.deleted_at IS NULL".to_string()];
        if !long.is_empty() {
            args.push(long.iter().map(|t| format!("\"{}\"", t.replace('"', "\"\""))).collect::<Vec<_>>().join(" AND "));
            wheres.push(format!("notes_fts MATCH ?{}", args.len()));
        }
        for t in short {
            args.push(t);
            let n = args.len();
            wheres.push(format!("(instr(notes_fts.title, ?{n}) > 0 OR instr(notes_fts.body, ?{n}) > 0)"));
        }
        let sql = format!(
            "SELECT n.id, x.body FROM notes_fts JOIN notes n ON n.id = notes_fts.id JOIN note_text x ON x.note_id = n.id
             WHERE {} ORDER BY instr(notes_fts.title, ?1) = 0, n.updated_at DESC LIMIT 50",
            wheres.join(" AND ")
        );
        let mut q = self.conn.prepare(&sql).map_err(e)?;
        let rows = q
            .query_map(params_from_iter(args.iter()), |r| {
                let (before, hit, after) = snippet(&r.get::<_, String>(1)?, &terms[0]);
                Ok(Hit { id: r.get(0)?, before, hit, after })
            })
            .map_err(e)?;
        let mut hits: Vec<(bool, Hit)> = rows.map(|h| h.map(|h| (false, h))).collect::<rusqlite::Result<_>>().map_err(e)?;
        for (id, body) in self.open_sealed()? {
            let (title, text) = (normalize(&body.title), normalize(&body.text));
            if terms.iter().all(|t| title.contains(t) || text.contains(t)) {
                let (before, hit, after) = snippet(&body.text, &terms[0]);
                hits.push((title.contains(&terms[0]), Hit { id, before, hit, after }));
            }
        }
        // Regular notes are sorted already. Sealed notes whose title matches go first.
        hits.sort_by_key(|(title, _)| !title);
        Ok(hits.into_iter().map(|(_, h)| h).collect())
    }

    /// Sealed notes outside the trash, newest first. Empty while locked.
    fn open_sealed(&self) -> Result<Vec<(String, NoteBody)>> {
        let Some(key) = &self.key else { return Ok(vec![]) };
        let ids = column(&self.conn, "SELECT id FROM notes WHERE sealed_meta IS NOT NULL AND deleted_at IS NULL ORDER BY updated_at DESC", [])?;
        ids.into_iter().map(|id| Ok((id.clone(), read_note(&self.conn, Some(key), &id)?.ok_or("Note not found")?.body))).collect()
    }

    pub fn backlinks(&self, id: &str) -> Result<Vec<String>> {
        let mut q = self
            .conn
            .prepare("SELECT n.id FROM note_links l JOIN notes n ON n.id = l.from_id WHERE l.to_id = ?1 AND n.id != ?1 AND n.deleted_at IS NULL ORDER BY n.title")
            .map_err(e)?;
        let rows = q.query_map([id], |r| r.get(0)).map_err(e)?;
        let mut from: Vec<String> = rows.collect::<rusqlite::Result<_>>().map_err(e)?;
        from.extend(self.open_sealed()?.into_iter().filter(|(n, b)| n != id && b.links.iter().any(|l| l == id)).map(|(n, _)| n));
        Ok(from)
    }

    /// Stores an image. One added to a sealed note is encrypted before it reaches the disk.
    pub fn save_image(&mut self, bytes: &[u8], ext: &str, note: Option<&str>) -> Result<String> {
        const ALLOWED: &[&str] = &["png", "jpg", "jpeg", "gif", "webp", "avif", "heic", "svg"];
        let ext = ext.to_ascii_lowercase();
        if !ALLOWED.contains(&ext.as_str()) {
            return Err(format!("Unsupported image type: {ext}"));
        }
        let name = format!("{}.{ext}", uuid::Uuid::new_v4());
        let sealed: bool = self.conn.query_row("SELECT EXISTS(SELECT 1 FROM notes WHERE id = ?1 AND sealed_meta IS NOT NULL)", [note], |r| r.get(0)).map_err(e)?;
        let path = self.dir.join("images").join(&name);
        if sealed {
            std::fs::write(path, seal_image(self.key.as_ref().ok_or(LOCKED)?, &name, bytes)?).map_err(e)?;
        } else {
            std::fs::write(path, bytes).map_err(e)?;
        }
        self.conn.execute("INSERT INTO images (name, created_at) VALUES (?1, ?2)", params![name, now()]).map_err(e)?;
        Ok(name)
    }

    pub fn image_bytes(&self, name: &str) -> Result<Vec<u8>> {
        let bytes = std::fs::read(self.image_path(name)?).map_err(e)?;
        if bytes.starts_with(SEALED_IMAGE) { open_image(self.key.as_ref().ok_or(LOCKED)?, name, &bytes) } else { Ok(bytes) }
    }

    /// Location of a stored image. Only names this database issued are accepted.
    fn image_path(&self, name: &str) -> Result<PathBuf> {
        let known: bool = self.conn.query_row("SELECT EXISTS(SELECT 1 FROM images WHERE name = ?1)", [name], |r| r.get(0)).map_err(e)?;
        if known { Ok(self.dir.join("images").join(name)) } else { Err(format!("Unknown image: {name}")) }
    }
}

fn open_text(key: &Key, place: &str, sealed: &[u8]) -> Result<String> {
    String::from_utf8(vault::open(key, place, sealed)?).map_err(e)
}

fn open_json<T: serde::de::DeserializeOwned>(key: &Key, place: &str, sealed: &[u8]) -> Result<T> {
    serde_json::from_slice(&vault::open(key, place, sealed)?).map_err(e)
}

fn seal_json<T: Serialize>(key: &Key, place: &str, value: &T) -> Result<Vec<u8>> {
    vault::seal(key, place, &serde_json::to_vec(value).map_err(e)?)
}

fn seal_image(key: &Key, name: &str, bytes: &[u8]) -> Result<Vec<u8>> {
    Ok([SEALED_IMAGE, &vault::seal(key, &format!("image:{name}"), bytes)?].concat())
}

fn open_image(key: &Key, name: &str, file: &[u8]) -> Result<Vec<u8>> {
    vault::open(key, &format!("image:{name}"), &file[SEALED_IMAGE.len()..])
}

/// Replaces a file in one step, so a crash leaves either the old or the new one.
fn replace_file(path: &Path, bytes: &[u8]) -> Result<()> {
    let temp = path.with_extension("tmp");
    std::fs::write(&temp, bytes).map_err(e)?;
    std::fs::rename(&temp, path).map_err(e)
}

/// Names of the stored images a document shows.
fn image_names(content: &str) -> Vec<String> {
    content.split("image://").skip(1).map(|s| s.chars().take_while(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '.')).collect()).collect()
}

fn column<P: rusqlite::Params>(conn: &Connection, sql: &str, args: P) -> Result<Vec<String>> {
    let mut q = conn.prepare(sql).map_err(e)?;
    let rows = q.query_map(args, |r| r.get(0)).map_err(e)?;
    rows.collect::<rusqlite::Result<_>>().map_err(e)
}

fn is_secure(conn: &Connection, folder: Option<&str>) -> Result<bool> {
    let Some(folder) = folder else { return Ok(false) };
    conn.query_row(&format!("SELECT ?1 IN {SECURE}"), [folder], |r| r.get(0)).map_err(e)
}

struct StoredNote {
    body: NoteBody,
    tags: Vec<String>,
    sealed: bool,
}

fn read_note(conn: &Connection, key: Option<&Key>, id: &str) -> Result<Option<StoredNote>> {
    type Row = (String, String, Option<Vec<u8>>, Option<Vec<u8>>);
    let row: Option<Row> = conn
        .query_row("SELECT title, content, sealed_meta, sealed_body FROM notes WHERE id = ?1", [id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
        .optional()
        .map_err(e)?;
    let Some((title, content, meta, body)) = row else { return Ok(None) };
    if let (Some(meta), Some(body)) = (meta, body) {
        let key = key.ok_or(LOCKED)?;
        let meta: SealedMeta = open_json(key, &format!("meta:{id}"), &meta)?;
        return Ok(Some(StoredNote { body: open_json(key, &format!("body:{id}"), &body)?, tags: meta.tags, sealed: true }));
    }
    let text = conn.query_row("SELECT body FROM note_text WHERE note_id = ?1", [id], |r| r.get(0)).optional().map_err(e)?.unwrap_or_default();
    let links = column(conn, "SELECT to_id FROM note_links WHERE from_id = ?1", [id])?;
    let tags = column(conn, "SELECT t.name FROM note_tags nt JOIN tags t ON t.id = nt.tag_id WHERE nt.note_id = ?1 ORDER BY nt.position", [id])?;
    Ok(Some(StoredNote { body: NoteBody { title, content, text, links }, tags, sealed: false }))
}

/// Writes a note either readable, with its search text, tags and links, or sealed, with none of them.
fn write_note(tx: &Transaction, key: Option<&Key>, id: &str, b: &NoteBody, tags: &[String], secure: bool) -> Result<()> {
    tx.execute("DELETE FROM note_images WHERE note_id = ?1", [id]).map_err(e)?;
    if !secure {
        tx.execute("UPDATE notes SET title = ?2, content = ?3, sealed_meta = NULL, sealed_body = NULL WHERE id = ?1", params![id, b.title, b.content]).map_err(e)?;
        write_derived(tx, id, b).map_err(e)?;
        return write_tags(tx, id, tags).map_err(e);
    }
    let key = key.ok_or(LOCKED)?;
    let mut clean: Vec<String> = vec![];
    for t in tags.iter().map(|t| t.trim()).filter(|t| !t.is_empty()) {
        if !clean.iter().any(|c| c == t) {
            clean.push(t.into());
        }
    }
    let meta = seal_json(key, &format!("meta:{id}"), &SealedMeta { title: b.title.clone(), tags: clean })?;
    let body = seal_json(key, &format!("body:{id}"), b)?;
    tx.execute("UPDATE notes SET title = '', content = '', sealed_meta = ?2, sealed_body = ?3 WHERE id = ?1", params![id, meta, body]).map_err(e)?;
    for sql in ["DELETE FROM note_text WHERE note_id = ?1", "DELETE FROM notes_fts WHERE id = ?1", "DELETE FROM note_links WHERE from_id = ?1"] {
        tx.execute(sql, [id]).map_err(e)?;
    }
    write_tags(tx, id, &[]).map_err(e)?;
    for name in image_names(&b.content) {
        tx.execute("INSERT OR IGNORE INTO note_images (note_id, name) VALUES (?1, ?2)", [id, &name]).map_err(e)?;
    }
    Ok(())
}

fn write_folder_name(tx: &Transaction, key: Option<&Key>, id: &str, name: &str, sealed: bool) -> Result<()> {
    let blob = if sealed { Some(vault::seal(key.ok_or(LOCKED)?, &format!("folder:{id}"), name.as_bytes())?) } else { None };
    tx.execute("UPDATE folders SET name = ?2, sealed_name = ?3 WHERE id = ?1", params![id, if sealed { "" } else { name }, blob]).map(drop).map_err(e)
}

/// Seals everything now inside a secure folder, and opens what is no longer in one. Items in the trash are
/// never opened, so deleting a secure folder does not expose notes that were trashed from it earlier.
/// Returns the images involved, and whether anything was sealed.
fn settle(tx: &Transaction, key: Option<&Key>) -> Result<(Vec<String>, bool)> {
    let changed = |table: &str, place: &str, sealed: &str| {
        column(
            tx,
            &format!("SELECT id FROM {table} WHERE ({sealed} IS NULL AND {place} IN {SECURE}) OR ({sealed} IS NOT NULL AND deleted_at IS NULL AND ({place} IS NULL OR {place} NOT IN {SECURE}))"),
            [],
        )
    };
    let (mut images, mut any) = (vec![], false);
    for id in changed("notes", "folder_id", "sealed_meta")? {
        let n = read_note(tx, key, &id)?.ok_or("Note not found")?;
        images.extend(image_names(&n.body.content));
        write_note(tx, key, &id, &n.body, &n.tags, !n.sealed)?;
        any |= !n.sealed;
    }
    for id in changed("folders", "parent_id", "sealed_name")? {
        let (name, sealed): (String, Option<Vec<u8>>) = tx.query_row("SELECT name, sealed_name FROM folders WHERE id = ?1", [&id], |r| Ok((r.get(0)?, r.get(1)?))).map_err(e)?;
        match sealed {
            Some(s) => write_folder_name(tx, key, &id, &open_text(key.ok_or(LOCKED)?, &format!("folder:{id}"), &s)?, false)?,
            None => {
                write_folder_name(tx, key, &id, &name, true)?;
                any = true;
            }
        }
    }
    Ok((images, any))
}

/// A folder's id followed by the ids of all folders inside it.
fn subtree(conn: &Connection, id: &str) -> rusqlite::Result<Vec<String>> {
    let mut q = conn.prepare(
        "WITH RECURSIVE t(id) AS (SELECT ?1 UNION SELECT f.id FROM folders f JOIN t ON f.parent_id = t.id) SELECT id FROM t",
    )?;
    let rows = q.query_map([id], |r| r.get(0))?;
    rows.collect()
}

fn write_derived(tx: &Transaction, id: &str, b: &NoteBody) -> rusqlite::Result<()> {
    tx.execute("INSERT INTO note_text (note_id, body) VALUES (?1, ?2) ON CONFLICT(note_id) DO UPDATE SET body = excluded.body", [id, &b.text])?;
    tx.execute("DELETE FROM notes_fts WHERE id = ?1", [id])?;
    tx.execute("INSERT INTO notes_fts (id, title, body) VALUES (?1, ?2, ?3)", [id, &normalize(&b.title), &normalize(&b.text)])?;
    tx.execute("DELETE FROM note_links WHERE from_id = ?1", [id])?;
    for to in &b.links {
        tx.execute("INSERT OR IGNORE INTO note_links (from_id, to_id) VALUES (?1, ?2)", [id, to])?;
    }
    Ok(())
}

fn write_tags(tx: &Transaction, id: &str, tags: &[String]) -> rusqlite::Result<()> {
    tx.execute("DELETE FROM note_tags WHERE note_id = ?1", [id])?;
    for (i, tag) in tags.iter().map(|t| t.trim()).filter(|t| !t.is_empty()).enumerate() {
        tx.execute("INSERT OR IGNORE INTO tags (name) VALUES (?1)", [tag])?;
        tx.execute(
            "INSERT OR IGNORE INTO note_tags (note_id, tag_id, position) SELECT ?1, id, ?3 FROM tags WHERE name = ?2",
            params![id, tag, i as i64],
        )?;
    }
    tx.execute("DELETE FROM tags WHERE id NOT IN (SELECT tag_id FROM note_tags)", [])?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn db() -> (tempfile::TempDir, Db) {
        let dir = tempfile::tempdir().unwrap();
        let db = Db::open(dir.path()).unwrap();
        (dir, db)
    }
    fn body(title: &str, text: &str) -> NoteBody {
        NoteBody { title: title.into(), content: "{}".into(), text: text.into(), links: vec![] }
    }
    fn add(db: &mut Db, id: &str, folder: Option<&str>, title: &str, text: &str) {
        db.create_note(&NewNote { id: id.into(), folder_id: folder.map(Into::into), body: body(title, text), ..Default::default() }).unwrap();
    }
    fn note(db: &Db, id: &str) -> NoteMeta {
        db.load().unwrap().notes.into_iter().find(|n| n.id == id).unwrap()
    }
    fn folder(db: &Db, id: &str) -> Folder {
        db.load().unwrap().folders.into_iter().find(|n| n.id == id).unwrap()
    }
    fn found(db: &Db, q: &str) -> Vec<String> {
        db.search(q).unwrap().into_iter().map(|h| h.id).collect()
    }

    #[test]
    fn data_survives_reopening() {
        let (dir, mut db) = db();
        add(&mut db, "a", None, "כותרת", "גוף");
        db.save_note("a", &NoteBody { title: "חדש".into(), content: "{\"x\":1}".into(), ..Default::default() }).unwrap();
        drop(db);
        let db = Db::open(dir.path()).unwrap();
        assert_eq!(note(&db, "a").title, "חדש");
        assert_eq!(db.note_content("a").unwrap().unwrap(), "{\"x\":1}");
        assert!(!dir.path().join("backups").exists(), "no backup without a schema change");
    }

    #[test]
    fn migration_backs_up_first_and_rolls_back_on_failure() {
        let (dir, mut db) = db();
        add(&mut db, "a", None, "t", "");
        assert!(db.migrate(&[MIGRATIONS[0], MIGRATIONS[1], "CREATE TABLE extra (x); SELECT broken;"]).is_err());
        assert!(db.conn.prepare("SELECT * FROM extra").is_err());
        db.migrate(&[MIGRATIONS[0], MIGRATIONS[1], "CREATE TABLE extra (x);"]).unwrap();
        let backup = std::fs::read_dir(dir.path().join("backups")).unwrap().next().unwrap().unwrap().path();
        let n: i64 = Connection::open(backup).unwrap().query_row("SELECT count(*) FROM notes", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 1);
        assert!(Db::open(dir.path()).is_err(), "a newer database must be refused");
    }

    #[test]
    fn saving_a_missing_note_fails() {
        assert!(db().1.save_note("nope", &body("t", "")).is_err());
    }

    #[test]
    fn folder_cannot_move_into_itself() {
        let (_d, mut db) = db();
        db.create_folder("a", None, "a").unwrap();
        db.create_folder("b", Some("a"), "b").unwrap();
        db.create_folder("c", Some("b"), "c").unwrap();
        assert!(db.move_folder("a", Some("a")).is_err());
        assert!(db.move_folder("a", Some("c")).is_err());
        db.move_folder("c", Some("a")).unwrap();
        db.move_folder("b", Some("c")).unwrap();
        assert_eq!(folder(&db, "b").parent_id.as_deref(), Some("c"));
    }

    #[test]
    fn trash_and_restore_folder_with_contents() {
        let (_d, mut db) = db();
        db.create_folder("a", None, "a").unwrap();
        db.create_folder("b", Some("a"), "b").unwrap();
        add(&mut db, "early", Some("b"), "early", "");
        add(&mut db, "n", Some("b"), "n", "");
        db.trash_note("early").unwrap();
        db.trash_folder("a").unwrap();
        assert_eq!(note(&db, "n").trash_root.as_deref(), Some("a"));
        assert_eq!(note(&db, "early").trash_root.as_deref(), Some("early"));
        // Its folder is still in the trash, so it returns to the top level.
        db.restore("early").unwrap();
        assert_eq!((note(&db, "early").folder_id, note(&db, "early").deleted_at), (None, None));
        db.restore("a").unwrap();
        assert_eq!(note(&db, "n").folder_id.as_deref(), Some("b"));
        assert!(note(&db, "n").deleted_at.is_none() && folder(&db, "b").deleted_at.is_none());
    }

    #[test]
    fn purge_removes_only_that_entry_and_its_images() {
        let (dir, mut db) = db();
        let img = db.save_image(b"x", "PNG", None).unwrap();
        let keep = db.save_image(b"y", "png", None).unwrap();
        add(&mut db, "a", None, "aaaa", "");
        add(&mut db, "b", None, "bbbb", "");
        add(&mut db, "live", None, "live", "");
        db.save_note("a", &NoteBody { title: "aaaa".into(), content: format!("image://{img}"), ..Default::default() }).unwrap();
        db.save_note("live", &NoteBody { title: "live".into(), content: format!("image://{keep}"), ..Default::default() }).unwrap();
        db.trash_note("a").unwrap();
        db.trash_note("b").unwrap();
        db.purge(Some("a")).unwrap();
        assert_eq!(db.load().unwrap().notes.len(), 2);
        assert!(!dir.path().join("images").join(img).exists());
        assert!(db.image_path(&keep).unwrap().exists());
        db.purge(None).unwrap();
        assert_eq!(db.load().unwrap().notes.len(), 1);
    }

    #[test]
    fn hebrew_search() {
        let (_d, mut db) = db();
        add(&mut db, "a", None, "קניות", "חזרנו אל הבית בערב");
        add(&mut db, "b", None, "שיר", "שָׁלוֹם עֲלֵיכֶם");
        add(&mut db, "c", None, "Roadmap", "Ship the BETA \"now\"");
        assert_eq!(found(&db, "בית"), ["a"]);
        assert_eq!(found(&db, "בי"), ["a"]);
        assert_eq!(found(&db, "שלום"), ["b"]);
        assert_eq!(found(&db, "beta"), ["c"]);
        assert_eq!(found(&db, "\"now\""), ["c"]);
        assert_eq!(found(&db, "ערב קניות"), ["a"]);
        assert!(found(&db, "ערב beta").is_empty());
        assert!(found(&db, "  ").is_empty());
        assert_eq!(db.search("שלום").unwrap()[0].hit, "שָׁלוֹם");
        db.trash_note("a").unwrap();
        assert!(found(&db, "בית").is_empty());
    }

    #[test]
    fn title_matches_come_first() {
        let (_d, mut db) = db();
        add(&mut db, "t", None, "פגישה", "");
        add(&mut db, "x", None, "אחר", "פגישה");
        assert_eq!(found(&db, "פגישה"), ["t", "x"]);
    }

    #[test]
    fn tags_and_links() {
        let (_d, mut db) = db();
        add(&mut db, "a", None, "a", "");
        add(&mut db, "b", None, "b", "");
        db.set_tags("a", &["דחוף".into(), " x ".into(), "דחוף".into(), "".into()]).unwrap();
        assert_eq!(note(&db, "a").tags, ["דחוף", "x"]);
        db.save_note("a", &NoteBody { title: "a".into(), links: vec!["b".into(), "b".into(), "a".into()], ..Default::default() }).unwrap();
        assert_eq!(db.backlinks("b").unwrap(), ["a"]);
        assert!(db.backlinks("a").unwrap().is_empty());
        db.save_note("a", &body("a", "")).unwrap();
        assert!(db.backlinks("b").unwrap().is_empty());
    }

    #[test]
    fn images_reject_other_files() {
        let (_d, mut db) = db();
        assert!(db.save_image(b"x", "../sh", None).is_err());
        assert!(db.image_path("../notes.db").is_err());
    }

    /// Every byte the app keeps on disk, for checking that nothing secret is readable.
    fn on_disk(dir: &Path) -> Vec<u8> {
        let mut all = vec![];
        for f in std::fs::read_dir(dir).unwrap().map(|f| f.unwrap().path()) {
            all.extend(if f.is_dir() { on_disk(&f) } else { std::fs::read(f).unwrap() });
        }
        all
    }
    fn has(all: &[u8], s: &str) -> bool {
        all.windows(s.len()).any(|w| w == s.as_bytes())
    }
    fn open_vault(db: &mut Db) -> Key {
        let key = vault::random_key();
        assert_eq!(db.new_recovery("x").unwrap_err(), LOCKED);
        db.set_vault(b"enclave", b"recovery").unwrap();
        db.unlock(key.clone()).unwrap();
        db.new_recovery("NEW CODE").unwrap();
        assert_eq!(vault::unwrap_with_code(&db.vault().unwrap().1, "new-code").unwrap(), key);
        key
    }

    #[test]
    fn securing_a_folder_leaves_nothing_readable() {
        let (dir, mut db) = db();
        db.create_folder("f", None, "אישי").unwrap();
        db.create_folder("sub", Some("f"), "SUBNAME").unwrap();
        let img = db.save_image(b"IMAGEBYTES", "png", None).unwrap();
        add(&mut db, "a", Some("sub"), "TITLESECRET", "BODYSECRET");
        db.save_note("a", &NoteBody { title: "TITLESECRET".into(), content: format!("CONTENTSECRET \"image://{img}\""), text: "BODYSECRET".into(), links: vec!["LINKSECRET".into()] }).unwrap();
        db.set_tags("a", &["TAGSECRET".into()]).unwrap();
        // A backup from before, holding the readable note.
        std::fs::create_dir_all(dir.path().join("backups")).unwrap();
        db.conn.execute("VACUUM INTO ?1", [dir.path().join("backups/old.db").to_string_lossy()]).unwrap();
        let secrets = ["TITLESECRET", "BODYSECRET", "CONTENTSECRET", "TAGSECRET", "LINKSECRET", "SUBNAME", "IMAGEBYTES", "titlesecret"];
        let all = on_disk(dir.path());
        for s in secrets {
            assert!(has(&all, s), "{s} should be readable before");
        }
        assert_eq!(db.secure_folder("f", true).unwrap_err(), LOCKED);
        let key = open_vault(&mut db);
        db.secure_folder("f", true).unwrap();
        let before = note(&db, "a");
        assert_eq!((before.title.as_str(), before.tags.as_slice(), before.secure), ("TITLESECRET", &["TAGSECRET".to_string()][..], true));
        assert_eq!(db.image_bytes(&img).unwrap(), b"IMAGEBYTES");
        db.save_note("a", &NoteBody { title: "TITLESECRET".into(), content: format!("CONTENTSECRET image://{img}"), text: "BODYSECRET edited".into(), links: vec!["LINKSECRET".into()] }).unwrap();
        let second = db.save_image(b"IMAGEBYTES2", "png", Some("a")).unwrap();
        db.create_note(&NewNote { id: "b".into(), folder_id: Some("f".into()), body: body("TITLESECRET2", "BODYSECRET2"), tags: vec!["TAGSECRET2".into()], ..Default::default() }).unwrap();
        db.lock();
        let all = on_disk(dir.path());
        for s in secrets {
            assert!(!has(&all, s), "{s} is still readable");
        }
        // Locked: hidden from lists and search, and refused elsewhere.
        let lib = db.load().unwrap();
        assert_eq!((lib.vault, lib.notes.len(), lib.folders.len()), (VaultState::Locked, 0, 1));
        assert!(found(&db, "bodysecret").is_empty());
        assert_eq!(db.note_content("a").unwrap_err(), LOCKED);
        assert_eq!(db.image_bytes(&second).unwrap_err(), LOCKED);
        assert!(db.save_note("a", &body("x", "")).is_err());
        for r in [db.rename_folder("f", "x"), db.trash_folder("f"), db.create_folder("n", Some("f"), "n"), db.move_note("a", None), db.move_folder("sub", None), db.secure_folder("f", false), db.set_tags("a", &[])] {
            assert_eq!(r.unwrap_err(), LOCKED);
        }
        // A new key must never replace the one in use.
        assert!(db.set_vault(b"x", b"y").is_err());
        drop(db);
        let mut db = Db::open(dir.path()).unwrap();
        db.unlock(key).unwrap();
        assert_eq!(found(&db, "bodysecret"), ["b", "a"]);
        assert_eq!(db.backlinks("LINKSECRET").unwrap(), ["a"]);
        // Removing the protection brings everything back.
        db.secure_folder("f", false).unwrap();
        db.lock();
        assert_eq!(db.load().unwrap().vault, VaultState::None);
        assert_eq!((note(&db, "a").title, note(&db, "a").tags), ("TITLESECRET".into(), vec!["TAGSECRET".to_string()]));
        assert_eq!(folder(&db, "sub").name, "SUBNAME");
        assert_eq!(db.image_bytes(&img).unwrap(), b"IMAGEBYTES");
        assert_eq!(found(&db, "edited"), ["a"]);
    }

    #[test]
    fn moving_and_deleting_around_a_secure_folder() {
        let (_d, mut db) = db();
        db.create_folder("f", None, "f").unwrap();
        db.create_folder("g", None, "g").unwrap();
        open_vault(&mut db);
        db.secure_folder("f", true).unwrap();
        let img = db.save_image(b"x", "png", None).unwrap();
        for id in ["a", "b"] {
            db.create_note(&NewNote { id: id.into(), body: NoteBody { title: id.into(), content: format!("image://{img}"), ..Default::default() }, ..Default::default() }).unwrap();
        }
        let raw = |db: &Db| std::fs::read(db.image_path(&img).unwrap()).unwrap().starts_with(SEALED_IMAGE);
        db.move_note("a", Some("f")).unwrap();
        assert!(note(&db, "a").secure && !raw(&db), "the other note still shows the image");
        db.move_note("b", Some("f")).unwrap();
        assert!(raw(&db));
        db.move_note("a", Some("g")).unwrap();
        assert!(!note(&db, "a").secure && !raw(&db));
        db.move_folder("g", Some("f")).unwrap();
        assert!(note(&db, "a").secure && raw(&db));
        // Deleting the folder for good must not open a note that was in the trash before it.
        db.trash_note("b").unwrap();
        db.trash_folder("f").unwrap();
        db.lock();
        assert_eq!(db.load().unwrap().locked_in_trash, 1);
        assert_eq!(db.purge(None).unwrap_err(), LOCKED);
        let _ = db.unlock(vault::random_key());
        assert!(db.load().is_err(), "a wrong key opens nothing");
    }

    #[test]
    fn purging_a_secure_folder_keeps_older_trash_sealed() {
        let (_d, mut db) = db();
        db.create_folder("f", None, "f").unwrap();
        open_vault(&mut db);
        db.secure_folder("f", true).unwrap();
        add(&mut db, "b", Some("f"), "b", "");
        db.trash_note("b").unwrap();
        db.trash_folder("f").unwrap();
        db.purge(Some("f")).unwrap();
        assert!(note(&db, "b").secure);
        db.restore("b").unwrap();
        assert!(!note(&db, "b").secure && note(&db, "b").folder_id.is_none());
    }
}
