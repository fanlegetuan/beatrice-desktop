//! Beatrice native extension (`nshm`) exporting protocol helpers, Mermaid SVG
//! rendering, and minimal SQLite persistence to TSX.

#[cfg(not(target_arch = "wasm32"))]
pub mod code;
pub mod downloads;
#[cfg(not(target_arch = "wasm32"))]
pub mod forge_token;
#[cfg_attr(target_arch = "wasm32", path = "host_web.rs")]
pub mod host;
#[cfg(not(target_arch = "wasm32"))]
pub mod formula;
#[cfg(not(target_arch = "wasm32"))]
pub mod local_data;
pub mod mermaid;
pub mod picture;
pub mod picture_clipboard;
pub mod protocol;
pub mod secret_store;
pub mod session_import;
pub mod store;
pub mod tray_pointer;

use nsh_core::prelude::*;
use std::path::PathBuf;

/// What `beatrice-native` exports to TSX.
#[native_module("beatrice-native")]
fn native(registry: &mut Registry) {
    registry
        .module::<Protocol>()
        .module::<Mermaid>()
        .module::<SessionImport>()
        .module::<DesktopFiles>()
        .module::<TrayPointer>()
        .module::<HostTools>()
        .module::<Pictures>()
        .module::<CodeColors>()
        .module::<ForgeLogin>()
        .module::<LocalData>()
        .module::<NativeCodec>()
        .module::<SecretStore>()
        .class::<Utf8FrameDecoder>()
        .class::<BeatriceStore>();
}

/// Wire-protocol helpers matching Beatrice Control Plane and Execution Node.
#[module]
pub struct Protocol;

#[module]
impl Protocol {
    /// Returns true if a WebSocket message payload is a Beatrice node 4401 / auth_required kick.
    pub fn is_unauthorized_ws_payload(raw: String) -> bool {
        protocol::is_unauthorized_ws_payload(&raw)
    }

    /// Translates `awb://<workspace>` or `ssh://<host>/<dir>` into a server absolute path.
    pub fn translate_codex_cwd(cwd: String, workspace_root: String) -> Result<String, String> {
        protocol::translate_codex_cwd(&cwd, &workspace_root)
    }

    /// Encodes a `/term` resize control frame JSON string.
    pub fn build_term_resize_frame(cols: u16, rows: u16) -> String {
        protocol::build_term_resize_frame(cols, rows)
    }

    /// Parses a `/term` JSON control frame (`ready`, `exit`, `error`) into JSON or null for PTY text.
    pub fn parse_term_control_frame(text: String) -> Option<String> {
        protocol::parse_term_control_frame(&text)
            .and_then(|frame| serde_json::to_string(&frame).ok())
    }

    /// Encodes a JSON-RPC 2.0 NDJSON request line for `/cc-mgr`.
    pub fn build_jsonrpc_request(
        id: String,
        method: String,
        params_json: String,
    ) -> Result<String, String> {
        protocol::build_jsonrpc_request(&id, &method, &params_json)
    }

    /// Encodes a JSON-RPC 2.0 NDJSON response line for `/cc-mgr` reverse RPCs.
    pub fn build_jsonrpc_response(id: String, result_json: String) -> Result<String, String> {
        protocol::build_jsonrpc_response(&id, &result_json)
    }

    /// Returns true when `zone` is a valid IANA time zone name (e.g. `"America/New_York"`).
    pub fn is_time_zone(zone: String) -> bool {
        protocol::is_time_zone(&zone)
    }

    /// Returns the UTC offset in milliseconds of `zone` at epoch millisecond `at_ms`.
    pub fn time_zone_offset_ms(zone: String, at_ms: f64) -> Option<f64> {
        protocol::time_zone_offset_ms(&zone, at_ms)
    }

    /// Lists the IANA time zones that are named after a place, in order.
    pub fn time_zones() -> Vec<String> {
        protocol::time_zones()
    }

    /// Returns the host's local IANA time zone name, or empty string when unavailable.
    pub fn local_time_zone() -> String {
        protocol::local_time_zone()
    }
}

/// Pure-Rust Mermaid diagram renderer returning SVG markup and data URIs.
#[module]
pub struct Mermaid;

#[module]
impl Mermaid {
    /// Renders Mermaid diagram source into an SVG string (cached in memory).
    pub fn render_svg(source: String) -> Result<String, String> {
        mermaid::render_svg(&source)
    }

    /// Renders Mermaid diagram source using authentic mermaid-js `dark` or `default` theme.
    pub fn render_svg_themed(source: String, dark: bool) -> Result<String, String> {
        mermaid::render_svg_themed(&source, dark)
    }

    /// Off-thread async variant of `render_svg_themed` so UI frames stay responsive on complex graphs.
    pub async fn render_svg_themed_async(source: String, dark: bool) -> Result<String, String> {
        off_thread(move || mermaid::render_svg_themed(&source, dark)).await
    }

    /// Renders Mermaid diagram source directly into an SVG `data:image/svg+xml` URI.
    pub fn render_data_uri(source: String) -> Result<String, String> {
        let svg = mermaid::render_svg(&source)?;
        Ok(mermaid::svg_to_data_uri(&svg))
    }

    /// Clears the in-memory Mermaid SVG render cache (e.g. on sign-out).
    pub fn clear_cache() {
        mermaid::clear_cache();
    }
}

/// Read-only local Claude Code & Codex session scanner and transcript reader for Settings → 任务导入.
#[module]
pub struct SessionImport;

#[module]
impl SessionImport {
    /// Scans `~/.claude/projects` and `~/.codex/sessions` read-only and returns JSON `SessionImportScanResult`.
    pub fn scan_local_sessions_json() -> Result<String, String> {
        let res = session_import::scan_local_sessions()?;
        serde_json::to_string(&res).map_err(|e| e.to_string())
    }

    /// Off-thread async variant of `scan_local_sessions_json`.
    pub async fn scan_local_sessions_async() -> Result<String, String> {
        off_thread(|| {
            let res = session_import::scan_local_sessions()?;
            serde_json::to_string(&res).map_err(|e| e.to_string())
        })
        .await
    }

    /// Reads a local `.jsonl` transcript file and returns JSON `LocalSessionPayload` (raw JSONL + extracted messages).
    pub fn read_local_session_payload_json(
        source: String,
        source_file: String,
    ) -> Result<String, String> {
        let payload = session_import::read_local_session_payload(&source, &source_file)?;
        serde_json::to_string(&payload).map_err(|e| e.to_string())
    }

    /// Off-thread async variant of `read_local_session_payload_json`.
    pub async fn read_local_session_payload_async(
        source: String,
        source_file: String,
    ) -> Result<String, String> {
        off_thread(move || {
            let payload = session_import::read_local_session_payload(&source, &source_file)?;
            serde_json::to_string(&payload).map_err(|e| e.to_string())
        })
        .await
    }

    /// Collects uploadable files from a local project directory (excluding `.git`, `node_modules`, etc.).
    pub fn collect_local_project_files_json(dir_path: String) -> Result<String, String> {
        let collected = session_import::collect_local_project_files(&dir_path)?;
        serde_json::to_string(&collected).map_err(|e| e.to_string())
    }

    /// Off-thread async variant of `collect_local_project_files_json`.
    pub async fn collect_local_project_files_async(dir_path: String) -> Result<String, String> {
        off_thread(move || {
            let collected = session_import::collect_local_project_files(&dir_path)?;
            serde_json::to_string(&collected).map_err(|e| e.to_string())
        })
        .await
    }
}

