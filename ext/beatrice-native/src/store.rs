use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};

fn default_meta_json() -> String {
    "{}".to_owned()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct StoredSession {
    #[serde(default)]
    pub owner: String,
    pub id: String,
    pub workspace_id: String,
    pub title: String,
    pub engine: String,
    pub model: String,
    pub permission_mode: String,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct StoredSessionWithMeta {
    #[serde(default)]
    pub owner: String,
    pub id: String,
    pub workspace_id: String,
    pub title: String,
    pub engine: String,
    pub model: String,
    pub permission_mode: String,
    pub updated_at: i64,
    #[serde(default = "default_meta_json")]
    pub meta_json: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct StoredMessage {
    #[serde(default)]
    pub owner: String,
    pub id: String,
    pub session_id: String,
    pub role: String,
    pub content: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct StoredMessageWithMeta {
    #[serde(default)]
    pub owner: String,
    pub id: String,
    pub session_id: String,
    pub role: String,
    pub content: String,
    pub created_at: i64,
    #[serde(default = "default_meta_json")]
    pub meta_json: String,
    #[serde(default)]
    pub seq: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct StoredWorkspace {
    #[serde(default)]
    pub owner: String,
    pub id: String,
    pub name: String,
    pub kind: String,
    pub root_uri: String,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SessionBatchPayload {
    pub session: StoredSessionWithMeta,
    #[serde(default)]
    pub messages: Vec<StoredMessageWithMeta>,
    #[serde(default)]
    pub replace_messages: bool,
    /// Messages that are gone, when `messages` has only those that changed.
    #[serde(default)]
    pub remove_ids: Vec<String>,
}

/// What a list of conversations says of one without its messages being read.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct MessageOutline {
    pub session_id: String,
    pub count: i64,
    pub users: i64,
    pub first_at: Option<i64>,
    /// How the last one that says something begins.
    pub snippet: String,
    /// The error the last one ended with, as JSON.
    pub last_error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct OwnerOutline {
    pub sessions: Vec<StoredSessionWithMeta>,
    pub outline: Vec<MessageOutline>,
}

/// Where `sessions_containing` looks.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Place {
    /// What was written, whatever the case.
    Text,
    /// What is kept beside it, letter by letter.
    Meta,
}

const SNIPPET_CHARS: usize = 600;

fn begins(content: &str) -> String {
    content.trim_start().chars().take(SNIPPET_CHARS).collect()
}

/// What the user typed, where the message itself has more than that.
fn prompt_of(meta_json: &str) -> Option<String> {
    if !meta_json.contains("\"userPromptText\"") {
        return None;
    }
    let meta: serde_json::Value = serde_json::from_str(meta_json).ok()?;
    meta.get("userPromptText")?.as_str().map(str::to_owned)
}

fn error_of(meta_json: &str) -> Option<String> {
    if !meta_json.contains("\"errorRecord\"") {
        return None;
    }
    let meta: serde_json::Value = serde_json::from_str(meta_json).ok()?;
    meta.get("errorRecord")
        .filter(|error| !error.is_null())
        .map(ToString::to_string)
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct OwnerSnapshot {
    pub workspaces: Vec<StoredWorkspace>,
    pub sessions: Vec<StoredSessionWithMeta>,
    pub messages_by_session: HashMap<String, Vec<StoredMessageWithMeta>>,
}

#[cfg(not(target_arch = "wasm32"))]
mod backend {
    use super::*;
    use rusqlite::{Connection, OpenFlags, OptionalExtension, TransactionBehavior, params};
    use std::collections::HashSet;
    use std::path::{Path, PathBuf};
    use std::time::Duration;

    #[derive(Clone)]
    pub struct NativeStore {
        conn: Arc<Mutex<Connection>>,
        /// `None` in memory, where there is only the one connection.
        path: Option<PathBuf>,
    }

    impl NativeStore {
        /// Goes through many messages without keeping the interface from reading and writing meanwhile.
        fn aside<T>(&self, read: impl FnOnce(&Connection) -> Result<T, String>) -> Result<T, String> {
            let Some(path) = &self.path else {
                return read(&*self.conn.lock().map_err(|e| format!("lock error: {e}"))?);
            };
            let flags = OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX;
            let conn = Connection::open_with_flags(path, flags)
                .map_err(|e| format!("sqlite open error: {e}"))?;
            conn.busy_timeout(Duration::from_millis(5000))
                .map_err(|e| format!("sqlite busy_timeout error: {e}"))?;
            read(&conn)
        }

        pub fn open(path: Option<&Path>) -> Result<Self, String> {
            let conn = match path {
                Some(p) => {
                    if let Some(parent) = p.parent() {
                        if !parent.as_os_str().is_empty() {
                            std::fs::create_dir_all(parent)
                                .map_err(|e| format!("failed to create db dir: {e}"))?;
                        }
                    }
                    Connection::open(p).map_err(|e| format!("sqlite open error: {e}"))?
                }
                None => Connection::open_in_memory()
                    .map_err(|e| format!("sqlite memory open error: {e}"))?,
            };
            conn.busy_timeout(Duration::from_millis(5000))
                .map_err(|e| format!("sqlite busy_timeout error: {e}"))?;
            conn.execute_batch(
                r#"
                PRAGMA journal_mode = WAL;
                PRAGMA synchronous = NORMAL;
                PRAGMA temp_store = MEMORY;
                PRAGMA cache_size = -16000;
                PRAGMA mmap_size = 67108864;
                PRAGMA foreign_keys = ON;
                "#,
            )
            .map_err(|e| format!("sqlite pragma setup failed: {e}"))?;
            let store = Self {
                conn: Arc::new(Mutex::new(conn)),
                path: path.map(Path::to_path_buf),
            };
            store.migrate()?;
            store.index_outline()?;
            Ok(store)
        }

        /// Counting messages must not read them. The index only adds to the database: an earlier version of the app does without it.
        fn index_outline(&self) -> Result<(), String> {
            let conn = self.conn.lock().map_err(|e| format!("lock error: {e}"))?;
            conn.execute_batch(
                "CREATE INDEX IF NOT EXISTS idx_messages_outline ON messages (owner, session_id, seq, created_at, role);",
            )
            .map_err(|e| format!("sqlite outline index error: {e}"))
        }

        fn migrate(&self) -> Result<(), String> {
            let mut conn = self.conn.lock().map_err(|e| format!("lock error: {e}"))?;

            // Fast read-only check on warm start: skip ALL DDL and write transactions
            // when schema v2 + extended metadata columns are already installed.
            let already_ready = (|| -> rusqlite::Result<bool> {
                let ver: Option<String> = conn
                    .query_row(
                        "SELECT value FROM schema_meta WHERE key = 'version'",
                        [],
                        |row| row.get(0),
                    )
                    .optional()?;
                if ver.as_deref() != Some("2") {
                    return Ok(false);
                }
                let ext: Option<String> = conn
                    .query_row(
                        "SELECT value FROM schema_meta WHERE key = 'ext_meta_cols'",
                        [],
                        |row| row.get(0),
                    )
                    .optional()?;
                Ok(ext.as_deref() == Some("1"))
            })()
            .unwrap_or(false);

            if already_ready {
                return Ok(());
            }

            conn.execute_batch(
                r#"
                CREATE TABLE IF NOT EXISTS schema_meta (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS preferences (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL
                );
                "#,
            )
            .map_err(|e| format!("sqlite base migration failed: {e}"))?;

            let tx = conn
                .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
                .map_err(|e| format!("sqlite migration tx error: {e}"))?;

            let has_sessions_table: bool = tx
                .query_row(
                    "SELECT COUNT(*) > 0 FROM sqlite_master WHERE type = 'table' AND name = 'sessions'",
                    [],
                    |row| row.get(0),
                )
                .map_err(|e| format!("sqlite schema inspect error: {e}"))?;

            let has_owner_col: bool = if has_sessions_table {
                tx.query_row(
                    "SELECT COUNT(*) > 0 FROM pragma_table_info('sessions') WHERE name = 'owner'",
                    [],
                    |row| row.get(0),
                )
                .map_err(|e| format!("sqlite column inspect error: {e}"))?
            } else {
                false
            };

            if !has_sessions_table {
                tx.execute_batch(
                    r#"
                    CREATE TABLE IF NOT EXISTS workspaces (
                        owner TEXT NOT NULL DEFAULT '',
                        id TEXT NOT NULL,
                        name TEXT NOT NULL,
                        kind TEXT NOT NULL,
                        root_uri TEXT NOT NULL,
                        updated_at INTEGER NOT NULL,
                        PRIMARY KEY (owner, id)
                    );
                    CREATE TABLE IF NOT EXISTS sessions (
                        owner TEXT NOT NULL DEFAULT '',
                        id TEXT NOT NULL,
                        workspace_id TEXT NOT NULL,
                        title TEXT NOT NULL,
                        engine TEXT NOT NULL,
                        model TEXT NOT NULL,
                        permission_mode TEXT NOT NULL,
                        updated_at INTEGER NOT NULL,
                        meta_json TEXT NOT NULL DEFAULT '{}',
                        PRIMARY KEY (owner, id)
                    );
                    CREATE TABLE IF NOT EXISTS messages (
                        owner TEXT NOT NULL DEFAULT '',
                        id TEXT NOT NULL,
                        session_id TEXT NOT NULL,
                        role TEXT NOT NULL,
                        content TEXT NOT NULL,
                        created_at INTEGER NOT NULL,
                        meta_json TEXT NOT NULL DEFAULT '{}',
                        seq INTEGER NOT NULL DEFAULT 0,
                        PRIMARY KEY (owner, id)
                    );
                    CREATE INDEX IF NOT EXISTS idx_messages_owner_session_created
                        ON messages (owner, session_id, created_at);
                    CREATE INDEX IF NOT EXISTS idx_sessions_owner_updated
                        ON sessions (owner, updated_at DESC);
                    CREATE INDEX IF NOT EXISTS idx_workspaces_owner_updated
                        ON workspaces (owner, updated_at DESC);
                    INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('version', '2');
                    INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('ext_meta_cols', '1');
                    "#,
                )
                .map_err(|e| format!("sqlite v2 init failed: {e}"))?;
            } else if !has_owner_col {
                // Upgrade v1 schema in place while preserving existing rows under owner = ''.
                tx.execute_batch(
                    r#"
                    DROP INDEX IF EXISTS idx_messages_session_created;
                    ALTER TABLE workspaces RENAME TO workspaces_v1;
                    ALTER TABLE sessions RENAME TO sessions_v1;
                    ALTER TABLE messages RENAME TO messages_v1;

                    CREATE TABLE workspaces (
                        owner TEXT NOT NULL DEFAULT '',
                        id TEXT NOT NULL,
                        name TEXT NOT NULL,
                        kind TEXT NOT NULL,
                        root_uri TEXT NOT NULL,
                        updated_at INTEGER NOT NULL,
                        PRIMARY KEY (owner, id)
                    );
                    CREATE TABLE sessions (
                        owner TEXT NOT NULL DEFAULT '',
                        id TEXT NOT NULL,
                        workspace_id TEXT NOT NULL,
                        title TEXT NOT NULL,
                        engine TEXT NOT NULL,
                        model TEXT NOT NULL,
                        permission_mode TEXT NOT NULL,
                        updated_at INTEGER NOT NULL,
                        meta_json TEXT NOT NULL DEFAULT '{}',
                        PRIMARY KEY (owner, id)
                    );
                    CREATE TABLE messages (
                        owner TEXT NOT NULL DEFAULT '',
                        id TEXT NOT NULL,
                        session_id TEXT NOT NULL,
                        role TEXT NOT NULL,
                        content TEXT NOT NULL,
                        created_at INTEGER NOT NULL,
                        meta_json TEXT NOT NULL DEFAULT '{}',
                        seq INTEGER NOT NULL DEFAULT 0,
                        PRIMARY KEY (owner, id)
                    );
                    CREATE INDEX idx_messages_owner_session_created
                        ON messages (owner, session_id, created_at);
                    CREATE INDEX idx_sessions_owner_updated
                        ON sessions (owner, updated_at DESC);
                    CREATE INDEX idx_workspaces_owner_updated
                        ON workspaces (owner, updated_at DESC);

                    INSERT OR IGNORE INTO workspaces (owner, id, name, kind, root_uri, updated_at)
                        SELECT '', id, name, kind, root_uri, updated_at FROM workspaces_v1;
                    INSERT OR IGNORE INTO sessions (owner, id, workspace_id, title, engine, model, permission_mode, updated_at)
                        SELECT '', id, workspace_id, title, engine, model, permission_mode, updated_at FROM sessions_v1;
                    INSERT OR IGNORE INTO messages (owner, id, session_id, role, content, created_at)
                        SELECT '', id, session_id, role, content, created_at FROM messages_v1;

                    DROP TABLE workspaces_v1;
                    DROP TABLE sessions_v1;
                    DROP TABLE messages_v1;
                    INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('version', '2');
                    INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('ext_meta_cols', '1');
                    "#,
                )
                .map_err(|e| format!("sqlite v1->v2 upgrade failed: {e}"))?;
            } else {
                let has_sess_meta: bool = tx
                    .query_row(
                        "SELECT COUNT(*) > 0 FROM pragma_table_info('sessions') WHERE name = 'meta_json'",
                        [],
                        |row| row.get(0),
                    )
                    .map_err(|e| format!("sqlite sessions meta_json inspect error: {e}"))?;
                if !has_sess_meta {
                    tx.execute(
                        "ALTER TABLE sessions ADD COLUMN meta_json TEXT NOT NULL DEFAULT '{}'",
                        [],
                    )
                    .map_err(|e| format!("sqlite sessions add meta_json failed: {e}"))?;
                }
                let has_msg_meta: bool = tx
                    .query_row(
                        "SELECT COUNT(*) > 0 FROM pragma_table_info('messages') WHERE name = 'meta_json'",
                        [],
                        |row| row.get(0),
                    )
                    .map_err(|e| format!("sqlite messages meta_json inspect error: {e}"))?;
                if !has_msg_meta {
                    tx.execute(
                        "ALTER TABLE messages ADD COLUMN meta_json TEXT NOT NULL DEFAULT '{}'",
                        [],
                    )
                    .map_err(|e| format!("sqlite messages add meta_json failed: {e}"))?;
                }
                let has_msg_seq: bool = tx
                    .query_row(
                        "SELECT COUNT(*) > 0 FROM pragma_table_info('messages') WHERE name = 'seq'",
                        [],
                        |row| row.get(0),
                    )
                    .map_err(|e| format!("sqlite messages seq inspect error: {e}"))?;
                if !has_msg_seq {
                    tx.execute(
                        "ALTER TABLE messages ADD COLUMN seq INTEGER NOT NULL DEFAULT 0",
                        [],
                    )
                    .map_err(|e| format!("sqlite messages add seq failed: {e}"))?;
                }
                tx.execute_batch(
                    r#"
                    CREATE INDEX IF NOT EXISTS idx_messages_owner_session_created
                        ON messages (owner, session_id, created_at);
                    CREATE INDEX IF NOT EXISTS idx_sessions_owner_updated
                        ON sessions (owner, updated_at DESC);
                    CREATE INDEX IF NOT EXISTS idx_workspaces_owner_updated
                        ON workspaces (owner, updated_at DESC);
                    INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('version', '2');
                    INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('ext_meta_cols', '1');
                    "#,
                )
                .map_err(|e| format!("sqlite v2 ensure failed: {e}"))?;
            }

            tx.commit()
                .map_err(|e| format!("sqlite migration commit failed: {e}"))?;
            Ok(())
        }

        pub fn schema_version(&self) -> Result<String, String> {
            let conn = self.conn.lock().map_err(|e| format!("lock error: {e}"))?;
            conn.query_row(
                "SELECT value FROM schema_meta WHERE key = 'version'",
                [],
                |row| row.get(0),
            )
            .map_err(|e| format!("schema_version query error: {e}"))
        }

        pub fn upsert_workspace(&self, w: &StoredWorkspace) -> Result<(), String> {
            let conn = self.conn.lock().map_err(|e| format!("lock error: {e}"))?;
            let mut stmt = conn
                .prepare_cached(
                    "INSERT INTO workspaces (owner, id, name, kind, root_uri, updated_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                     ON CONFLICT(owner, id) DO UPDATE SET
                       name = excluded.name,
                       kind = excluded.kind,
                       root_uri = excluded.root_uri,
                       updated_at = excluded.updated_at",
                )
                .map_err(|e| format!("prepare error: {e}"))?;
            stmt.execute(params![w.owner, w.id, w.name, w.kind, w.root_uri, w.updated_at])
                .map_err(|e| format!("upsert_workspace error: {e}"))?;
            Ok(())
        }

        pub fn upsert_workspaces_batch(&self, workspaces: &[StoredWorkspace]) -> Result<(), String> {
            if workspaces.is_empty() {
                return Ok(());
            }
            let mut conn = self.conn.lock().map_err(|e| format!("lock error: {e}"))?;
            let tx = conn
                .transaction_with_behavior(TransactionBehavior::Immediate)
                .map_err(|e| format!("upsert_workspaces_batch tx error: {e}"))?;
            {
                let mut stmt = tx
                    .prepare_cached(
                        "INSERT INTO workspaces (owner, id, name, kind, root_uri, updated_at)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                         ON CONFLICT(owner, id) DO UPDATE SET
                           name = excluded.name,
                           kind = excluded.kind,
                           root_uri = excluded.root_uri,
                           updated_at = excluded.updated_at",
                    )
                    .map_err(|e| format!("prepare error: {e}"))?;
                for w in workspaces {
                    stmt.execute(params![w.owner, w.id, w.name, w.kind, w.root_uri, w.updated_at])
                        .map_err(|e| format!("upsert_workspaces_batch error: {e}"))?;
                }
            }
            tx.commit()
                .map_err(|e| format!("upsert_workspaces_batch commit error: {e}"))?;
            Ok(())
        }

        pub fn list_workspaces(&self) -> Result<Vec<StoredWorkspace>, String> {
            self.list_workspaces_for_owner("")
        }

        pub fn list_workspaces_for_owner(&self, owner: &str) -> Result<Vec<StoredWorkspace>, String> {
            let conn = self.conn.lock().map_err(|e| format!("lock error: {e}"))?;
            let mut stmt = conn
                .prepare_cached("SELECT owner, id, name, kind, root_uri, updated_at FROM workspaces WHERE owner = ?1 ORDER BY updated_at DESC")
                .map_err(|e| format!("prepare error: {e}"))?;
            let rows = stmt
                .query_map(params![owner], |r| {
                    Ok(StoredWorkspace {
                        owner: r.get(0)?,
                        id: r.get(1)?,
                        name: r.get(2)?,
                        kind: r.get(3)?,
                        root_uri: r.get(4)?,
                        updated_at: r.get(5)?,
                    })
                })
                .map_err(|e| format!("query error: {e}"))?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|e| format!("row error: {e}"))
        }

        pub fn upsert_session(&self, s: &StoredSession) -> Result<(), String> {
            let conn = self.conn.lock().map_err(|e| format!("lock error: {e}"))?;
            let mut stmt = conn
                .prepare_cached(
                    "INSERT INTO sessions (owner, id, workspace_id, title, engine, model, permission_mode, updated_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
                     ON CONFLICT(owner, id) DO UPDATE SET
                       workspace_id = excluded.workspace_id,
                       title = excluded.title,
                       engine = excluded.engine,
                       model = excluded.model,
                       permission_mode = excluded.permission_mode,
                       updated_at = excluded.updated_at",
                )
                .map_err(|e| format!("prepare error: {e}"))?;
            stmt.execute(params![
                s.owner,
                s.id,
                s.workspace_id,
                s.title,
                s.engine,
                s.model,
                s.permission_mode,
                s.updated_at
            ])
            .map_err(|e| format!("upsert_session error: {e}"))?;
            Ok(())
        }

        pub fn save_session_batch(&self, payload: &SessionBatchPayload) -> Result<(), String> {
            let mut conn = self.conn.lock().map_err(|e| format!("lock error: {e}"))?;
            let tx = conn
                .transaction_with_behavior(TransactionBehavior::Immediate)
                .map_err(|e| format!("save_session_batch tx error: {e}"))?;
            let s = &payload.session;
            {
                let mut sess_stmt = tx
                    .prepare_cached(
                        "INSERT INTO sessions (owner, id, workspace_id, title, engine, model, permission_mode, updated_at, meta_json)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
                         ON CONFLICT(owner, id) DO UPDATE SET
                           workspace_id = excluded.workspace_id,
                           title = excluded.title,
                           engine = excluded.engine,
                           model = excluded.model,
                           permission_mode = excluded.permission_mode,
                           updated_at = excluded.updated_at,
                           meta_json = excluded.meta_json",
                    )
                    .map_err(|e| format!("prepare session error: {e}"))?;
                sess_stmt
                    .execute(params![
                        s.owner,
                        s.id,
                        s.workspace_id,
                        s.title,
                        s.engine,
                        s.model,
                        s.permission_mode,
                        s.updated_at,
                        s.meta_json
                    ])
                    .map_err(|e| format!("save_session_batch session error: {e}"))?;
            }

            if payload.replace_messages {
                if payload.messages.is_empty() {
                    tx.execute(
                        "DELETE FROM messages WHERE owner = ?1 AND session_id = ?2",
                        params![s.owner, s.id],
                    )
                    .map_err(|e| format!("save_session_batch clear messages error: {e}"))?;
                } else {
                    let keep_ids: HashSet<&str> =
                        payload.messages.iter().map(|m| m.id.as_str()).collect();
                    let stale_ids: Vec<String> = {
                        let mut existing_stmt = tx
                            .prepare_cached(
                                "SELECT id FROM messages WHERE owner = ?1 AND session_id = ?2",
                            )
                            .map_err(|e| format!("prepare existing ids error: {e}"))?;
                        let rows = existing_stmt
                            .query_map(params![s.owner, s.id], |r| r.get::<_, String>(0))
                            .map_err(|e| format!("query existing ids error: {e}"))?;
                        let mut stale = Vec::new();
                        for row in rows {
                            let id = row.map_err(|e| format!("existing id row error: {e}"))?;
                            if !keep_ids.contains(id.as_str()) {
                                stale.push(id);
                            }
                        }
                        stale
                    };
                    if !stale_ids.is_empty() {
                        let mut del_stmt = tx
                            .prepare_cached(
                                "DELETE FROM messages WHERE owner = ?1 AND session_id = ?2 AND id = ?3",
                            )
                            .map_err(|e| format!("prepare delete stale error: {e}"))?;
                        for id in &stale_ids {
                            del_stmt
                                .execute(params![s.owner, s.id, id])
                                .map_err(|e| format!("delete stale message error: {e}"))?;
                        }
                    }
                }
            }

            if !payload.remove_ids.is_empty() {
                let mut stmt = tx
                    .prepare_cached("DELETE FROM messages WHERE owner = ?1 AND session_id = ?2 AND id = ?3")
                    .map_err(|e| format!("prepare remove error: {e}"))?;
                for id in &payload.remove_ids {
                    stmt.execute(params![s.owner, s.id, id])
                        .map_err(|e| format!("remove message error: {e}"))?;
                }
            }

            if !payload.messages.is_empty() {
                let mut msg_stmt = tx
                    .prepare_cached(
                        "INSERT INTO messages (owner, id, session_id, role, content, created_at, meta_json, seq)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
                         ON CONFLICT(owner, id) DO UPDATE SET
                           session_id = excluded.session_id,
                           role = excluded.role,
                           content = excluded.content,
                           created_at = excluded.created_at,
                           meta_json = excluded.meta_json,
                           seq = excluded.seq",
                    )
                    .map_err(|e| format!("prepare message error: {e}"))?;
                for m in &payload.messages {
                    msg_stmt
                        .execute(params![
                            m.owner,
                            m.id,
                            m.session_id,
                            m.role,
                            m.content,
                            m.created_at,
                            m.meta_json,
                            m.seq
                        ])
                        .map_err(|e| format!("save_session_batch message error: {e}"))?;
                }
            }

            tx.commit()
                .map_err(|e| format!("save_session_batch commit error: {e}"))?;
            Ok(())
        }

        pub fn list_sessions(&self) -> Result<Vec<StoredSession>, String> {
            self.list_sessions_for_owner("")
        }

        pub fn list_sessions_for_owner(&self, owner: &str) -> Result<Vec<StoredSession>, String> {
            let conn = self.conn.lock().map_err(|e| format!("lock error: {e}"))?;
            let mut stmt = conn
                .prepare_cached("SELECT owner, id, workspace_id, title, engine, model, permission_mode, updated_at FROM sessions WHERE owner = ?1 ORDER BY updated_at DESC")
                .map_err(|e| format!("prepare error: {e}"))?;
            let rows = stmt
                .query_map(params![owner], |r| {
                    Ok(StoredSession {
                        owner: r.get(0)?,
                        id: r.get(1)?,
                        workspace_id: r.get(2)?,
                        title: r.get(3)?,
                        engine: r.get(4)?,
                        model: r.get(5)?,
                        permission_mode: r.get(6)?,
                        updated_at: r.get(7)?,
                    })
                })
                .map_err(|e| format!("query error: {e}"))?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|e| format!("row error: {e}"))
        }

        pub fn list_sessions_with_meta_for_owner(
            &self,
            owner: &str,
        ) -> Result<Vec<StoredSessionWithMeta>, String> {
            let conn = self.conn.lock().map_err(|e| format!("lock error: {e}"))?;
            let mut stmt = conn
                .prepare_cached("SELECT owner, id, workspace_id, title, engine, model, permission_mode, updated_at, meta_json FROM sessions WHERE owner = ?1 ORDER BY updated_at DESC")
                .map_err(|e| format!("prepare error: {e}"))?;
            let rows = stmt
                .query_map(params![owner], |r| {
                    Ok(StoredSessionWithMeta {
                        owner: r.get(0)?,
                        id: r.get(1)?,
                        workspace_id: r.get(2)?,
                        title: r.get(3)?,
                        engine: r.get(4)?,
                        model: r.get(5)?,
                        permission_mode: r.get(6)?,
                        updated_at: r.get(7)?,
                        meta_json: r.get(8)?,
                    })
                })
                .map_err(|e| format!("query error: {e}"))?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|e| format!("row error: {e}"))
        }

        pub fn delete_session(&self, id: &str) -> Result<(), String> {
            self.delete_session_for_owner("", id)
        }

        pub fn delete_session_for_owner(&self, owner: &str, id: &str) -> Result<(), String> {
            let mut conn = self.conn.lock().map_err(|e| format!("lock error: {e}"))?;
            let tx = conn
                .transaction_with_behavior(TransactionBehavior::Immediate)
                .map_err(|e| format!("delete_session tx error: {e}"))?;
            tx.execute(
                "DELETE FROM messages WHERE owner = ?1 AND session_id = ?2",
                params![owner, id],
            )
            .map_err(|e| format!("delete messages error: {e}"))?;
            tx.execute(
                "DELETE FROM sessions WHERE owner = ?1 AND id = ?2",
                params![owner, id],
            )
            .map_err(|e| format!("delete session error: {e}"))?;
            tx.commit()
                .map_err(|e| format!("delete_session commit error: {e}"))?;
            Ok(())
        }

        /// Removes only the workspace row for `owner` without deleting archived sessions/messages (SSH removal).
        pub fn delete_workspace_row_for_owner(
            &self,
            owner: &str,
            workspace_id: &str,
        ) -> Result<(), String> {
            let conn = self.conn.lock().map_err(|e| format!("lock error: {e}"))?;
            conn.execute(
                "DELETE FROM workspaces WHERE owner = ?1 AND id = ?2",
                params![owner, workspace_id],
            )
            .map_err(|e| format!("delete workspace row error: {e}"))?;
            Ok(())
        }

        pub fn delete_workspace_for_owner(
            &self,
            owner: &str,
            workspace_id: &str,
        ) -> Result<(), String> {
            let mut conn = self.conn.lock().map_err(|e| format!("lock error: {e}"))?;
            let tx = conn
                .transaction_with_behavior(TransactionBehavior::Immediate)
                .map_err(|e| format!("delete_workspace tx error: {e}"))?;
            tx.execute(
                "DELETE FROM messages WHERE owner = ?1 AND session_id IN (SELECT id FROM sessions WHERE owner = ?1 AND workspace_id = ?2)",
                params![owner, workspace_id],
            )
            .map_err(|e| format!("delete workspace messages error: {e}"))?;
            tx.execute(
                "DELETE FROM sessions WHERE owner = ?1 AND workspace_id = ?2",
                params![owner, workspace_id],
            )
            .map_err(|e| format!("delete workspace sessions error: {e}"))?;
            tx.execute(
                "DELETE FROM workspaces WHERE owner = ?1 AND id = ?2",
                params![owner, workspace_id],
            )
            .map_err(|e| format!("delete workspace error: {e}"))?;
            tx.commit()
                .map_err(|e| format!("delete_workspace commit error: {e}"))?;
            Ok(())
        }

        pub fn append_message(&self, m: &StoredMessage) -> Result<(), String> {
            let conn = self.conn.lock().map_err(|e| format!("lock error: {e}"))?;
            let mut stmt = conn
                .prepare_cached(
                    "INSERT INTO messages (owner, id, session_id, role, content, created_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                     ON CONFLICT(owner, id) DO UPDATE SET
                       session_id = excluded.session_id,
                       role = excluded.role,
                       content = excluded.content,
                       created_at = excluded.created_at",
                )
                .map_err(|e| format!("prepare error: {e}"))?;
            stmt.execute(params![m.owner, m.id, m.session_id, m.role, m.content, m.created_at])
                .map_err(|e| format!("append_message error: {e}"))?;
            Ok(())
        }

        pub fn list_messages(&self, session_id: &str) -> Result<Vec<StoredMessage>, String> {
            self.list_messages_for_owner("", session_id)
        }

        pub fn list_messages_for_owner(
            &self,
            owner: &str,
            session_id: &str,
        ) -> Result<Vec<StoredMessage>, String> {
            let conn = self.conn.lock().map_err(|e| format!("lock error: {e}"))?;
            let mut stmt = conn
                .prepare_cached("SELECT owner, id, session_id, role, content, created_at FROM messages WHERE owner = ?1 AND session_id = ?2 ORDER BY CASE WHEN seq > 0 THEN 0 ELSE 1 END ASC, seq ASC, created_at ASC")
                .map_err(|e| format!("prepare error: {e}"))?;
            let rows = stmt
                .query_map(params![owner, session_id], |r| {
                    Ok(StoredMessage {
                        owner: r.get(0)?,
                        id: r.get(1)?,
                        session_id: r.get(2)?,
                        role: r.get(3)?,
                        content: r.get(4)?,
                        created_at: r.get(5)?,
                    })
                })
                .map_err(|e| format!("query error: {e}"))?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|e| format!("row error: {e}"))
        }

        pub fn list_messages_with_meta_for_owner(
            &self,
            owner: &str,
            session_id: &str,
        ) -> Result<Vec<StoredMessageWithMeta>, String> {
            let conn = self.conn.lock().map_err(|e| format!("lock error: {e}"))?;
            let mut stmt = conn
                .prepare_cached("SELECT owner, id, session_id, role, content, created_at, meta_json, seq FROM messages WHERE owner = ?1 AND session_id = ?2 ORDER BY CASE WHEN seq > 0 THEN 0 ELSE 1 END ASC, seq ASC, created_at ASC")
                .map_err(|e| format!("prepare error: {e}"))?;
            let rows = stmt
                .query_map(params![owner, session_id], |r| {
                    Ok(StoredMessageWithMeta {
                        owner: r.get(0)?,
                        id: r.get(1)?,
                        session_id: r.get(2)?,
                        role: r.get(3)?,
                        content: r.get(4)?,
                        created_at: r.get(5)?,
                        meta_json: r.get(6)?,
                        seq: r.get(7)?,
                    })
                })
                .map_err(|e| format!("query error: {e}"))?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|e| format!("row error: {e}"))
        }

        /// The conversations and what is to be known of their messages, without reading more than the last ones.
        pub fn owner_outline(&self, owner: &str) -> Result<OwnerOutline, String> {
            let sessions = self.list_sessions_with_meta_for_owner(owner)?;
            let conn = self.conn.lock().map_err(|e| format!("lock error: {e}"))?;
            let fail = |e: rusqlite::Error| format!("outline error: {e}");
            let mut counts = conn
                .prepare_cached(
                    "SELECT session_id, COUNT(*), SUM(role = 'user'), MIN(created_at) FROM messages
                     WHERE owner = ?1 GROUP BY session_id",
                )
                .map_err(fail)?;
            let mut outline = counts
                .query_map(params![owner], |r| {
                    Ok(MessageOutline {
                        session_id: r.get(0)?,
                        count: r.get(1)?,
                        users: r.get(2)?,
                        first_at: r.get(3)?,
                        ..Default::default()
                    })
                })
                .map_err(fail)?
                .collect::<Result<Vec<_>, _>>()
                .map_err(fail)?;
            // The last one first, as `list_messages_with_meta_for_owner` orders them.
            let mut last = conn
                .prepare_cached(
                    "SELECT rowid FROM messages WHERE owner = ?1 AND session_id = ?2
                     ORDER BY seq > 0 ASC, seq DESC, created_at DESC LIMIT 6",
                )
                .map_err(fail)?;
            let mut row = conn
                .prepare_cached("SELECT content, meta_json FROM messages WHERE rowid = ?1")
                .map_err(fail)?;
            for one in &mut outline {
                let ids = last
                    .query_map(params![owner, one.session_id], |r| r.get::<_, i64>(0))
                    .map_err(fail)?
                    .collect::<Result<Vec<_>, _>>()
                    .map_err(fail)?;
                for (at, id) in ids.into_iter().enumerate() {
                    let (content, meta): (String, String) = row
                        .query_row(params![id], |r| Ok((r.get(0)?, r.get(1)?)))
                        .map_err(fail)?;
                    if at == 0 {
                        one.last_error = error_of(&meta);
                    }
                    one.snippet = begins(&content);
                    if !one.snippet.is_empty() {
                        break;
                    }
                }
            }
            Ok(OwnerOutline { sessions, outline })
        }

        /// The conversations with a message that has `text`. Reads all of them, so not on the thread of the interface.
        pub fn sessions_containing(
            &self,
            owner: &str,
            text: &str,
            place: Place,
        ) -> Result<Vec<String>, String> {
            self.aside(|conn| Self::find(conn, owner, text, place))
        }

        fn find(
            conn: &Connection,
            owner: &str,
            text: &str,
            place: Place,
        ) -> Result<Vec<String>, String> {
            let fail = |e: rusqlite::Error| format!("search error: {e}");
            let wanted = match place {
                Place::Text => text.to_lowercase(),
                Place::Meta => text.to_owned(),
            };
            // What the user wrote himself may only be in the meta data.
            let mut stmt = conn
                .prepare_cached("SELECT session_id, content, meta_json FROM messages WHERE owner = ?1 ORDER BY session_id")
                .map_err(fail)?;
            let mut rows = stmt.query(params![owner]).map_err(fail)?;
            let mut found: Vec<String> = Vec::new();
            while let Some(row) = rows.next().map_err(fail)? {
                let session = row.get_ref(0).map_err(fail)?.as_str().unwrap_or("");
                if found.last().is_some_and(|last| last == session) {
                    continue;
                }
                let meta = row.get_ref(2).map_err(fail)?.as_str().unwrap_or("");
                let has = match place {
                    Place::Meta => meta.contains(&wanted),
                    Place::Text => {
                        let content = row.get_ref(1).map_err(fail)?.as_str().unwrap_or("");
                        content.to_lowercase().contains(&wanted)
                            || prompt_of(meta).is_some_and(|text| text.to_lowercase().contains(&wanted))
                    }
                };
                if has {
                    found.push(session.to_owned());
                }
            }
            Ok(found)
        }

        /// About how many bytes the messages of each conversation take.
        pub fn message_bytes(&self, owner: &str) -> Result<HashMap<String, i64>, String> {
            let fail = |e: rusqlite::Error| format!("size error: {e}");
            self.aside(|conn| {
                let mut stmt = conn
                    .prepare(
                        "SELECT session_id, SUM(octet_length(content) + octet_length(meta_json)) FROM messages
                         WHERE owner = ?1 GROUP BY session_id",
                    )
                    .map_err(fail)?;
                let rows = stmt
                    .query_map(params![owner], |r| Ok((r.get(0)?, r.get(1)?)))
                    .map_err(fail)?;
                rows.collect::<Result<_, _>>().map_err(fail)
            })
        }

        pub fn hydrate_owner_snapshot(&self, owner: &str) -> Result<OwnerSnapshot, String> {
            let conn = self.conn.lock().map_err(|e| format!("lock error: {e}"))?;
            let workspaces = {
                let mut stmt = conn
                    .prepare_cached("SELECT owner, id, name, kind, root_uri, updated_at FROM workspaces WHERE owner = ?1 ORDER BY updated_at DESC")
                    .map_err(|e| format!("prepare workspaces error: {e}"))?;
                let rows = stmt
                    .query_map(params![owner], |r| {
                        Ok(StoredWorkspace {
                            owner: r.get(0)?,
                            id: r.get(1)?,
                            name: r.get(2)?,
                            kind: r.get(3)?,
                            root_uri: r.get(4)?,
                            updated_at: r.get(5)?,
                        })
                    })
                    .map_err(|e| format!("query workspaces error: {e}"))?;
                rows.collect::<Result<Vec<_>, _>>()
                    .map_err(|e| format!("row workspaces error: {e}"))?
            };
            let sessions = {
                let mut stmt = conn
                    .prepare_cached("SELECT owner, id, workspace_id, title, engine, model, permission_mode, updated_at, meta_json FROM sessions WHERE owner = ?1 ORDER BY updated_at DESC")
                    .map_err(|e| format!("prepare sessions error: {e}"))?;
                let rows = stmt
                    .query_map(params![owner], |r| {
                        Ok(StoredSessionWithMeta {
                            owner: r.get(0)?,
                            id: r.get(1)?,
                            workspace_id: r.get(2)?,
                            title: r.get(3)?,
                            engine: r.get(4)?,
                            model: r.get(5)?,
                            permission_mode: r.get(6)?,
                            updated_at: r.get(7)?,
                            meta_json: r.get(8)?,
                        })
                    })
                    .map_err(|e| format!("query sessions error: {e}"))?;
                rows.collect::<Result<Vec<_>, _>>()
                    .map_err(|e| format!("row sessions error: {e}"))?
            };
            let mut messages_by_session: HashMap<String, Vec<StoredMessageWithMeta>> = HashMap::new();
            {
                let mut stmt = conn
                    .prepare_cached("SELECT owner, id, session_id, role, content, created_at, meta_json, seq FROM messages WHERE owner = ?1 ORDER BY session_id ASC, CASE WHEN seq > 0 THEN 0 ELSE 1 END ASC, seq ASC, created_at ASC")
                    .map_err(|e| format!("prepare messages error: {e}"))?;
                let rows = stmt
                    .query_map(params![owner], |r| {
                        Ok(StoredMessageWithMeta {
                            owner: r.get(0)?,
                            id: r.get(1)?,
                            session_id: r.get(2)?,
                            role: r.get(3)?,
                            content: r.get(4)?,
                            created_at: r.get(5)?,
                            meta_json: r.get(6)?,
                            seq: r.get(7)?,
                        })
                    })
                    .map_err(|e| format!("query messages error: {e}"))?;
                for row in rows {
                    let msg = row.map_err(|e| format!("row message error: {e}"))?;
                    messages_by_session
                        .entry(msg.session_id.clone())
                        .or_default()
                        .push(msg);
                }
            }
            Ok(OwnerSnapshot {
                workspaces,
                sessions,
                messages_by_session,
            })
        }

        pub fn get_preference(&self, key: &str) -> Result<Option<String>, String> {
            let conn = self.conn.lock().map_err(|e| format!("lock error: {e}"))?;
            let mut stmt = conn
                .prepare_cached("SELECT value FROM preferences WHERE key = ?1")
                .map_err(|e| format!("prepare error: {e}"))?;
            stmt.query_row(params![key], |row| row.get(0))
                .optional()
                .map_err(|e| format!("get_preference error: {e}"))
        }

        pub fn get_preferences_batch(
            &self,
            keys: &[String],
        ) -> Result<HashMap<String, String>, String> {
            let mut out = HashMap::with_capacity(keys.len());
            if keys.is_empty() {
                return Ok(out);
            }
            let conn = self.conn.lock().map_err(|e| format!("lock error: {e}"))?;
            let mut stmt = conn
                .prepare_cached("SELECT value FROM preferences WHERE key = ?1")
                .map_err(|e| format!("prepare error: {e}"))?;
            for key in keys {
                if let Some(val) = stmt
                    .query_row(params![key], |row| row.get::<_, String>(0))
                    .optional()
                    .map_err(|e| format!("get_preferences_batch error: {e}"))?
                {
                    out.insert(key.clone(), val);
                }
            }
            Ok(out)
        }

        pub fn set_preference(&self, key: &str, value: &str) -> Result<(), String> {
            let conn = self.conn.lock().map_err(|e| format!("lock error: {e}"))?;
            let mut stmt = conn
                .prepare_cached(
                    "INSERT INTO preferences (key, value) VALUES (?1, ?2)
                     ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                )
                .map_err(|e| format!("prepare error: {e}"))?;
            stmt.execute(params![key, value])
                .map_err(|e| format!("set_preference error: {e}"))?;
            Ok(())
        }

        pub fn set_preferences_batch(&self, entries: &[(String, String)]) -> Result<(), String> {
            if entries.is_empty() {
                return Ok(());
            }
            let mut conn = self.conn.lock().map_err(|e| format!("lock error: {e}"))?;
            let tx = conn
                .transaction_with_behavior(TransactionBehavior::Immediate)
                .map_err(|e| format!("set_preferences_batch tx error: {e}"))?;
            {
                let mut stmt = tx
                    .prepare_cached(
                        "INSERT INTO preferences (key, value) VALUES (?1, ?2)
                         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                    )
                    .map_err(|e| format!("prepare error: {e}"))?;
                for (key, value) in entries {
                    stmt.execute(params![key, value])
                        .map_err(|e| format!("set_preferences_batch error: {e}"))?;
                }
            }
            tx.commit()
                .map_err(|e| format!("set_preferences_batch commit error: {e}"))?;
            Ok(())
        }
    }
}

#[cfg(target_arch = "wasm32")]
mod backend {
    use super::*;
    use std::collections::HashSet;
    use std::path::Path;

    #[derive(Default)]
    struct MemState {
        workspaces: HashMap<(String, String), StoredWorkspace>,
        sessions: HashMap<(String, String), StoredSessionWithMeta>,
        messages: HashMap<(String, String), StoredMessageWithMeta>,
        preferences: HashMap<String, String>,
    }

    #[derive(Clone)]
    pub struct NativeStore {
        state: Arc<Mutex<MemState>>,
    }

    impl NativeStore {
        pub fn open(_path: Option<&Path>) -> Result<Self, String> {
            Ok(Self {
                state: Arc::new(Mutex::new(MemState::default())),
            })
        }

        pub fn schema_version(&self) -> Result<String, String> {
            Ok("2".to_owned())
        }

        pub fn upsert_workspace(&self, w: &StoredWorkspace) -> Result<(), String> {
            let mut g = self.state.lock().map_err(|e| e.to_string())?;
            g.workspaces.insert((w.owner.clone(), w.id.clone()), w.clone());
            Ok(())
        }

        pub fn upsert_workspaces_batch(&self, workspaces: &[StoredWorkspace]) -> Result<(), String> {
            let mut g = self.state.lock().map_err(|e| e.to_string())?;
            for w in workspaces {
                g.workspaces.insert((w.owner.clone(), w.id.clone()), w.clone());
            }
            Ok(())
        }

        pub fn list_workspaces(&self) -> Result<Vec<StoredWorkspace>, String> {
            self.list_workspaces_for_owner("")
        }

        pub fn list_workspaces_for_owner(&self, owner: &str) -> Result<Vec<StoredWorkspace>, String> {
            let g = self.state.lock().map_err(|e| e.to_string())?;
            let mut list: Vec<_> = g
                .workspaces
                .values()
                .filter(|w| w.owner == owner)
                .cloned()
                .collect();
            list.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
            Ok(list)
        }

        pub fn upsert_session(&self, s: &StoredSession) -> Result<(), String> {
            let mut g = self.state.lock().map_err(|e| e.to_string())?;
            let prev_meta = g
                .sessions
                .get(&(s.owner.clone(), s.id.clone()))
                .map(|prev| prev.meta_json.clone())
                .unwrap_or_else(default_meta_json);
            g.sessions.insert(
                (s.owner.clone(), s.id.clone()),
                StoredSessionWithMeta {
                    owner: s.owner.clone(),
                    id: s.id.clone(),
                    workspace_id: s.workspace_id.clone(),
                    title: s.title.clone(),
                    engine: s.engine.clone(),
                    model: s.model.clone(),
                    permission_mode: s.permission_mode.clone(),
                    updated_at: s.updated_at,
                    meta_json: prev_meta,
                },
            );
            Ok(())
        }

        pub fn save_session_batch(&self, payload: &SessionBatchPayload) -> Result<(), String> {
            let mut g = self.state.lock().map_err(|e| e.to_string())?;
            let s = &payload.session;
            g.sessions.insert((s.owner.clone(), s.id.clone()), s.clone());
            if payload.replace_messages {
                let keep_ids: HashSet<&str> =
                    payload.messages.iter().map(|m| m.id.as_str()).collect();
                g.messages.retain(|_, m| {
                    !(m.owner == s.owner
                        && m.session_id == s.id
                        && !keep_ids.contains(m.id.as_str()))
                });
            }
            for id in &payload.remove_ids {
                if g.messages
                    .get(&(s.owner.clone(), id.clone()))
                    .is_some_and(|m| m.session_id == s.id)
                {
                    g.messages.remove(&(s.owner.clone(), id.clone()));
                }
            }
            for m in &payload.messages {
                g.messages.insert((m.owner.clone(), m.id.clone()), m.clone());
            }
            Ok(())
        }

        pub fn owner_outline(&self, owner: &str) -> Result<OwnerOutline, String> {
            let sessions = self.list_sessions_with_meta_for_owner(owner)?;
            let mut outline = Vec::new();
            for session in &sessions {
                let list = self.list_messages_with_meta_for_owner(owner, &session.id)?;
                if list.is_empty() {
                    continue;
                }
                outline.push(MessageOutline {
                    session_id: session.id.clone(),
                    count: list.len() as i64,
                    users: list.iter().filter(|m| m.role == "user").count() as i64,
                    first_at: list.iter().map(|m| m.created_at).min(),
                    snippet: list
                        .iter()
                        .rev()
                        .map(|m| begins(&m.content))
                        .find(|text| !text.is_empty())
                        .unwrap_or_default(),
                    last_error: list.last().and_then(|m| error_of(&m.meta_json)),
                });
            }
            Ok(OwnerOutline { sessions, outline })
        }

        pub fn sessions_containing(
            &self,
            owner: &str,
            text: &str,
            place: Place,
        ) -> Result<Vec<String>, String> {
            let g = self.state.lock().map_err(|e| e.to_string())?;
            let lower = text.to_lowercase();
            let mut found: Vec<String> = g
                .messages
                .values()
                .filter(|m| m.owner == owner)
                .filter(|m| match place {
                    Place::Meta => m.meta_json.contains(text),
                    Place::Text => {
                        m.content.to_lowercase().contains(&lower)
                            || prompt_of(&m.meta_json)
                                .is_some_and(|text| text.to_lowercase().contains(&lower))
                    }
                })
                .map(|m| m.session_id.clone())
                .collect();
            found.sort();
            found.dedup();
            Ok(found)
        }

        pub fn message_bytes(&self, owner: &str) -> Result<HashMap<String, i64>, String> {
            let g = self.state.lock().map_err(|e| e.to_string())?;
            let mut sizes = HashMap::new();
            for m in g.messages.values().filter(|m| m.owner == owner) {
                *sizes.entry(m.session_id.clone()).or_insert(0) +=
                    (m.content.len() + m.meta_json.len()) as i64;
            }
            Ok(sizes)
        }

        pub fn list_sessions(&self) -> Result<Vec<StoredSession>, String> {
            self.list_sessions_for_owner("")
        }

        pub fn list_sessions_for_owner(&self, owner: &str) -> Result<Vec<StoredSession>, String> {
            let list = self.list_sessions_with_meta_for_owner(owner)?;
            Ok(list
                .into_iter()
                .map(|s| StoredSession {
                    owner: s.owner,
                    id: s.id,
                    workspace_id: s.workspace_id,
                    title: s.title,
                    engine: s.engine,
                    model: s.model,
                    permission_mode: s.permission_mode,
                    updated_at: s.updated_at,
                })
                .collect())
        }

        pub fn list_sessions_with_meta_for_owner(
            &self,
            owner: &str,
        ) -> Result<Vec<StoredSessionWithMeta>, String> {
            let g = self.state.lock().map_err(|e| e.to_string())?;
            let mut list: Vec<_> = g
                .sessions
                .values()
                .filter(|s| s.owner == owner)
                .cloned()
                .collect();
            list.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
            Ok(list)
        }

        pub fn delete_session(&self, id: &str) -> Result<(), String> {
            self.delete_session_for_owner("", id)
        }

        pub fn delete_session_for_owner(&self, owner: &str, id: &str) -> Result<(), String> {
            let mut g = self.state.lock().map_err(|e| e.to_string())?;
            g.sessions.remove(&(owner.to_owned(), id.to_owned()));
            g.messages
                .retain(|_, m| !(m.owner == owner && m.session_id == id));
            Ok(())
        }

        pub fn delete_workspace_row_for_owner(
            &self,
            owner: &str,
            workspace_id: &str,
        ) -> Result<(), String> {
            let mut g = self.state.lock().map_err(|e| e.to_string())?;
            g.workspaces.remove(&(owner.to_owned(), workspace_id.to_owned()));
            Ok(())
        }

        pub fn delete_workspace_for_owner(
            &self,
            owner: &str,
            workspace_id: &str,
        ) -> Result<(), String> {
            let mut g = self.state.lock().map_err(|e| e.to_string())?;
            let removed_sessions: HashSet<String> = g
                .sessions
                .values()
                .filter(|s| s.owner == owner && s.workspace_id == workspace_id)
                .map(|s| s.id.clone())
                .collect();
            g.messages
                .retain(|_, m| !(m.owner == owner && removed_sessions.contains(&m.session_id)));
            g.sessions
                .retain(|_, s| !(s.owner == owner && s.workspace_id == workspace_id));
            g.workspaces.remove(&(owner.to_owned(), workspace_id.to_owned()));
            Ok(())
        }

        pub fn append_message(&self, m: &StoredMessage) -> Result<(), String> {
            let mut g = self.state.lock().map_err(|e| e.to_string())?;
            let (prev_meta, prev_seq) = g
                .messages
                .get(&(m.owner.clone(), m.id.clone()))
                .map(|prev| (prev.meta_json.clone(), prev.seq))
                .unwrap_or_else(|| (default_meta_json(), 0));
            g.messages.insert(
                (m.owner.clone(), m.id.clone()),
                StoredMessageWithMeta {
                    owner: m.owner.clone(),
                    id: m.id.clone(),
                    session_id: m.session_id.clone(),
                    role: m.role.clone(),
                    content: m.content.clone(),
                    created_at: m.created_at,
                    meta_json: prev_meta,
                    seq: prev_seq,
                },
            );
            Ok(())
        }

        pub fn list_messages(&self, session_id: &str) -> Result<Vec<StoredMessage>, String> {
            self.list_messages_for_owner("", session_id)
        }

        pub fn list_messages_for_owner(
            &self,
            owner: &str,
            session_id: &str,
        ) -> Result<Vec<StoredMessage>, String> {
            let list = self.list_messages_with_meta_for_owner(owner, session_id)?;
            Ok(list
                .into_iter()
                .map(|m| StoredMessage {
                    owner: m.owner,
                    id: m.id,
                    session_id: m.session_id,
                    role: m.role,
                    content: m.content,
                    created_at: m.created_at,
                })
                .collect())
        }

        pub fn list_messages_with_meta_for_owner(
            &self,
            owner: &str,
            session_id: &str,
        ) -> Result<Vec<StoredMessageWithMeta>, String> {
            let g = self.state.lock().map_err(|e| e.to_string())?;
            let mut list: Vec<_> = g
                .messages
                .values()
                .filter(|m| m.owner == owner && m.session_id == session_id)
                .cloned()
                .collect();
            list.sort_by(|a, b| {
                let a_has = if a.seq > 0 { 0 } else { 1 };
                let b_has = if b.seq > 0 { 0 } else { 1 };
                a_has
                    .cmp(&b_has)
                    .then_with(|| a.seq.cmp(&b.seq))
                    .then_with(|| a.created_at.cmp(&b.created_at))
            });
            Ok(list)
        }

        pub fn hydrate_owner_snapshot(&self, owner: &str) -> Result<OwnerSnapshot, String> {
            let workspaces = self.list_workspaces_for_owner(owner)?;
            let sessions = self.list_sessions_with_meta_for_owner(owner)?;
            let mut messages_by_session: HashMap<String, Vec<StoredMessageWithMeta>> = HashMap::new();
            for s in &sessions {
                let msgs = self.list_messages_with_meta_for_owner(owner, &s.id)?;
                if !msgs.is_empty() {
                    messages_by_session.insert(s.id.clone(), msgs);
                }
            }
            Ok(OwnerSnapshot {
                workspaces,
                sessions,
                messages_by_session,
            })
        }

        pub fn get_preference(&self, key: &str) -> Result<Option<String>, String> {
            let g = self.state.lock().map_err(|e| e.to_string())?;
            Ok(g.preferences.get(key).cloned())
        }

        pub fn get_preferences_batch(
            &self,
            keys: &[String],
        ) -> Result<HashMap<String, String>, String> {
            let g = self.state.lock().map_err(|e| e.to_string())?;
            let mut out = HashMap::new();
            for key in keys {
                if let Some(val) = g.preferences.get(key) {
                    out.insert(key.clone(), val.clone());
                }
            }
            Ok(out)
        }

        pub fn set_preference(&self, key: &str, value: &str) -> Result<(), String> {
            let mut g = self.state.lock().map_err(|e| e.to_string())?;
            g.preferences.insert(key.to_owned(), value.to_owned());
            Ok(())
        }

        pub fn set_preferences_batch(&self, entries: &[(String, String)]) -> Result<(), String> {
            let mut g = self.state.lock().map_err(|e| e.to_string())?;
            for (k, v) in entries {
                g.preferences.insert(k.clone(), v.clone());
            }
            Ok(())
        }
    }
}

pub use backend::NativeStore;

#[cfg(test)]
mod tests {
    use super::*;

    fn session(id: &str, at: i64) -> StoredSessionWithMeta {
        StoredSessionWithMeta {
            owner: "me".into(),
            id: id.into(),
            workspace_id: "w".into(),
            title: format!("Task {id}"),
            engine: "claude-code".into(),
            model: "m".into(),
            permission_mode: "default".into(),
            updated_at: at,
            meta_json: r#"{"owner":"me"}"#.into(),
        }
    }

    fn message(session: &str, id: &str, role: &str, content: &str, seq: i64) -> StoredMessageWithMeta {
        StoredMessageWithMeta {
            owner: "me".into(),
            id: id.into(),
            session_id: session.into(),
            role: role.into(),
            content: content.into(),
            created_at: 1_000 + seq,
            meta_json: "{}".into(),
            seq,
        }
    }

    fn save(store: &NativeStore, id: &str, messages: Vec<StoredMessageWithMeta>, replace: bool, remove: &[&str]) {
        store
            .save_session_batch(&SessionBatchPayload {
                session: session(id, 5),
                messages,
                replace_messages: replace,
                remove_ids: remove.iter().map(ToString::to_string).collect(),
            })
            .unwrap();
    }

    fn ids(store: &NativeStore, id: &str) -> Vec<String> {
        let list = store.list_messages_with_meta_for_owner("me", id).unwrap();
        list.into_iter().map(|m| m.id).collect()
    }

    #[test]
    fn only_what_changed_is_written() {
        let store = NativeStore::open(None).unwrap();
        save(&store, "a", (1..=4).map(|n| message("a", &format!("a{n}"), "user", "x", n)).collect(), true, &[]);
        save(&store, "b", vec![message("b", "b1", "user", "x", 1)], true, &[]);
        // Nothing about messages: they stay.
        save(&store, "a", vec![], false, &[]);
        assert_eq!(ids(&store, "a"), ["a1", "a2", "a3", "a4"]);
        // One changed, one gone, one new.
        let mut last = message("a", "a5", "assistant", "new", 4);
        last.meta_json = r#"{"thinking":"t"}"#.into();
        save(&store, "a", vec![message("a", "a2", "user", "changed", 2), last], false, &["a4", "b1"]);
        assert_eq!(ids(&store, "a"), ["a1", "a2", "a3", "a5"]);
        // An id of another conversation is not touched.
        assert_eq!(ids(&store, "b"), ["b1"]);
        let list = store.list_messages_with_meta_for_owner("me", "a").unwrap();
        assert_eq!(list[1].content, "changed");
        assert_eq!(list[3].meta_json, r#"{"thinking":"t"}"#);
    }

    #[test]
    fn an_outline_says_what_the_list_needs() {
        let store = NativeStore::open(None).unwrap();
        let mut last = message("a", "a3", "assistant", "  ", 3);
        last.meta_json = r#"{"errorRecord":{"reason":"quota","quotaResumeAt":7}}"#.into();
        let list = vec![message("a", "a1", "user", "Hello", 1), message("a", "a2", "assistant", "\n 你好 there", 2), last];
        save(&store, "a", list, true, &[]);
        save(&store, "empty", vec![], true, &[]);
        let OwnerOutline { sessions, outline } = store.owner_outline("me").unwrap();
        assert_eq!(sessions.len(), 2);
        assert_eq!(outline.len(), 1);
        let one = &outline[0];
        assert_eq!((one.count, one.users, one.first_at), (3, 1, Some(1_001)));
        assert_eq!(one.snippet, "你好 there");
        assert!(one.last_error.as_deref().unwrap().contains("quotaResumeAt"));
        assert!(store.owner_outline("other").unwrap().outline.is_empty());
    }

    #[test]
    #[cfg(not(target_arch = "wasm32"))]
    fn a_search_reads_what_was_just_written() {
        let path = std::env::temp_dir().join(format!("beatrice-aside-{}.sqlite", std::process::id()));
        let store = NativeStore::open(Some(&path)).unwrap();
        for n in 1..=3 {
            save(&store, "a", vec![message("a", &format!("a{n}"), "user", &format!("word{n}"), n)], false, &[]);
            assert_eq!(store.sessions_containing("me", &format!("WORD{n}"), Place::Text).unwrap(), ["a"]);
        }
        assert_eq!(store.message_bytes("me").unwrap()["a"], 3 * 7);
        drop(store);
        for end in ["", "-wal", "-shm"] {
            let _ = std::fs::remove_file(format!("{}{end}", path.display()));
        }
    }

    #[test]
    fn conversations_are_found_by_their_texts() {
        let store = NativeStore::open(None).unwrap();
        let mut typed = message("b", "b1", "user", "wrapped", 1);
        typed.meta_json = r#"{"userPromptText":"Мой Текст"}"#.into();
        let mut card = message("c", "c1", "assistant", "", 1);
        card.meta_json = r#"{"systemCard":{"cardType":"review"}}"#.into();
        save(&store, "a", vec![message("a", "a1", "user", "Deploy the 服务器", 1), message("a", "a2", "user", "deploy", 2)], true, &[]);
        save(&store, "b", vec![typed], true, &[]);
        save(&store, "c", vec![card], true, &[]);
        let find = |text: &str, place| store.sessions_containing("me", text, place).unwrap();
        assert_eq!(find("DEPLOY", Place::Text), ["a"]);
        assert_eq!(find("服务器", Place::Text), ["a"]);
        assert_eq!(find("мой текст", Place::Text), ["b"]);
        assert_eq!(find("review", Place::Text), Vec::<String>::new());
        assert_eq!(find("\"cardType\":\"review\"", Place::Meta), ["c"]);
        assert!(store.message_bytes("me").unwrap()["a"] > 10);
    }

    #[test]
    fn delete_workspace_cascades_sessions_and_messages_scoped_by_owner() {
        let store = NativeStore::open(None).unwrap();
        let ws = |owner: &str, id: &str| StoredWorkspace {
            owner: owner.into(),
            id: id.into(),
            name: id.into(),
            kind: "awb".into(),
            root_uri: format!("awb://{id}"),
            updated_at: 10,
        };
        store
            .upsert_workspaces_batch(&[ws("me", "w"), ws("me", "keep"), ws("other", "w")])
            .unwrap();
        save(&store, "s1", vec![message("s1", "m1", "user", "hi", 1)], true, &[]);
        let mut keep_sess = session("s2", 6);
        keep_sess.workspace_id = "keep".into();
        store
            .save_session_batch(&SessionBatchPayload {
                session: keep_sess,
                messages: vec![message("s2", "m2", "user", "stay", 1)],
                replace_messages: true,
                remove_ids: vec![],
            })
            .unwrap();
        let mut other_sess = session("s1", 7);
        other_sess.owner = "other".into();
        let mut other_msg = message("s1", "m1", "user", "other", 1);
        other_msg.owner = "other".into();
        store
            .save_session_batch(&SessionBatchPayload {
                session: other_sess,
                messages: vec![other_msg],
                replace_messages: true,
                remove_ids: vec![],
            })
            .unwrap();

        store.delete_workspace_for_owner("me", "w").unwrap();
        let me_ws: Vec<String> = store
            .list_workspaces_for_owner("me")
            .unwrap()
            .into_iter()
            .map(|w| w.id)
            .collect();
        assert_eq!(me_ws, vec!["keep"]);
        assert_eq!(store.list_sessions_for_owner("me").unwrap().len(), 1);
        assert!(store.list_messages_for_owner("me", "s1").unwrap().is_empty());
        assert_eq!(store.list_messages_for_owner("me", "s2").unwrap().len(), 1);
        // Another owner's identically-named workspace & session stay untouched.
        assert_eq!(store.list_workspaces_for_owner("other").unwrap().len(), 1);
        assert_eq!(store.list_messages_for_owner("other", "s1").unwrap().len(), 1);
    }

    #[test]
    fn delete_workspace_row_removes_only_target_workspace_and_preserves_archived_sessions() {
        let store = NativeStore::open(None).unwrap();
        let ws = |owner: &str, id: &str| StoredWorkspace {
            owner: owner.into(),
            id: id.into(),
            name: id.into(),
            kind: "ssh".into(),
            root_uri: format!("ssh://host/{id}"),
            updated_at: 10,
        };
        store
            .upsert_workspaces_batch(&[ws("me", "ssh-1"), ws("me", "awb-1"), ws("other", "ssh-1")])
            .unwrap();
        let mut archived = session("s-ssh", 10);
        archived.workspace_id = "ssh-1".into();
        store
            .save_session_batch(&SessionBatchPayload {
                session: archived,
                messages: vec![message("s-ssh", "m-ssh", "user", "keep archived", 1)],
                replace_messages: true,
                remove_ids: vec![],
            })
            .unwrap();

        store.delete_workspace_row_for_owner("me", "ssh-1").unwrap();
        let me_ws: Vec<String> = store
            .list_workspaces_for_owner("me")
            .unwrap()
            .into_iter()
            .map(|w| w.id)
            .collect();
        assert_eq!(me_ws, vec!["awb-1"]);
        // Archived sessions & messages stay intact, and other owner's workspace row is untouched.
        assert_eq!(store.list_sessions_for_owner("me").unwrap().len(), 1);
        assert_eq!(store.list_messages_for_owner("me", "s-ssh").unwrap().len(), 1);
        assert_eq!(store.list_workspaces_for_owner("other").unwrap().len(), 1);
    }
}
