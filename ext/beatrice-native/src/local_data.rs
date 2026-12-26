//! What this client keeps on the computer: how much it is, and making it less.
//!
//! It works on the file of the store through a connection of its own, so that the interface goes on meanwhile.
//! Upstream: `localDb/maintenance` (`dbSlimming`), which restarts the app for it.

use std::path::{Path, PathBuf};
use std::time::Duration;

use rusqlite::{Connection, params_from_iter};
use serde_json::{Value, json};

fn open(path: &Path) -> Result<Connection, String> {
    let db = Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE)
        .map_err(|error| error.to_string())?;
    db.busy_timeout(Duration::from_secs(20))
        .map_err(|error| error.to_string())?;
    Ok(db)
}

fn bytes_of(db: &Connection) -> Result<i64, String> {
    db.query_row(
        "SELECT (SELECT page_count FROM pragma_page_count) * (SELECT page_size FROM pragma_page_size)",
        [],
        |row| row.get(0),
    )
    .map_err(|error| error.to_string())
}

pub fn database_bytes(path: &Path) -> Result<i64, String> {
    bytes_of(&open(path)?)
}

fn backup_path(path: &Path) -> PathBuf {
    path.with_extension("backup.sqlite")
}

/// A copy beside the database, in place of the one from the time before; answers where it is.
pub fn backup(path: &Path) -> Result<String, String> {
    let (copy, done) = (path.with_extension("backup.new"), backup_path(path));
    let _ = std::fs::remove_file(&copy);
    open(path)?
        .execute("VACUUM INTO ?1", [copy.to_string_lossy()])
        .map_err(|error| error.to_string())?;
    std::fs::rename(&copy, &done).map_err(|error| error.to_string())?;
    Ok(done.to_string_lossy().into_owned())
}

/// Takes the messages of these conversations out of the store and gives the room back.
pub fn clean(path: &Path, owner: &str, sessions: &[String]) -> Result<Value, String> {
    let mut db = open(path)?;
    let transaction = db.transaction().map_err(|error| error.to_string())?;
    let mut deleted = 0;
    // SQLite takes a limited number of values at once.
    for some in sessions.chunks(500) {
        let places = vec!["?"; some.len()].join(",");
        let sql = format!("DELETE FROM messages WHERE owner = ? AND session_id IN ({places})");
        let values = std::iter::once(owner).chain(some.iter().map(String::as_str));
        deleted += transaction
            .execute(&sql, params_from_iter(values))
            .map_err(|error| error.to_string())?;
    }
    transaction.commit().map_err(|error| error.to_string())?;

    // What was deleted is gone already; without the room it only gets smaller later.
    let compacted = db
        .execute_batch("VACUUM; PRAGMA wal_checkpoint(TRUNCATE);")
        .is_ok();
    Ok(json!({ "messages": deleted, "bytes": bytes_of(&db)?, "compacted": compacted }))
}

pub fn folder_bytes(folder: &Path) -> u64 {
    let Ok(entries) = std::fs::read_dir(folder) else {
        return 0;
    };
    entries
        .flatten()
        .map(|entry| match entry.file_type() {
            Ok(kind) if kind.is_dir() => folder_bytes(&entry.path()),
            Ok(kind) if kind.is_file() => entry.metadata().map_or(0, |info| info.len()),
            _ => 0,
        })
        .sum()
}

/// Returns canonicalized Beatrice-owned data roots within which browser profiles may reside.
fn allowed_profile_roots() -> Vec<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Some(dir) = nsh_core::data_dir() {
        candidates.push(dir);
    }
    #[cfg(windows)]
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        candidates.push(PathBuf::from(local).join("Beatrice"));
    }
    #[cfg(target_os = "macos")]
    if let Some(home) = std::env::var_os("HOME") {
        candidates.push(
            PathBuf::from(home)
                .join("Library")
                .join("Application Support")
                .join("Beatrice"),
        );
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    if let Some(home) = std::env::var_os("HOME") {
        candidates.push(PathBuf::from(home).join(".local").join("share").join("beatrice"));
    }
    candidates
        .into_iter()
        .filter_map(|p| std::fs::canonicalize(&p).ok())
        .collect()
}