/// Native desktop file download bridge saving bytes safely into the OS Downloads folder.
#[module]
pub struct DesktopFiles;

#[module]
impl DesktopFiles {
    /// Saves raw bytes into the user's Downloads folder with traversal & collision safety, returning the saved path.
    pub fn save_download_bytes(filename: String, bytes: Vec<u8>) -> Result<String, String> {
        downloads::save_download_bytes(&filename, &bytes)
    }

    /// Off-thread async variant of `save_download_bytes` so large file saves never stall UI frames.
    pub async fn save_download_bytes_async(
        filename: String,
        bytes: Vec<u8>,
    ) -> Result<String, String> {
        off_thread(move || downloads::save_download_bytes(&filename, &bytes)).await
    }

    /// Opens the native OS folder picker and returns the selected absolute directory path (`null` when cancelled).
    /// An empty folder has a path too.
    pub async fn pick_folder_path() -> Result<Option<String>, String> {
        let picked = nsh_core::file_dialog::FileDialog::new().open_folder().await?;
        Ok(picked.map(|path| path.to_string_lossy().into_owned()))
    }
}

/// Where the pointer is while it may rest on the app's tray icon.
#[module]
pub struct TrayPointer;

#[module]
impl TrayPointer {
    /// Reads the icon and the pointer as JSON (`tray_pointer::Reading`); `null` off Windows and while no icon shows.
    pub fn read_json() -> Option<String> {
        tray_pointer::read().and_then(|reading| serde_json::to_string(&reading).ok())
    }
}

/// Work on the user's own computer for an agent on the server (`host.rs`). Each conversation has its own shell.
#[module]
pub struct HostTools;

/// Runs `work` without holding up the interface.
#[cfg(not(target_arch = "wasm32"))]
async fn off_thread<R: Send + 'static>(
    work: impl FnOnce() -> Result<R, String> + Send + 'static,
) -> Result<R, String> {
    nsh_core::element::blocking(work)
        .await
        .map_err(|error| error.to_string())?
}

#[cfg(target_arch = "wasm32")]
async fn off_thread<R>(work: impl FnOnce() -> Result<R, String>) -> Result<R, String> {
    work()
}

#[module]
impl HostTools {
    /// Runs one tool with its arguments as JSON and answers in JSON: `{ok: true, ...}` or `{ok: false, errorCode, data}`.
    pub async fn call_json(
        session: String,
        tool: String,
        input_json: String,
    ) -> Result<String, String> {
        off_thread(move || Ok(host::call(&session, &tool, &input_json))).await
    }

    /// Reads a file of this computer to send it to the server.
    pub async fn read_bytes(path: String, max_bytes: f64) -> Result<Vec<u8>, String> {
        off_thread(move || host::read_bytes(&path, max_bytes as u64)).await
    }

    /// Why a file must not be replaced by one of the server; `null` when it may be.
    pub async fn write_blocked(session: String, path: String) -> Result<Option<String>, String> {
        off_thread(move || host::write_blocked(&session, &path)).await
    }

    /// Writes a file that came from the server.
    pub async fn write_bytes(session: String, path: String, bytes: Vec<u8>) -> Result<(), String> {
        off_thread(move || host::write_bytes(&session, &path, &bytes)).await
    }

    /// Passes one line to a program the user configured as an MCP server, which it starts when it does not run yet.
    pub async fn program_push(
        session: String,
        server: String,
        launch: String,
        line: String,
    ) -> Result<(), String> {
        off_thread(move || host::program_push(&session, &server, &launch, &line)).await
    }

    /// Waits for the next line of such a program: `{line}`, with `null` when none came in time, or `{ended: true}`.
    pub async fn program_pull(
        session: String,
        server: String,
        launch: String,
        wait_ms: f64,
    ) -> Result<String, String> {
        off_thread(move || {
            let wait = std::time::Duration::from_millis(wait_ms as u64);
            host::program_pull(&session, &server, &launch, wait)
        })
        .await
    }

    /// Where a program is on this computer: the first of the places that exists (`~` and `%NAME%` are filled in), else
    /// what the search path knows; `null` when it is nowhere.
    pub fn find_program(name: String, places: Vec<String>) -> Option<String> {
        host::find_program(&name, &places)
    }

    /// A place with `~` and `%NAME%` filled in; `null` when such a variable is not set.
    pub fn expand_path(place: String) -> Option<String> {
        host::expand_path(&place)
    }

    /// Shows a folder in the file manager of the system; it is made if it is not there yet.
    pub fn open_folder(place: String) -> Result<(), String> {
        host::open_folder(&place)
    }

    /// For how many seconds nobody has used the keyboard or the mouse; `null` where that cannot be told.
    pub fn idle_seconds() -> Option<f64> {
        host::idle_seconds()
    }

    /// Has the engine of the web views listen for the DevTools protocol on this computer, on the port that is the
    /// answer. Only before the first web view is shown, and only on Windows; elsewhere `null`.
    pub fn open_web_view_port() -> Option<u32> {
        host::open_web_view_port()
    }

    /// Ends the shell and the programs of a conversation.
    pub fn close(session: String) {
        host::close(&session);
    }
}

/// What this client keeps on the computer. Without files of its own, as in a browser, there is nothing.
#[module]
pub struct LocalData;

#[cfg(not(target_arch = "wasm32"))]
fn database() -> Result<PathBuf, String> {
    let path = nsh_core::data_dir().map(|dir| dir.join("beatrice.sqlite"));
    path.filter(|path| path.is_file())
        .ok_or_else(|| "there is no database".to_owned())
}

#[cfg(not(target_arch = "wasm32"))]
fn profile(place: &str) -> Result<PathBuf, String> {
    host::expand_path(place)
        .map(PathBuf::from)
        .ok_or_else(|| "there is no such folder".to_owned())
}

#[module]
impl LocalData {
    /// The bytes of the database with the conversations.
    pub async fn database_bytes() -> Result<f64, String> {
        #[cfg(target_arch = "wasm32")]
        return Err("not available in a browser".to_owned());
        #[cfg(not(target_arch = "wasm32"))]
        off_thread(|| local_data::database_bytes(&database()?).map(|bytes| bytes as f64)).await
    }

    /// Copies it to a file beside it, whose path is the answer. Only the last such copy is kept.
    pub async fn backup() -> Result<String, String> {
        #[cfg(target_arch = "wasm32")]
        return Err("not available in a browser".to_owned());
        #[cfg(not(target_arch = "wasm32"))]
        off_thread(|| local_data::backup(&database()?)).await
    }

    /// Takes the messages of these conversations out of it: `{messages, bytes, compacted}`.
    pub async fn clean(owner: String, sessions: Vec<String>) -> Result<String, String> {
        #[cfg(target_arch = "wasm32")]
        {
            let _ = (owner, sessions);
            return Err("not available in a browser".to_owned());
        }
        #[cfg(not(target_arch = "wasm32"))]
        off_thread(move || {
            local_data::clean(&database()?, &owner, &sessions).map(|answer| answer.to_string())
        })
        .await
    }

    /// The bytes of the profile of the agents' browser.
    pub async fn profile_bytes(place: String) -> Result<f64, String> {
        #[cfg(target_arch = "wasm32")]
        {
            let _ = place;
            return Err("not available in a browser".to_owned());
        }
        #[cfg(not(target_arch = "wasm32"))]
        off_thread(move || profile(&place).map(|dir| local_data::folder_bytes(&dir) as f64)).await
    }

    /// Deletes that profile; other folders are refused.
    pub async fn remove_profile(place: String) -> Result<(), String> {
        #[cfg(target_arch = "wasm32")]
        {
            let _ = place;
            return Err("not available in a browser".to_owned());
        }
        #[cfg(not(target_arch = "wasm32"))]
        off_thread(move || local_data::remove_profile(&profile(&place)?)).await
    }

    /// Removes temporary staged upload copies inside the agent browser profile.
    pub async fn clean_uploads(place: String) -> Result<(), String> {
        #[cfg(target_arch = "wasm32")]
        {
            let _ = place;
            return Ok(());
        }
        #[cfg(not(target_arch = "wasm32"))]
        off_thread(move || local_data::clean_staged_uploads(&profile(&place)?)).await
    }
}

/// Pictures of the user made into avatars.
#[module]
pub struct Pictures;

#[module]
impl Pictures {
    /// The picture upright, as a PNG that fits into a square of `side`.
    pub async fn upright(bytes: Vec<u8>, side: u32) -> Result<Vec<u8>, String> {
        off_thread(move || picture::upright(&bytes, side)).await
    }

    /// As a model looks at it: no side longer than `side`, a JPEG or, where something can be seen through, a PNG.
    pub async fn for_model(bytes: Vec<u8>, side: u32) -> Result<Vec<u8>, String> {
        off_thread(move || picture::for_model(&bytes, side)).await
    }

    /// The square at `x`, `y` with `length`, in pixels of the picture, as a PNG of `side`.
    pub async fn square(
        bytes: Vec<u8>,
        x: f64,
        y: f64,
        length: f64,
        side: u32,
    ) -> Result<Vec<u8>, String> {
        off_thread(move || picture::square(&bytes, x, y, length, side)).await
    }

    /// A PNG on the clipboard with the text it stands for. `false` where the clipboard cannot be given both (all but
    /// Windows): it is as it was.
    pub async fn copy_with_text(png: Vec<u8>, text: String) -> Result<bool, String> {
        off_thread(move || picture_clipboard::write(&png, &text)).await
    }

    /// A TeX formula as an SVG, `size` points per em, in `color`.
    pub async fn formula(tex: String, size: f64, color: String) -> Result<String, String> {
        #[cfg(not(target_arch = "wasm32"))]
        return off_thread(move || formula::svg(&tex, size, &color)).await;
        #[cfg(target_arch = "wasm32")]
        {
            let _ = (tex, size, color);
            Err("Not available here".to_owned())
        }
    }
}

/// What each piece of a code block is, for its colors.
#[module]
pub struct CodeColors;

#[module]
impl CodeColors {
    /// `length,kind,length,kind,…` in UTF-16 units; empty when the code stays plain. The kinds are those of
    /// `codeHighlightTokens.ts`.
    pub async fn kinds(code: String, language: String) -> Result<String, String> {
        #[cfg(not(target_arch = "wasm32"))]
        return off_thread(move || {
            let runs = code::kinds(&code, &language).unwrap_or_default();
            Ok(runs.iter().map(u32::to_string).collect::<Vec<_>>().join(","))
        })
        .await;
        #[cfg(target_arch = "wasm32")]
        {
            let _ = (code, language);
            Ok(String::new())
        }
    }
}

/// The user's login of `gh` and `glab` on this computer. The text is a secret: it is only sent to the host it is for.
#[module]
pub struct ForgeLogin;

#[module]
impl ForgeLogin {
    /// For github.com, or `None` without the tool or a login.
    pub async fn github() -> Result<Option<String>, String> {
        #[cfg(not(target_arch = "wasm32"))]
        return off_thread(|| Ok(forge_token::github())).await;
        #[cfg(target_arch = "wasm32")]
        Ok(None)
    }

    /// For exactly this host of GitLab's.
    pub async fn gitlab(host: String) -> Result<Option<String>, String> {
        #[cfg(not(target_arch = "wasm32"))]
        return off_thread(move || Ok(forge_token::gitlab(&host))).await;
        #[cfg(target_arch = "wasm32")]
        {
            let _ = host;
            Ok(None)
        }
    }
}

/// Native binary/text codec offloading large Base64 payloads from QuickJS to Rust.
#[module]
pub struct NativeCodec;

#[module]
impl NativeCodec {
    /// Encodes raw bytes as standard Base64 without line wrapping.
    pub fn base64_encode(bytes: Vec<u8>) -> String {
        use base64::Engine as _;
        base64::engine::general_purpose::STANDARD.encode(bytes)
    }

    /// Decodes standard Base64 (ignoring ASCII whitespace) into raw bytes.
    pub fn base64_decode(input: String) -> Result<Vec<u8>, String> {
        use base64::Engine as _;
        let trimmed = input.trim();
        if trimmed.bytes().any(|b| b.is_ascii_whitespace()) {
            let cleaned: String = trimmed.chars().filter(|c| !c.is_ascii_whitespace()).collect();
            base64::engine::general_purpose::STANDARD
                .decode(cleaned.as_bytes())
                .map_err(|e| format!("base64 decode error: {e}"))
        } else {
            base64::engine::general_purpose::STANDARD
                .decode(trimmed.as_bytes())
                .map_err(|e| format!("base64 decode error: {e}"))
        }
    }
}

/// OS-backed local secret encryption for sensitive client-side tokens (Windows DPAPI).
#[module]
pub struct SecretStore;

#[module]
impl SecretStore {
    /// Returns `true` when OS-native local secret encryption is available (currently Windows DPAPI).
    pub fn is_available() -> bool {
        secret_store::is_available()
    }

    /// Encrypts a UTF-8 secret string into a versioned `dpapi:v1:<base64>` envelope.
    pub fn encrypt_string(plaintext: String) -> Result<String, String> {
        secret_store::encrypt_string(&plaintext)
    }

    /// Decrypts a versioned `dpapi:v1:<base64>` envelope back into the original UTF-8 secret string.
    pub fn decrypt_string(ciphertext: String) -> Result<String, String> {
        secret_store::decrypt_string(&ciphertext)
    }

    /// Encrypts a UTF-8 secret string under a purpose-isolated DPAPI domain (e.g. `auth-node-token`, `mcp-bearer-token`).
    pub fn encrypt_scoped(plaintext: String, purpose: String) -> Result<String, String> {
        secret_store::encrypt_string_scoped(&plaintext, &purpose)
    }

    /// Decrypts a versioned `dpapi:v1:<base64>` envelope under a purpose-isolated DPAPI domain.
    pub fn decrypt_scoped(ciphertext: String, purpose: String) -> Result<String, String> {
        secret_store::decrypt_string_scoped(&ciphertext, &purpose)
    }
}

/// Stateful UTF-8 stream decoder retaining partial multi-byte CJK codepoints across frames.
#[class]
pub struct Utf8FrameDecoder {
    inner: protocol::Utf8StreamDecoder,
}

#[class]
impl Utf8FrameDecoder {
    /// Creates an empty UTF-8 stream decoder.
    pub fn new() -> Self {
        Self {
            inner: protocol::Utf8StreamDecoder::new(),
        }
    }

    /// Feeds raw bytes from a WebSocket binary frame and returns complete UTF-8 text.
    pub fn push(&mut self, bytes: Vec<u8>) -> String {
        self.inner.push(&bytes)
    }