fn is_strict_descendant(candidate: &Path, roots: &[PathBuf]) -> bool {
    roots
        .iter()
        .any(|root| candidate != root && candidate.starts_with(root))
}

fn remove_profile_within(folder: &Path, allowed_roots: &[PathBuf]) -> Result<(), String> {
    if !folder.exists() {
        return Ok(());
    }
    let canonical = std::fs::canonicalize(folder).map_err(|error| error.to_string())?;
    if !is_strict_descendant(&canonical, allowed_roots) {
        return Err(format!(
            "refusing to remove profile outside Beatrice data directory: {}",
            folder.display()
        ));
    }
    if !canonical.join("Local State").is_file() {
        return Err(format!("{} is not a browser profile", folder.display()));
    }
    std::fs::remove_dir_all(&canonical).map_err(|error| error.to_string())
}

/// Only what is Beatrice's own browser profile under Beatrice's data directory: arbitrary Chrome/Edge profiles are refused.
pub fn remove_profile(folder: &Path) -> Result<(), String> {
    remove_profile_within(folder, &allowed_profile_roots())
}

/// Removes temporary staged browser upload files (`<profile>/Beatrice Uploads`) strictly inside Beatrice's data directory.
pub fn clean_staged_uploads(profile_folder: &Path) -> Result<(), String> {
    let uploads = profile_folder.join("Beatrice Uploads");
    if !uploads.exists() {
        return Ok(());
    }
    let canonical = std::fs::canonicalize(&uploads).map_err(|error| error.to_string())?;
    if !is_strict_descendant(&canonical, &allowed_profile_roots()) {
        return Err(format!(
            "refusing to clean uploads outside Beatrice data directory: {}",
            uploads.display()
        ));
    }
    std::fs::remove_dir_all(&canonical).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn messages_go_and_the_copy_keeps_them() {
        let root = std::env::temp_dir().join(format!("beatrice-data-root-{}", std::process::id()));
        let dir = root.join("AgentBrowser");
        let outside = std::env::temp_dir().join(format!("other-chrome-profile-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&outside);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::create_dir_all(&outside).unwrap();
        let path = dir.join("beatrice.sqlite");
        let db = Connection::open(&path).unwrap();
        db.execute_batch(
            "PRAGMA journal_mode = WAL; CREATE TABLE messages (owner TEXT, id TEXT, session_id TEXT, content TEXT);",
        )
        .unwrap();
        for (owner, session) in [("me", "old"), ("me", "new"), ("other", "old")] {
            for id in 0..50 {
                db.execute(
                    "INSERT INTO messages VALUES (?1, ?2, ?3, ?4)",
                    (owner, format!("{session}-{id}"), session, "x".repeat(4_000)),
                )
                .unwrap();
            }
        }
        let count = |db: &Connection| -> i64 {
            db.query_row("SELECT count(*) FROM messages", [], |row| row.get(0))
                .unwrap()
        };
        let before = database_bytes(&path).unwrap();
        assert_eq!(backup(&path).unwrap(), backup_path(&path).to_string_lossy());
        let answer = clean(&path, "me", &["old".into(), "gone".into()]).unwrap();
        assert_eq!(answer["messages"], 50);
        assert_eq!(answer["compacted"], true);
        assert!(answer["bytes"].as_i64().unwrap() < before);
        // The connection that was open all along sees it too.
        assert_eq!(count(&db), 100);
        assert_eq!(count(&Connection::open(backup_path(&path)).unwrap()), 150);

        let allowed = vec![std::fs::canonicalize(&root).unwrap()];
        // Rejects directory inside root without `Local State` marker.
        assert!(remove_profile_within(&dir, &allowed).is_err());
        // Rejects arbitrary external Chromium profile EVEN WHEN it contains `Local State` (H5).
        std::fs::write(outside.join("Local State"), "{}").unwrap();
        assert!(remove_profile_within(&outside, &allowed).is_err());
        assert!(outside.exists());

        std::fs::write(dir.join("Local State"), "{}").unwrap();
        assert!(folder_bytes(&dir) > 100_000);
        drop(db);
        remove_profile_within(&dir, &allowed).unwrap();
        assert!(!dir.exists());
        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&outside);
    }
}