    /// Flushes any trailing incomplete bytes at stream end with replacement chars.
    pub fn flush(&mut self) -> String {
        self.inner.flush()
    }
}

/// Minimal 4-table Beatrice local store (SQLite on native desktop, in-memory fallback on web/headless).
#[class]
pub struct BeatriceStore {
    inner: store::NativeStore,
}

#[class]
impl BeatriceStore {
    /// Opens the store at `<data_dir>/beatrice.sqlite` when available, else in-memory.
    pub fn open_default() -> Result<Self, String> {
        let db_path = nsh_core::data_dir().map(|d| d.join("beatrice.sqlite"));
        let inner = store::NativeStore::open(db_path.as_deref())?;
        Ok(Self { inner })
    }

    /// Opens the store at an explicit file path (or `:memory:` for in-memory SQLite).
    pub fn open_path(path: String) -> Result<Self, String> {
        let p = if path == ":memory:" || path.trim().is_empty() {
            None
        } else {
            Some(PathBuf::from(path))
        };
        let inner = store::NativeStore::open(p.as_deref())?;
        Ok(Self { inner })
    }

    /// Returns the active schema version string.
    pub fn schema_version(&self) -> Result<String, String> {
        self.inner.schema_version()
    }

    /// Inserts or updates a workspace record encoded as JSON.
    pub fn upsert_workspace_json(&self, json: String) -> Result<(), String> {
        let ws: store::StoredWorkspace =
            serde_json::from_str(&json).map_err(|e| format!("invalid workspace json: {e}"))?;
        self.inner.upsert_workspace(&ws)
    }

    /// Inserts or updates a batch of workspace records in a single SQLite transaction.
    pub fn upsert_workspaces_batch_json(&self, json: String) -> Result<(), String> {
        let list: Vec<store::StoredWorkspace> =
            serde_json::from_str(&json).map_err(|e| format!("invalid workspaces json: {e}"))?;
        self.inner.upsert_workspaces_batch(&list)
    }

    /// Off-thread async variant of `upsert_workspaces_batch_json`.
    pub async fn upsert_workspaces_batch_async(
        this: Instance<Self>,
        json: String,
    ) -> Result<(), String> {
        let inner = this.with(|s| s.inner.clone());
        off_thread(move || {
            let list: Vec<store::StoredWorkspace> =
                serde_json::from_str(&json).map_err(|e| format!("invalid workspaces json: {e}"))?;
            inner.upsert_workspaces_batch(&list)
        })
        .await
    }

    /// Lists workspaces ordered by updated_at descending as a JSON array string (legacy unscoped).
    pub fn list_workspaces_json(&self) -> Result<String, String> {
        let list = self.inner.list_workspaces()?;
        serde_json::to_string(&list).map_err(|e| e.to_string())
    }

    /// Lists workspaces owned by `owner` ordered by updated_at descending as a JSON array string.
    pub fn list_workspaces_for_owner_json(&self, owner: String) -> Result<String, String> {
        let list = self.inner.list_workspaces_for_owner(&owner)?;
        serde_json::to_string(&list).map_err(|e| e.to_string())
    }

    /// Inserts or updates a session record encoded as JSON.
    pub fn upsert_session_json(&self, json: String) -> Result<(), String> {
        let sess: store::StoredSession =
            serde_json::from_str(&json).map_err(|e| format!("invalid session json: {e}"))?;
        self.inner.upsert_session(&sess)
    }

    /// Atomically persists a single session, its per-row metadata, and its messages in 1 SQLite transaction.
    pub fn save_session_batch_json(&self, json: String) -> Result<(), String> {
        let payload: store::SessionBatchPayload =
            serde_json::from_str(&json).map_err(|e| format!("invalid session batch json: {e}"))?;
        self.inner.save_session_batch(&payload)
    }

    /// Off-thread async variant of `save_session_batch_json`.
    pub async fn save_session_batch_async(
        this: Instance<Self>,
        json: String,
    ) -> Result<(), String> {
        let inner = this.with(|s| s.inner.clone());
        off_thread(move || {
            let payload: store::SessionBatchPayload = serde_json::from_str(&json)
                .map_err(|e| format!("invalid session batch json: {e}"))?;
            inner.save_session_batch(&payload)
        })
        .await
    }

    /// Lists sessions ordered by updated_at descending as a JSON array string (legacy unscoped).
    pub fn list_sessions_json(&self) -> Result<String, String> {
        let list = self.inner.list_sessions()?;
        serde_json::to_string(&list).map_err(|e| e.to_string())
    }

    /// Lists sessions owned by `owner` ordered by updated_at descending as a JSON array string.
    pub fn list_sessions_for_owner_json(&self, owner: String) -> Result<String, String> {
        let list = self.inner.list_sessions_for_owner(&owner)?;
        serde_json::to_string(&list).map_err(|e| e.to_string())
    }

    /// Lists sessions with per-row `meta_json` owned by `owner` ordered by updated_at descending.
    pub fn list_sessions_with_meta_for_owner_json(&self, owner: String) -> Result<String, String> {
        let list = self.inner.list_sessions_with_meta_for_owner(&owner)?;
        serde_json::to_string(&list).map_err(|e| e.to_string())
    }

    /// Deletes a legacy unscoped session and all of its stored messages.
    pub fn delete_session(&self, id: String) -> Result<(), String> {
        self.inner.delete_session(&id)
    }

    /// Atomically deletes a session owned by `owner` and all of its stored messages.
    pub fn delete_session_for_owner(&self, owner: String, id: String) -> Result<(), String> {
        self.inner.delete_session_for_owner(&owner, &id)
    }

    /// Off-thread async variant of `delete_session_for_owner`.
    pub async fn delete_session_for_owner_async(
        this: Instance<Self>,
        owner: String,
        id: String,
    ) -> Result<(), String> {
        let inner = this.with(|s| s.inner.clone());
        off_thread(move || inner.delete_session_for_owner(&owner, &id)).await
    }

    /// Removes only a workspace row owned by `owner`, preserving archived sessions/messages (SSH removal).
    pub fn delete_workspace_row_for_owner(
        &self,
        owner: String,
        workspace_id: String,
    ) -> Result<(), String> {
        self.inner.delete_workspace_row_for_owner(&owner, &workspace_id)
    }

    /// Off-thread async variant of `delete_workspace_row_for_owner`.
    pub async fn delete_workspace_row_for_owner_async(
        this: Instance<Self>,
        owner: String,
        workspace_id: String,
    ) -> Result<(), String> {
        let inner = this.with(|s| s.inner.clone());
        off_thread(move || inner.delete_workspace_row_for_owner(&owner, &workspace_id)).await
    }

    /// Atomically deletes a workspace owned by `owner` along with all its sessions and messages.
    pub fn delete_workspace_for_owner(
        &self,
        owner: String,
        workspace_id: String,
    ) -> Result<(), String> {
        self.inner.delete_workspace_for_owner(&owner, &workspace_id)
    }

    /// Off-thread async variant of `delete_workspace_for_owner`.
    pub async fn delete_workspace_for_owner_async(
        this: Instance<Self>,
        owner: String,
        workspace_id: String,
    ) -> Result<(), String> {
        let inner = this.with(|s| s.inner.clone());
        off_thread(move || inner.delete_workspace_for_owner(&owner, &workspace_id)).await
    }

    /// Appends or updates a message record encoded as JSON.
    pub fn append_message_json(&self, json: String) -> Result<(), String> {
        let msg: store::StoredMessage =
            serde_json::from_str(&json).map_err(|e| format!("invalid message json: {e}"))?;
        self.inner.append_message(&msg)
    }

    /// Lists messages for a legacy unscoped `session_id` ordered chronologically as a JSON array string.
    pub fn list_messages_json(&self, session_id: String) -> Result<String, String> {
        let list = self.inner.list_messages(&session_id)?;
        serde_json::to_string(&list).map_err(|e| e.to_string())
    }

    /// Lists messages owned by `owner` for `session_id` ordered chronologically as a JSON array string.
    pub fn list_messages_for_owner_json(
        &self,
        owner: String,
        session_id: String,
    ) -> Result<String, String> {
        let list = self.inner.list_messages_for_owner(&owner, &session_id)?;
        serde_json::to_string(&list).map_err(|e| e.to_string())
    }

    /// Lists messages with per-row `meta_json` and `seq` owned by `owner` for `session_id`.
    pub fn list_messages_with_meta_for_owner_json(
        &self,
        owner: String,
        session_id: String,
    ) -> Result<String, String> {
        let list = self
            .inner
            .list_messages_with_meta_for_owner(&owner, &session_id)?;
        serde_json::to_string(&list).map_err(|e| e.to_string())
    }

    /// Hydrates workspaces, sessions (with `meta_json`), and all messages (with `meta_json` & `seq`)
    /// for `owner` in a single lock & FFI crossing.
    pub fn hydrate_owner_snapshot_json(&self, owner: String) -> Result<String, String> {
        let snapshot = self.inner.hydrate_owner_snapshot(&owner)?;
        serde_json::to_string(&snapshot).map_err(|e| e.to_string())
    }

    /// Off-thread async variant of `hydrate_owner_snapshot_json`.
    pub async fn hydrate_owner_snapshot_async(
        this: Instance<Self>,
        owner: String,
    ) -> Result<String, String> {
        let inner = this.with(|s| s.inner.clone());
        off_thread(move || {
            let snapshot = inner.hydrate_owner_snapshot(&owner)?;
            serde_json::to_string(&snapshot).map_err(|e| e.to_string())
        })
        .await
    }

    /// The conversations of `owner` (with `meta_json`) and an outline of the messages of each, which are not read for it: `{sessions, outline}`.
    pub async fn owner_outline_async(
        this: Instance<Self>,
        owner: String,
    ) -> Result<String, String> {
        let inner = this.with(|s| s.inner.clone());
        off_thread(move || {
            let outline = inner.owner_outline(&owner)?;
            serde_json::to_string(&outline).map_err(|e| e.to_string())
        })
        .await
    }

    /// The ids of the conversations of `owner` with `text` in a message, whatever its case; with `in_meta` in what is kept beside it, exactly.
    pub async fn sessions_containing_async(
        this: Instance<Self>,
        owner: String,
        text: String,
        in_meta: bool,
    ) -> Result<String, String> {
        let inner = this.with(|s| s.inner.clone());
        off_thread(move || {
            let place = if in_meta { store::Place::Meta } else { store::Place::Text };
            let ids = inner.sessions_containing(&owner, &text, place)?;
            serde_json::to_string(&ids).map_err(|e| e.to_string())
        })
        .await
    }

    /// About how many bytes the messages of each conversation of `owner` take, by its id.
    pub async fn message_bytes_async(
        this: Instance<Self>,
        owner: String,
    ) -> Result<String, String> {
        let inner = this.with(|s| s.inner.clone());
        off_thread(move || {
            let sizes = inner.message_bytes(&owner)?;
            serde_json::to_string(&sizes).map_err(|e| e.to_string())
        })
        .await
    }

    /// Reads a preference value by key.
    pub fn get_preference(&self, key: String) -> Result<Option<String>, String> {
        self.inner.get_preference(&key)
    }

    /// Reads multiple preference keys in a single lock & FFI crossing, returning a JSON object map.
    pub fn get_preferences_batch_json(&self, keys_json: String) -> Result<String, String> {
        let keys: Vec<String> =
            serde_json::from_str(&keys_json).map_err(|e| format!("invalid keys json: {e}"))?;
        let map = self.inner.get_preferences_batch(&keys)?;
        serde_json::to_string(&map).map_err(|e| e.to_string())
    }

    /// Stores a preference key-value pair.
    pub fn set_preference(&self, key: String, value: String) -> Result<(), String> {
        self.inner.set_preference(&key, &value)
    }

    /// Off-thread async variant of `set_preference`.
    pub async fn set_preference_async(
        this: Instance<Self>,
        key: String,
        value: String,
    ) -> Result<(), String> {
        let inner = this.with(|s| s.inner.clone());
        off_thread(move || inner.set_preference(&key, &value)).await
    }

    /// Stores multiple preference key-value pairs in a single SQLite transaction.
    pub fn set_preferences_batch_json(&self, entries_json: String) -> Result<(), String> {
        let entries: Vec<(String, String)> = serde_json::from_str(&entries_json)
            .map_err(|e| format!("invalid entries json: {e}"))?;
        self.inner.set_preferences_batch(&entries)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unauthorized_ws_payload_matches_node_4401() {
        assert!(protocol::is_unauthorized_ws_payload(
            r#"{"code":"auth_required","error":"ticket expired"}"#
        ));
        assert!(protocol::is_unauthorized_ws_payload(
            r#"{"error":"unauthorized"}"#
        ));
        assert!(!protocol::is_unauthorized_ws_payload(
            r#"{"type":"ready","pid":123}"#
        ));
        assert!(!protocol::is_unauthorized_ws_payload("not json"));
    }

    #[test]
    fn codex_cwd_translation_and_traversal_guard() {
        assert_eq!(
            protocol::translate_codex_cwd("awb://demo-ws", "/data/operators/alice/workspaces")
                .unwrap(),
            "/data/operators/alice/workspaces/demo-ws"
        );
        assert_eq!(
            protocol::translate_codex_cwd(
                "awb://demo-ws/src/app",
                "/data/operators/alice/workspaces/"
            )
            .unwrap(),
            "/data/operators/alice/workspaces/demo-ws/src/app"
        );
        assert_eq!(
            protocol::translate_codex_cwd("ssh://prod-box/srv/repo", "/ignored").unwrap(),
            "/srv/repo"
        );
        assert!(
            protocol::translate_codex_cwd("awb://demo-ws/../../etc", "/data/ws").is_err()
        );
        assert!(
            protocol::translate_codex_cwd("ssh://prod-box/srv/../etc", "/data/ws").is_err()
        );
        // Backslash traversal, UNC share, bad host, and traversal in workspace_root must be rejected
        assert!(protocol::translate_codex_cwd(r"awb://demo-ws/..\..\etc", "/data/ws").is_err());
        assert!(protocol::translate_codex_cwd(r"awb://demo-ws\..\..\etc", "/data/ws").is_err());
        assert!(protocol::translate_codex_cwd("//evil-host/share", "/data/ws").is_err());
        assert!(protocol::translate_codex_cwd("ssh://bad host/srv/repo", "/data/ws").is_err());
        assert!(protocol::translate_codex_cwd("awb://demo-ws", "/data/../etc").is_err());
        // Root `/` workspace_root is valid
        assert_eq!(
            protocol::translate_codex_cwd("awb://demo-ws", "/").unwrap(),
            "/demo-ws"
        );
    }

    #[test]
    fn mermaid_catches_parser_panic_and_enforces_size_limit() {
        // Known panic trigger in mermaid-rs-renderer 0.3.1 (`&trimmed[2..1]`) must return Err, not crash.
        let res = mermaid::render_svg("flowchart LR\n  A[/] --> B");
        assert!(res.is_err());
        // Oversized input (> 64 KiB) must be rejected cleanly.
        let huge = format!("flowchart LR\n  A[{}] --> B", "x".repeat(70_000));
        assert!(mermaid::render_svg(&huge).is_err());
        mermaid::clear_cache();
    }

    #[test]
    fn utf8_stream_decoder_reassembles_split_cjk_frames() {
        let mut dec = protocol::Utf8StreamDecoder::new();
        let text = "你好，Beatrice 中文流式输出🚀";
        let bytes = text.as_bytes();
        // Split right in the middle of a 3-byte Chinese character and 4-byte emoji
        let part1 = &bytes[..4];
        let part2 = &bytes[4..bytes.len() - 2];
        let part3 = &bytes[bytes.len() - 2..];
        let mut out = String::new();
        out.push_str(&dec.push(part1));
        out.push_str(&dec.push(part2));
        out.push_str(&dec.push(part3));
        out.push_str(&dec.flush());
        assert_eq!(out, text);
    }

    #[test]
    fn ndjson_and_jsonrpc_framing_roundtrip() {
        let req = protocol::build_jsonrpc_request(
            "req-1",
            "query/send",
            r#"{"sessionId":"s1","text":"hi"}"#,
        )
        .unwrap();
        assert!(req.ends_with('\n'));
        let mut buf = protocol::NdjsonLineBuffer::default();
        let half = req.len() / 2;
        assert!(buf.push(&req[..half]).is_empty());
        let lines = buf.push(&req[half..]);
        assert_eq!(lines.len(), 1);
        let parsed: serde_json::Value = serde_json::from_str(&lines[0]).unwrap();
        assert_eq!(parsed["method"], "query/send");
        assert_eq!(parsed["params"]["sessionId"], "s1");
    }

    #[test]
    fn term_control_frame_parsing() {
        let resize = protocol::build_term_resize_frame(120, 40);
        let val: serde_json::Value = serde_json::from_str(&resize).unwrap();
        assert_eq!(val["type"], "resize");
        assert_eq!(val["cols"], 120);
        assert_eq!(val["rows"], 40);

        assert_eq!(
            protocol::parse_term_control_frame(r#"{"type":"ready","pid":42}"#),
            Some(protocol::TermControlFrame::Ready { pid: 42 })
        );
        assert_eq!(
            protocol::parse_term_control_frame(r#"{"code":"auth_required","error":"expired"}"#),
            Some(protocol::TermControlFrame::Error {
                code: "node_unauthorized".to_owned(),
                message: "expired".to_owned(),
            })
        );
        assert_eq!(protocol::parse_term_control_frame("plain shell output"), None);
        // Arbitrary API JSON from shell stdout must not be misparsed as a terminal control frame
        assert_eq!(
            protocol::parse_term_control_frame(r#"{"error":"not found from curl"}"#),
            None
        );
        assert_eq!(
            protocol::parse_term_control_frame(r#"{"type":"exit","code":0}"#),
            Some(protocol::TermControlFrame::Exit {
                code: 0,
                reason: None,
            })
        );
    }

    #[test]
    fn sqlite_store_schema_and_crud_roundtrip() {
        let store = store::NativeStore::open(None).unwrap();
        assert_eq!(store.schema_version().unwrap(), "2");

        let ws = store::StoredWorkspace {
            owner: String::new(),
            id: "ws-1".to_owned(),
            name: "beatrice-demo".to_owned(),
            kind: "awb".to_owned(),
            root_uri: "awb://beatrice-demo".to_owned(),
            updated_at: 100,
        };
        store.upsert_workspace(&ws).unwrap();
        assert_eq!(store.list_workspaces().unwrap(), vec![ws]);

        let sess = store::StoredSession {
            owner: String::new(),
            id: "sess-1".to_owned(),
            workspace_id: "ws-1".to_owned(),
            title: "First Task".to_owned(),
            engine: "claude-code".to_owned(),
            model: "claude-sonnet-4-6".to_owned(),
            permission_mode: "default".to_owned(),
            updated_at: 200,
        };
        store.upsert_session(&sess).unwrap();
        assert_eq!(store.list_sessions().unwrap(), vec![sess]);

        let msg = store::StoredMessage {
            owner: String::new(),
            id: "m-1".to_owned(),
            session_id: "sess-1".to_owned(),
            role: "assistant".to_owned(),
            content: "Hello Beatrice".to_owned(),
            created_at: 201,
        };
        store.append_message(&msg).unwrap();
        assert_eq!(store.list_messages("sess-1").unwrap(), vec![msg]);

        store.set_preference("theme_id", "cindy-dark").unwrap();
        assert_eq!(
            store.get_preference("theme_id").unwrap().as_deref(),
            Some("cindy-dark")
        );

        store.delete_session("sess-1").unwrap();
        assert!(store.list_sessions().unwrap().is_empty());
        assert!(store.list_messages("sess-1").unwrap().is_empty());
    }

    #[test]
    fn sqlite_store_isolates_colliding_session_ids_across_owners() {
        let store = store::NativeStore::open(None).unwrap();
        let sess_a = store::StoredSession {
            owner: "https://cp.example.com::alice".to_owned(),
            id: "sess-default".to_owned(),
            workspace_id: "default".to_owned(),
            title: "Alice Secret".to_owned(),
            engine: "claude-code".to_owned(),
            model: "claude-sonnet-4-6".to_owned(),
            permission_mode: "plan".to_owned(),
            updated_at: 100,
        };
        let sess_b = store::StoredSession {
            owner: "https://cp.example.com::bob".to_owned(),
            id: "sess-default".to_owned(),
            workspace_id: "default".to_owned(),
            title: "Bob Private".to_owned(),
            engine: "codex".to_owned(),
            model: "gpt-5.4".to_owned(),
            permission_mode: "default".to_owned(),
            updated_at: 200,
        };
        let msg_a = store::StoredMessage {
            owner: sess_a.owner.clone(),
            id: "msg-1".to_owned(),
            session_id: "sess-default".to_owned(),
            role: "user".to_owned(),
            content: "Alice confidential message".to_owned(),
            created_at: 101,
        };
        let msg_b = store::StoredMessage {
            owner: sess_b.owner.clone(),
            id: "msg-1".to_owned(),
            session_id: "sess-default".to_owned(),
            role: "user".to_owned(),
            content: "Bob confidential message".to_owned(),
            created_at: 201,
        };

        store.upsert_session(&sess_a).unwrap();
        store.append_message(&msg_a).unwrap();
        store.upsert_session(&sess_b).unwrap();
        store.append_message(&msg_b).unwrap();

        // Deleting Bob's colliding session must NEVER delete Alice's session or messages
        store
            .delete_session_for_owner(&sess_b.owner, "sess-default")
            .unwrap();
        assert!(store.list_sessions_for_owner(&sess_b.owner).unwrap().is_empty());
        assert!(store
            .list_messages_for_owner(&sess_b.owner, "sess-default")
            .unwrap()
            .is_empty());

        assert_eq!(
            store.list_sessions_for_owner(&sess_a.owner).unwrap(),
            vec![sess_a.clone()]
        );
        assert_eq!(
            store
                .list_messages_for_owner(&sess_a.owner, "sess-default")
                .unwrap(),
            vec![msg_a]
        );
        // Legacy unscoped reads cannot see owner-scoped rows
        assert!(store.list_sessions().unwrap().is_empty());
        assert!(store.list_messages("sess-default").unwrap().is_empty());
    }

    #[test]
    fn sqlite_disk_file_reopen_preserves_owner_isolation_and_deletions() {
        let dir = std::env::temp_dir().join(format!(
            "beatrice_disk_iso_{}_{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let db_path = dir.join("isolated-beatrice.sqlite");
        let owner_a = "https://cp.local.invalid::alice-disk";
        let owner_b = "https://cp.local.invalid::bob-disk";

        // Handle 1 (Process 1): write colliding workspaces, sessions, Chinese UTF-8 messages, and prefs for A & B
        {
            let store = store::NativeStore::open(Some(&db_path)).unwrap();
            assert_eq!(store.schema_version().unwrap(), "2");
            for (owner, title, msg_text, ts) in [
                (owner_a, "Alice 项目对话", "Alice 机密中文记录🚀", 1000_i64),
                (owner_b, "Bob 独立对话", "Bob 机密中文记录✅", 2000_i64),
            ] {
                store
                    .upsert_workspace(&store::StoredWorkspace {
                        owner: owner.to_owned(),
                        id: "ws-shared".to_owned(),
                        name: format!("ws-{owner}"),
                        kind: "awb".to_owned(),
                        root_uri: "awb://ws-shared".to_owned(),
                        updated_at: ts,
                    })
                    .unwrap();
                store
                    .upsert_session(&store::StoredSession {
                        owner: owner.to_owned(),
                        id: "sess-shared".to_owned(),
                        workspace_id: "ws-shared".to_owned(),
                        title: title.to_owned(),
                        engine: "claude-code".to_owned(),
                        model: "claude-sonnet-4-6".to_owned(),
                        permission_mode: "default".to_owned(),
                        updated_at: ts,
                    })
                    .unwrap();
                store
                    .append_message(&store::StoredMessage {
                        owner: owner.to_owned(),
                        id: "msg-shared-1".to_owned(),
                        session_id: "sess-shared".to_owned(),
                        role: "user".to_owned(),
                        content: msg_text.to_owned(),
                        created_at: ts + 1,
                    })
                    .unwrap();
            }
            store.set_preference("theme_id", "cindy-dark").unwrap();
        }

        // Verify real SQLite file exists on disk with non-zero size
        let meta = std::fs::metadata(&db_path).unwrap();
        assert!(meta.len() > 0, "expected non-empty disk sqlite file");

        // Handle 2 (Process 2 reopen): verify A -> B -> A read isolation, then delete Bob's colliding session
        {
            let store = store::NativeStore::open(Some(&db_path)).unwrap();
            let sess_a = store.list_sessions_for_owner(owner_a).unwrap();
            let sess_b = store.list_sessions_for_owner(owner_b).unwrap();
            assert_eq!(sess_a.len(), 1);
            assert_eq!(sess_b.len(), 1);
            assert_eq!(sess_a[0].title, "Alice 项目对话");
            assert_eq!(sess_b[0].title, "Bob 独立对话");
            assert_eq!(
                store.list_messages_for_owner(owner_a, "sess-shared").unwrap()[0].content,
                "Alice 机密中文记录🚀"
            );
            assert_eq!(
                store.list_messages_for_owner(owner_b, "sess-shared").unwrap()[0].content,
                "Bob 机密中文记录✅"
            );
            assert_eq!(store.get_preference("theme_id").unwrap().as_deref(), Some("cindy-dark"));
            assert!(store.list_sessions().unwrap().is_empty());

            store.delete_session_for_owner(owner_b, "sess-shared").unwrap();
        }

        // Handle 3 (Process 3 reopen): verify Bob's deletion persisted and Alice's colliding session survived
        {
            let store = store::NativeStore::open(Some(&db_path)).unwrap();
            assert!(store.list_sessions_for_owner(owner_b).unwrap().is_empty());
            assert!(store.list_messages_for_owner(owner_b, "sess-shared").unwrap().is_empty());

            let sess_a = store.list_sessions_for_owner(owner_a).unwrap();
            let msgs_a = store.list_messages_for_owner(owner_a, "sess-shared").unwrap();
            assert_eq!(sess_a.len(), 1);
            assert_eq!(sess_a[0].title, "Alice 项目对话");
            assert_eq!(msgs_a.len(), 1);
            assert_eq!(msgs_a[0].content, "Alice 机密中文记录🚀");
        }

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn sqlite_store_migrates_v1_schema_preserving_rows() {
        let tmp = std::env::temp_dir().join(format!(
            "beatrice_v1_migrate_{}.sqlite",
            std::process::id()
        ));
        let _ = std::fs::remove_file(&tmp);
        {
            let conn = rusqlite::Connection::open(&tmp).unwrap();
            conn.execute_batch(
                r#"
                CREATE TABLE schema_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
                CREATE TABLE workspaces (id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, root_uri TEXT NOT NULL, updated_at INTEGER NOT NULL);
                CREATE TABLE sessions (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, title TEXT NOT NULL, engine TEXT NOT NULL, model TEXT NOT NULL, permission_mode TEXT NOT NULL, updated_at INTEGER NOT NULL);
                CREATE TABLE messages (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, created_at INTEGER NOT NULL);
                CREATE TABLE preferences (key TEXT PRIMARY KEY, value TEXT NOT NULL);
                INSERT INTO schema_meta VALUES ('version', '1');
                INSERT INTO workspaces VALUES ('ws-1', 'ws', 'awb', 'awb://ws', 10);
                INSERT INTO sessions VALUES ('s-old', 'ws-1', 'Old', 'claude-code', 'm', 'default', 20);
                INSERT INTO messages VALUES ('m-old', 's-old', 'user', 'Legacy hi', 21);
                "#,
            )
            .unwrap();
        }
        let store = store::NativeStore::open(Some(&tmp)).unwrap();
        assert_eq!(store.schema_version().unwrap(), "2");
        assert_eq!(store.list_sessions().unwrap().len(), 1);
        assert_eq!(store.list_messages("s-old").unwrap()[0].content, "Legacy hi");
        let _ = std::fs::remove_file(&tmp);
    }

    #[test]
    fn mermaid_renders_flowchart_svg() {
        let svg = mermaid::render_svg("flowchart LR\n  A[Control Plane] --> B[Node]\n  B --> C[Beatrice]")
            .unwrap();
        assert!(svg.contains("<svg"), "expected <svg in output, got: {svg}");
        assert!(svg.contains("</svg>"));
        let dark_svg = mermaid::render_svg_themed("graph LR\n  A[Electron] --> B[NSH]", true).unwrap();
        assert!(dark_svg.contains("#1f2020"), "expected dark mermaid theme fill, got: {dark_svg}");
        let uri = mermaid::svg_to_data_uri(&svg);
        assert!(uri.starts_with("data:image/svg+xml;charset=utf-8,"));
    }

    #[test]
    fn mermaid_fallback_svg_renders_nodes_and_edges_without_instant() {
        let svg = mermaid::render_fallback_svg(
            "flowchart LR\n  A[Beatrice NSH] --> B[Control Plane HTTP/SSE]\n  A --> C[Execution Node WS]",
        )
        .unwrap();
        assert!(svg.contains("<svg"), "expected <svg, got: {svg}");
        assert!(svg.contains("Beatrice NSH"));
        assert!(svg.contains("Control Plane HTTP/SSE"));
        assert!(svg.contains("Execution Node WS"));
        assert!(svg.contains("<line "), "expected arrow edge lines");
        assert!(svg.contains("</svg>"));
    }

    #[test]
    fn sqlite_store_batch_save_hydrate_and_prefs_roundtrip() {
        let store = store::NativeStore::open(None).unwrap();
        assert_eq!(store.schema_version().unwrap(), "2");

        let owner = "https://cp.test::alice";
        store
            .upsert_workspaces_batch(&[
                store::StoredWorkspace {
                    owner: owner.to_owned(),
                    id: "ws-1".to_owned(),
                    name: "Alpha".to_owned(),
                    kind: "awb".to_owned(),
                    root_uri: "awb://alpha".to_owned(),
                    updated_at: 100,
                },
                store::StoredWorkspace {
                    owner: owner.to_owned(),
                    id: "ws-2".to_owned(),
                    name: "Beta".to_owned(),
                    kind: "ssh".to_owned(),
                    root_uri: "ssh://host/beta".to_owned(),
                    updated_at: 200,
                },
            ])
            .unwrap();

        let batch1 = store::SessionBatchPayload {
            session: store::StoredSessionWithMeta {
                owner: owner.to_owned(),
                id: "s-1".to_owned(),
                workspace_id: "ws-1".to_owned(),
                title: "Batched".to_owned(),
                engine: "claude-code".to_owned(),
                model: "claude-sonnet-4-6".to_owned(),
                permission_mode: "default".to_owned(),
                updated_at: 300,
                meta_json: r#"{"pinned":true,"planModeEnabled":true}"#.to_owned(),
            },
            messages: vec![
                store::StoredMessageWithMeta {
                    owner: owner.to_owned(),
                    id: "m-2".to_owned(),
                    session_id: "s-1".to_owned(),
                    role: "assistant".to_owned(),
                    content: "Second (same ts)".to_owned(),
                    created_at: 1000,
                    meta_json: r#"{"thinking":"deep"}"#.to_owned(),
                    seq: 2,
                },
                store::StoredMessageWithMeta {
                    owner: owner.to_owned(),
                    id: "m-1".to_owned(),
                    session_id: "s-1".to_owned(),
                    role: "user".to_owned(),
                    content: "First (same ts)".to_owned(),
                    created_at: 1000,
                    meta_json: "{}".to_owned(),
                    seq: 1,
                },
                store::StoredMessageWithMeta {
                    owner: owner.to_owned(),
                    id: "m-stale".to_owned(),
                    session_id: "s-1".to_owned(),
                    role: "assistant".to_owned(),
                    content: "To be removed".to_owned(),
                    created_at: 1001,
                    meta_json: "{}".to_owned(),
                    seq: 3,
                },
            ],
            replace_messages: true,
            remove_ids: Vec::new(),
        };
        store.save_session_batch(&batch1).unwrap();

        // Replace messages removing m-stale while keeping m-1 and m-2 in seq order
        let mut batch2 = batch1.clone();
        batch2.messages.retain(|m| m.id != "m-stale");
        store.save_session_batch(&batch2).unwrap();

        let snap = store.hydrate_owner_snapshot(owner).unwrap();
        assert_eq!(snap.workspaces.len(), 2);
        assert_eq!(snap.sessions.len(), 1);
        assert_eq!(snap.sessions[0].meta_json, r#"{"pinned":true,"planModeEnabled":true}"#);
        let msgs = snap.messages_by_session.get("s-1").unwrap();
        assert_eq!(msgs.len(), 2);
        assert_eq!(msgs[0].id, "m-1");
        assert_eq!(msgs[1].id, "m-2");
        assert_eq!(msgs[1].meta_json, r#"{"thinking":"deep"}"#);

        store
            .set_preferences_batch(&[
                ("k1".to_owned(), "v1".to_owned()),
                ("k2".to_owned(), "v2".to_owned()),
            ])
            .unwrap();
        let prefs = store
            .get_preferences_batch(&["k1".to_owned(), "k2".to_owned(), "missing".to_owned()])
            .unwrap();
        assert_eq!(prefs.get("k1").map(String::as_str), Some("v1"));
        assert_eq!(prefs.get("k2").map(String::as_str), Some("v2"));
        assert!(!prefs.contains_key("missing"));
    }

    #[test]
    fn sqlite_store_upgrades_legacy_v2_without_meta_cols_and_keeps_version_2() {
        let tmp = std::env::temp_dir().join(format!(
            "beatrice_v2_ext_upgrade_{}.sqlite",
            std::process::id()
        ));
        let _ = std::fs::remove_file(&tmp);
        {
            let conn = rusqlite::Connection::open(&tmp).unwrap();
            conn.execute_batch(
                r#"
                CREATE TABLE schema_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
                CREATE TABLE preferences (key TEXT PRIMARY KEY, value TEXT NOT NULL);
                CREATE TABLE workspaces (owner TEXT NOT NULL DEFAULT '', id TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL, root_uri TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (owner, id));
                CREATE TABLE sessions (owner TEXT NOT NULL DEFAULT '', id TEXT NOT NULL, workspace_id TEXT NOT NULL, title TEXT NOT NULL, engine TEXT NOT NULL, model TEXT NOT NULL, permission_mode TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (owner, id));
                CREATE TABLE messages (owner TEXT NOT NULL DEFAULT '', id TEXT NOT NULL, session_id TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (owner, id));
                INSERT INTO schema_meta VALUES ('version', '2');
                INSERT INTO sessions VALUES ('u1', 's1', 'w1', 'Legacy v2', 'claude-code', 'm', 'default', 10);
                INSERT INTO messages VALUES ('u1', 'm1', 's1', 'user', 'hi', 11);
                "#,
            )
            .unwrap();
        }
        // First open upgrades in-place adding meta_json/seq while preserving version='2'
        let store1 = store::NativeStore::open(Some(&tmp)).unwrap();
        assert_eq!(store1.schema_version().unwrap(), "2");
        let snap1 = store1.hydrate_owner_snapshot("u1").unwrap();
        assert_eq!(snap1.sessions.len(), 1);
        assert_eq!(snap1.sessions[0].meta_json, "{}");
        assert_eq!(snap1.messages_by_session["s1"][0].content, "hi");
        drop(store1);

        // Second open hits fast read-only warm path
        let store2 = store::NativeStore::open(Some(&tmp)).unwrap();
        assert_eq!(store2.schema_version().unwrap(), "2");
        assert_eq!(store2.list_sessions_with_meta_for_owner("u1").unwrap().len(), 1);
        let _ = std::fs::remove_file(&tmp);
    }

    #[test]
    fn native_codec_base64_roundtrip() {
        let data: Vec<u8> = (0u8..=255u8).collect();
        let encoded = NativeCodec::base64_encode(data.clone());
        let decoded = NativeCodec::base64_decode(encoded).unwrap();
        assert_eq!(decoded, data);
        // Whitespace tolerance
        let decoded_ws = NativeCodec::base64_decode(" SGVs\nbG8= ".to_owned()).unwrap();
        assert_eq!(decoded_ws, b"Hello");
    }
}

