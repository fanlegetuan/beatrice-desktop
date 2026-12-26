//! Read-only local Claude Code (`~/.claude/projects`) and Codex (`~/.codex/sessions`)
//! session scanner, message extractor, and bounded local project file collector.
//! Mirrors upstream Electron `main/localDb/ipc/session-import.ts`,
//! `claude-local-sessions.ts`, and `codex-local-sessions.ts`.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ImportCandidate {
    pub key: String,
    pub source: String, // "claude" | "codex"
    pub id: String,
    pub title: String,
    pub cwd: String,
    pub updated_at: String,
    pub archived: bool,
    pub sidebar_bucket: String, // "project" | "dialogue"
    pub project_dir: Option<String>,
    pub source_file: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ScanSources {
    pub codex_homes: Vec<String>,
    pub claude_roots: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ScanRejected {
    pub codex: usize,
    pub claude: usize,
    pub existing: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SessionImportScanResult {
    pub sources: ScanSources,
    pub candidates: Vec<ImportCandidate>,
    pub rejected: ScanRejected,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ExtractedSessionMessage {
    pub role: String, // "user" | "assistant"
    pub content: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LocalSessionPayload {
    pub source: String,
    pub source_file: String,
    pub raw_jsonl: String,
    pub messages: Vec<ExtractedSessionMessage>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CollectedProjectFile {
    pub rel_path: String,
    pub data_b64: String,
    pub size: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CollectedProjectFilesResult {
    pub uploadable: bool,
    pub dir_name: String,
    pub files: Vec<CollectedProjectFile>,
    pub skipped_count: usize,
    pub truncated: bool,
}

#[cfg(not(target_arch = "wasm32"))]
mod native {
    use super::*;
    use serde_json::Value;
    use std::collections::HashMap;
    use std::fs::{self, File};
    use std::io::{BufRead, BufReader, Read};
    use std::path::{Path, PathBuf};
    use std::time::{SystemTime, UNIX_EPOCH};

    const MAX_SESSIONS_PER_ROOT: usize = 1000;
    const SCAN_SUMMARY_MAX_BYTES: usize = 384 * 1024;
    const SCAN_SUMMARY_MAX_LINES: usize = 400;
    const MAX_TRANSCRIPT_BYTES: usize = 25 * 1024 * 1024;
    const MAX_PROJECT_FILES: usize = 400;
    const MAX_PROJECT_FILE_BYTES: u64 = 5 * 1024 * 1024;
    const MAX_PROJECT_TOTAL_BYTES: usize = 32 * 1024 * 1024;

    const IGNORED_DIRS: &[&str] = &[
        ".git",
        "node_modules",
        "target",
        "dist",
        "build",
        ".next",
        ".nuxt",
        ".venv",
        "venv",
        "__pycache__",
        ".cache",
        ".nsh",
        "out",
        ".turbo",
    ];

    fn user_home_dir() -> Option<PathBuf> {
        if let Ok(home) = std::env::var("HOME") {
            let trimmed = home.trim();
            if !trimmed.is_empty() {
                return Some(PathBuf::from(trimmed));
            }
        }
        if let Ok(profile) = std::env::var("USERPROFILE") {
            let trimmed = profile.trim();
            if !trimmed.is_empty() {
                return Some(PathBuf::from(trimmed));
            }
        }
        None
    }

    fn system_time_to_iso(t: SystemTime) -> String {
        let secs = t
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);
        unix_secs_to_iso(secs)
    }

    fn unix_secs_to_iso(secs: i64) -> String {
        // Howard Hinnant civil-from-days algorithm (UTC, zero external crate needed)
        let days = secs.div_euclid(86_400);
        let rem = secs.rem_euclid(86_400);
        let hour = rem / 3600;
        let min = (rem % 3600) / 60;
        let sec = rem % 60;
        let z = days + 719_468;
        let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
        let doe = (z - era * 146_097) as u64;
        let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
        let y = (yoe as i64) + era * 400;
        let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
        let mp = (5 * doy + 2) / 153;
        let d = doy - (153 * mp + 2) / 5 + 1;
        let m = if mp < 10 { mp + 3 } else { mp - 9 };
        let year = if m <= 2 { y + 1 } else { y };
        format!("{year:04}-{m:02}-{d:02}T{hour:02}:{min:02}:{sec:02}.000Z")
    }

    fn parse_timestamp_ms(val: Option<&Value>, fallback_ms: i64) -> i64 {
        if let Some(v) = val {
            if let Some(n) = v.as_i64() {
                return if n > 10_000_000_000 { n } else { n * 1000 };
            }
            if let Some(s) = v.as_str() {
                if let Some(ms) = parse_iso_to_ms(s) {
                    return ms;
                }
            }
        }
        fallback_ms
    }

    fn parse_iso_to_ms(s: &str) -> Option<i64> {
        let bytes = s.as_bytes();
        if bytes.len() < 19 || bytes[4] != b'-' || bytes[7] != b'-' {
            return None;
        }
        let year: i64 = s.get(0..4)?.parse().ok()?;
        let month: i64 = s.get(5..7)?.parse().ok()?;
        let day: i64 = s.get(8..10)?.parse().ok()?;
        let hour: i64 = s.get(11..13)?.parse().ok()?;
        let min: i64 = s.get(14..16)?.parse().ok()?;
        let sec: i64 = s.get(17..19)?.parse().ok()?;
        if !(1..=12).contains(&month) || !(1..=31).contains(&day) {
            return None;
        }
        let y = if month <= 2 { year - 1 } else { year };
        let era = if y >= 0 { y } else { y - 399 } / 400;
        let yoe = (y - era * 400) as u64;
        let m_adj = if month > 2 { month - 3 } else { month + 9 } as u64;
        let doy = (153 * m_adj + 2) / 5 + (day as u64) - 1;
        let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
        let days = era * 146_097 + (doe as i64) - 719_468;
        let secs = days * 86_400 + hour * 3600 + min * 60 + sec;
        Some(secs * 1000)
    }

    fn strip_xml_blocks(input: &str) -> String {
        let mut s = input.to_string();
        for tag in [
            "ide_opened_file",
            "ide_selection",
            "system-reminder",
            "local-command-caveat",
            "command-name",
            "command-message",
            "command-args",
            "local-command-stdout",
            "environment_context",
        ] {
            let open = format!("<{tag}>");
            let close = format!("</{tag}>");
            while let Some(start) = s.find(&open) {
                if let Some(end_rel) = s[start..].find(&close) {
                    let end = start + end_rel + close.len();
                    s.replace_range(start..end, "");
                } else {
                    break;
                }
            }
        }
        s
    }

    fn clean_title_text(raw: &str) -> String {
        let stripped = strip_xml_blocks(raw);
        let collapsed = stripped
            .lines()
            .map(str::trim)
            .filter(|l| !l.is_empty())
            .collect::<Vec<_>>()
            .join(" ");
        let trimmed = collapsed.trim();
        if trimmed.chars().count() > 120 {
            trimmed.chars().take(120).collect::<String>()
        } else {
            trimmed.to_string()
        }
    }

    fn extract_text_from_content(val: &Value) -> String {
        if let Some(s) = val.as_str() {
            return s.to_string();
        }
        if let Some(arr) = val.as_array() {
            let mut parts = Vec::new();
            for item in arr {
                if let Some(t) = item.as_str() {
                    if !t.trim().is_empty() {
                        parts.push(t.to_string());
                    }
                    continue;
                }
                let kind = item.get("type").and_then(Value::as_str).unwrap_or("");
                if matches!(kind, "text" | "input_text" | "output_text") {
                    if let Some(t) = item.get("text").and_then(Value::as_str) {
                        if !t.trim().is_empty() {
                            parts.push(t.to_string());
                        }
                    }
                }
            }
            return parts.join("\n");
        }
        String::new()
    }

    fn normalize_cwd(raw: &str) -> String {
        let t = raw.trim();
        if t.is_empty() {
            return String::new();
        }
        t.trim_end_matches(['/', '\\']).to_string()
    }

    fn is_dialogue_cwd(cwd: &str) -> bool {
        if cwd.trim().is_empty() {
            return true;
        }
        let lower = cwd.to_lowercase();
        lower.contains("dialogue-workspace")
            || lower.contains("chat-workspace")
            || lower.ends_with("/default")
            || lower.ends_with("\\default")
    }

    fn is_home_or_root_dir(dir: &Path) -> bool {
        if dir.parent().is_none() {
            return true;
        }
        if let Some(home) = user_home_dir() {
            if let (Ok(a), Ok(b)) = (fs::canonicalize(dir), fs::canonicalize(&home)) {
                if a == b {
                    return true;
                }
            } else if dir.to_string_lossy().eq_ignore_ascii_case(&home.to_string_lossy()) {
                return true;
            }
        }
        false
    }

    fn scan_claude_root(root: &Path, out: &mut Vec<ImportCandidate>) -> usize {
        let mut rejected = 0usize;
        let Ok(project_dirs) = fs::read_dir(root) else {
            return 0;
        };
        let mut files: Vec<(PathBuf, SystemTime)> = Vec::new();
        for entry in project_dirs.flatten() {
            let path = entry.path();
            if !path.is_dir() {
                continue;
            }
            let Ok(inner) = fs::read_dir(&path) else {
                continue;
            };
            for file_entry in inner.flatten() {
                let fp = file_entry.path();
                if !fp.is_file() {
                    continue;
                }
                if fp.extension().and_then(|e| e.to_str()) != Some("jsonl") {
                    continue;
                }
                let mtime = file_entry
                    .metadata()
                    .and_then(|m| m.modified())
                    .unwrap_or(UNIX_EPOCH);
                files.push((fp, mtime));
            }
        }
        files.sort_by(|a, b| b.1.cmp(&a.1));

        let mut accepted = 0usize;
        for (fp, mtime) in files {
            if accepted >= MAX_SESSIONS_PER_ROOT {
                break;
            }
            match read_claude_candidate(&fp, mtime) {
                Some(cand) => {
                    accepted += 1;
                    out.push(cand);
                }
                None => rejected += 1,
            }
        }
        rejected
    }

    fn read_claude_candidate(path: &Path, mtime: SystemTime) -> Option<ImportCandidate> {
        let file = File::open(path).ok()?;
        let limited = file.take(SCAN_SUMMARY_MAX_BYTES as u64);
        let reader = BufReader::new(limited);

        let stem = path.file_stem()?.to_string_lossy().to_string();
        if stem.is_empty() || stem.starts_with("agent-") {
            return None;
        }
        let mut session_id = stem;
        let mut cwd = String::new();
        let mut title = String::new();
        let mut custom_title = String::new();
        let mut saw_user_or_assistant = false;

        for (line_idx, line_res) in reader.lines().enumerate() {
            if line_idx >= SCAN_SUMMARY_MAX_LINES && !title.is_empty() {
                break;
            }
            let Ok(line) = line_res else { break };
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            let Ok(obj) = serde_json::from_str::<Value>(trimmed) else {
                continue;
            };
            if obj.get("isSidechain").and_then(Value::as_bool) == Some(true) {
                return None;
            }
            if let Some(sid) = obj.get("sessionId").and_then(Value::as_str) {
                if !sid.trim().is_empty() {
                    session_id = sid.trim().to_string();
                }
            }
            if cwd.is_empty() {
                if let Some(c) = obj.get("cwd").and_then(Value::as_str) {
                    cwd = normalize_cwd(c);
                }
            }
            let typ = obj.get("type").and_then(Value::as_str).unwrap_or("");
            if typ == "custom-title" {
                if let Some(ct) = obj.get("customTitle").and_then(Value::as_str) {
                    let clean = clean_title_text(ct);
                    if !clean.is_empty() {
                        custom_title = clean;
                    }
                }
                continue;
            }
            if typ == "user" || typ == "assistant" {
                if obj.get("isMeta").and_then(Value::as_bool) == Some(true) {
                    continue;
                }
                if let Some(msg) = obj.get("message") {
                    if let Some(content) = msg.get("content") {
                        let txt = extract_text_from_content(content);
                        let clean = clean_title_text(&txt);
                        if !clean.is_empty() {
                            saw_user_or_assistant = true;
                            if typ == "user" && title.is_empty() {
                                title = clean;
                            }
                        }
                    }
                }
            }
        }

        if !saw_user_or_assistant {
            return None;
        }
        let final_title = if !custom_title.is_empty() {
            custom_title
        } else {
            title
        };
        let is_dialogue = is_dialogue_cwd(&cwd);
        let project_dir = if is_dialogue { None } else { Some(cwd.clone()) };
        Some(ImportCandidate {
            key: format!("claude:{session_id}"),
            source: "claude".to_string(),
            id: session_id,
            title: final_title,
            cwd,
            updated_at: system_time_to_iso(mtime),
            archived: false,
            sidebar_bucket: if is_dialogue {
                "dialogue".to_string()
            } else {
                "project".to_string()
            },
            project_dir,
            source_file: path.to_string_lossy().to_string(),
        })
    }

    fn read_codex_session_index(codex_home: &Path) -> HashMap<String, String> {
        let mut map = HashMap::new();
        let idx_path = codex_home.join("session_index.jsonl");
        let Ok(file) = File::open(idx_path) else {
            return map;
        };
        for line in BufReader::new(file).lines().flatten() {
            let Ok(obj) = serde_json::from_str::<Value>(line.trim()) else {
                continue;
            };
            let id = obj.get("id").and_then(Value::as_str).unwrap_or("").trim();
            let name = obj
                .get("thread_name")
                .or_else(|| obj.get("title"))
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim();
            if !id.is_empty() && !name.is_empty() {
                map.insert(id.to_string(), clean_title_text(name));
            }
        }
        map
    }

    fn collect_jsonl_recursive(dir: &Path, out: &mut Vec<(PathBuf, SystemTime)>, depth: usize) {
        if depth > 6 {
            return;
        }
        let Ok(entries) = fs::read_dir(dir) else {
            return;
        };
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_dir() {
                collect_jsonl_recursive(&p, out, depth + 1);
            } else if p.is_file() && p.extension().and_then(|e| e.to_str()) == Some("jsonl") {
                let mtime = entry
                    .metadata()
                    .and_then(|m| m.modified())
                    .unwrap_or(UNIX_EPOCH);
                out.push((p, mtime));
            }
        }
    }

    fn read_codex_candidate(
        path: &Path,
        mtime: SystemTime,
        archived: bool,
        titles_index: &HashMap<String, String>,
    ) -> Option<ImportCandidate> {
        let file_name = path.file_name()?.to_string_lossy().to_string();
        if !file_name.starts_with("rollout-") || !file_name.ends_with(".jsonl") {
            return None;
        }
        let file = File::open(path).ok()?;
        let limited = file.take(SCAN_SUMMARY_MAX_BYTES as u64);
        let reader = BufReader::new(limited);

        let mut thread_id = String::new();
        let mut cwd = String::new();
        let mut title = String::new();
        let mut saw_content = false;

        for (line_idx, line_res) in reader.lines().enumerate() {
            if line_idx >= SCAN_SUMMARY_MAX_LINES && !title.is_empty() && !thread_id.is_empty() {
                break;
            }
            let Ok(line) = line_res else { break };
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            let Ok(obj) = serde_json::from_str::<Value>(trimmed) else {
                continue;
            };
            let typ = obj.get("type").and_then(Value::as_str).unwrap_or("");
            let payload = obj.get("payload");
            if typ == "session_meta" {
                if let Some(p) = payload {
                    if let Some(src) = p.get("source") {
                        let is_subagent = src.is_object()
                            || src
                                .as_str()
                                .map(|s| {
                                    let l = s.to_lowercase();
                                    l.contains("subagent") || l == "exec"
                                })
                                .unwrap_or(false);
                        if is_subagent {
                            return None;
                        }
                    }
                    if let Some(id) = p.get("id").and_then(Value::as_str) {
                        if !id.trim().is_empty() {
                            thread_id = id.trim().to_string();
                        }
                    }
                    if let Some(c) = p.get("cwd").and_then(Value::as_str) {
                        cwd = normalize_cwd(c);
                    }
                }
                continue;
            }
            if typ == "event_msg" {
                if let Some(p) = payload {
                    let pt = p.get("type").and_then(Value::as_str).unwrap_or("");
                    if pt == "user_message" {
                        if let Some(m) = p.get("message").and_then(Value::as_str) {
                            let clean = clean_title_text(m);
                            if !clean.is_empty() {
                                saw_content = true;
                                if title.is_empty() {
                                    title = clean;
                                }
                            }
                        }
                    } else if pt == "agent_message" {
                        if let Some(m) = p.get("message").and_then(Value::as_str) {
                            if !m.trim().is_empty() {
                                saw_content = true;
                            }
                        }
                    }
                }
                continue;
            }
            if typ == "response_item" {
                if let Some(p) = payload {
                    let role = p.get("role").and_then(Value::as_str).unwrap_or("");
                    if role == "user" || role == "assistant" {
                        if let Some(content) = p.get("content") {
                            let txt = extract_text_from_content(content);
                            let clean = clean_title_text(&txt);
                            if !clean.is_empty() {
                                saw_content = true;
                                if role == "user" && title.is_empty() {
                                    title = clean;
                                }
                            }
                        }
                    }
                }
            }
        }

        if thread_id.is_empty() || !saw_content {
            return None;
        }
        if let Some(indexed) = titles_index.get(&thread_id) {
            if !indexed.is_empty() {
                title = indexed.clone();
            }
        }
        let is_dialogue = is_dialogue_cwd(&cwd);
        let project_dir = if is_dialogue { None } else { Some(cwd.clone()) };
        Some(ImportCandidate {
            key: format!("codex:{thread_id}"),
            source: "codex".to_string(),
            id: thread_id,
            title,
            cwd,
            updated_at: system_time_to_iso(mtime),
            archived,
            sidebar_bucket: if is_dialogue {
                "dialogue".to_string()
            } else {
                "project".to_string()
            },
            project_dir,
            source_file: path.to_string_lossy().to_string(),
        })
    }

    fn scan_codex_home(home: &Path, by_id: &mut HashMap<String, ImportCandidate>) -> usize {
        let mut rejected = 0usize;
        let titles_index = read_codex_session_index(home);
        let mut accepted = 0usize;

        for (subdir, archived) in [("sessions", false), ("archived_sessions", true)] {
            let root = home.join(subdir);
            if !root.is_dir() {
                continue;
            }
            let mut files = Vec::new();
            collect_jsonl_recursive(&root, &mut files, 0);
            files.sort_by(|a, b| b.1.cmp(&a.1));
            for (fp, mtime) in files {
                if accepted >= MAX_SESSIONS_PER_ROOT {
                    break;
                }
                match read_codex_candidate(&fp, mtime, archived, &titles_index) {
                    Some(cand) => {
                        accepted += 1;
                        if let Some(existing) = by_id.get(&cand.id).cloned() {
                            let winner = if existing.updated_at < cand.updated_at {
                                cand
                            } else {
                                existing.clone()
                            };
                            let sticky_archived = existing.archived || archived;
                            by_id.insert(
                                winner.id.clone(),
                                ImportCandidate {
                                    archived: sticky_archived,
                                    ..winner
                                },
                            );
                        } else {
                            by_id.insert(cand.id.clone(), cand);
                        }
                    }
                    None => rejected += 1,
                }
            }
        }
        rejected
    }

    pub fn scan_local_sessions_from_roots(
        claude_roots: &[PathBuf],
        codex_homes: &[PathBuf],
    ) -> SessionImportScanResult {
        let mut sources = ScanSources::default();
        let mut candidates = Vec::new();
        let mut rejected = ScanRejected::default();

        for root in claude_roots {
            if root.is_dir() {
                sources.claude_roots.push(root.to_string_lossy().to_string());
                rejected.claude += scan_claude_root(root, &mut candidates);
            }
        }

        let mut codex_by_id: HashMap<String, ImportCandidate> = HashMap::new();
        for home in codex_homes {
            if home.is_dir() {
                sources.codex_homes.push(home.to_string_lossy().to_string());
                rejected.codex += scan_codex_home(home, &mut codex_by_id);
            }
        }
        candidates.extend(codex_by_id.into_values());
        candidates.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));

        SessionImportScanResult {
            sources,
            candidates,
            rejected,
        }
    }

    pub fn scan_local_sessions() -> Result<SessionImportScanResult, String> {
        let mut claude_roots = Vec::new();
        let mut codex_homes = Vec::new();

        if let Some(home) = user_home_dir() {
            let claude_default = home.join(".claude").join("projects");
            if claude_default.is_dir() {
                claude_roots.push(claude_default);
            }
            let codex_default = home.join(".codex");
            if codex_default.is_dir() {
                codex_homes.push(codex_default);
            }
        }
        if let Ok(env_codex) = std::env::var("CODEX_HOME") {
            let p = PathBuf::from(env_codex.trim());
            if p.is_dir() && !codex_homes.contains(&p) {
                codex_homes.push(p);
            }
        }
        Ok(scan_local_sessions_from_roots(&claude_roots, &codex_homes))
    }

    fn allowed_session_roots(source: &str) -> Vec<PathBuf> {
        let mut roots = Vec::new();
        if let Some(home) = user_home_dir() {
            if source == "claude" {
                roots.push(home.join(".claude").join("projects"));
            } else {
                roots.push(home.join(".codex").join("sessions"));
                roots.push(home.join(".codex").join("archived_sessions"));
            }
        }
        if source != "claude"
            && let Ok(env_codex) = std::env::var("CODEX_HOME")
        {
            let trimmed = env_codex.trim();
            if !trimmed.is_empty() {
                let p = PathBuf::from(trimmed);
                roots.push(p.join("sessions"));
                roots.push(p.join("archived_sessions"));
            }
        }
        roots
            .into_iter()
            .filter_map(|r| fs::canonicalize(&r).ok())
            .collect()
    }

    pub fn read_local_session_payload_within(
        source: &str,
        source_file: &str,
        allowed_roots: &[PathBuf],
    ) -> Result<LocalSessionPayload, String> {
        let path = Path::new(source_file);
        let canonical =
            fs::canonicalize(path).map_err(|e| format!("failed to resolve session file: {e}"))?;
        if !allowed_roots.iter().any(|root| canonical.starts_with(root)) {
            return Err("session path is outside allowed local session directories".to_string());
        }
        let meta = fs::metadata(&canonical)
            .map_err(|e| format!("failed to stat session file: {e}"))?;
        if !meta.is_file() {
            return Err("session path is not a regular file".to_string());
        }
        if meta.len() as usize > MAX_TRANSCRIPT_BYTES {
            return Err(format!(
                "session transcript exceeds {} MiB limit",
                MAX_TRANSCRIPT_BYTES / (1024 * 1024)
            ));
        }
        let raw_jsonl = fs::read_to_string(&canonical)
            .map_err(|e| format!("failed to read session file: {e}"))?;
        let base_ms = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);

        let mut messages = Vec::new();
        for (idx, line) in raw_jsonl.lines().enumerate() {
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            let Ok(obj) = serde_json::from_str::<Value>(trimmed) else {
                continue;
            };
            let fallback_ts = base_ms + (idx as i64);
            let ts = parse_timestamp_ms(obj.get("timestamp"), fallback_ts);

            if source == "claude" {
                let typ = obj.get("type").and_then(Value::as_str).unwrap_or("");
                if (typ == "user" || typ == "assistant")
                    && obj.get("isMeta").and_then(Value::as_bool) != Some(true)
                {
                    if let Some(content) = obj.get("message").and_then(|m| m.get("content")) {
                        let txt = extract_text_from_content(content);
                        let cleaned = if typ == "user" {
                            strip_xml_blocks(&txt).trim().to_string()
                        } else {
                            txt.trim().to_string()
                        };
                        if !cleaned.is_empty() {
                            messages.push(ExtractedSessionMessage {
                                role: typ.to_string(),
                                content: cleaned,
                                created_at: ts,
                            });
                        }
                    }
                }
            } else {
                let typ = obj.get("type").and_then(Value::as_str).unwrap_or("");
                let payload = obj.get("payload");
                if typ == "event_msg" {
                    if let Some(p) = payload {
                        let pt = p.get("type").and_then(Value::as_str).unwrap_or("");
                        if pt == "user_message" || pt == "agent_message" {
                            if let Some(m) = p.get("message").and_then(Value::as_str) {
                                let cleaned = strip_xml_blocks(m).trim().to_string();
                                if !cleaned.is_empty() {
                                    let role = if pt == "user_message" {
                                        "user"
                                    } else {
                                        "assistant"
                                    };
                                    messages.push(ExtractedSessionMessage {
                                        role: role.to_string(),
                                        content: cleaned,
                                        created_at: ts,
                                    });
                                }
                            }
                        }
                    }
                } else if typ == "response_item" {
                    if let Some(p) = payload {
                        let role = p.get("role").and_then(Value::as_str).unwrap_or("");
                        if role == "user" || role == "assistant" {
                            if let Some(content) = p.get("content") {
                                let txt = extract_text_from_content(content);
                                let cleaned = if role == "user" {
                                    strip_xml_blocks(&txt).trim().to_string()
                                } else {
                                    txt.trim().to_string()
                                };
                                if !cleaned.is_empty() {
                                    let dup = messages.last().map_or(false, |prev| {
                                        prev.role == role && prev.content == cleaned
                                    });
                                    if !dup {
                                        messages.push(ExtractedSessionMessage {
                                            role: role.to_string(),
                                            content: cleaned,
                                            created_at: ts,
                                        });
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        Ok(LocalSessionPayload {
            source: source.to_string(),
            source_file: source_file.to_string(),
            raw_jsonl,
            messages,
        })
    }

    pub fn read_local_session_payload(
        source: &str,
        source_file: &str,
    ) -> Result<LocalSessionPayload, String> {
        read_local_session_payload_within(source, source_file, &allowed_session_roots(source))
    }

    fn encode_base64(bytes: &[u8]) -> String {
        use base64::Engine as _;
        base64::engine::general_purpose::STANDARD.encode(bytes)
    }

    pub fn collect_local_project_files(dir_path: &str) -> Result<CollectedProjectFilesResult, String> {
        let root = Path::new(dir_path);
        let meta = match fs::metadata(root) {
            Ok(m) if m.is_dir() => m,
            _ => {
                return Ok(CollectedProjectFilesResult {
                    uploadable: false,
                    dir_name: String::new(),
                    files: Vec::new(),
                    skipped_count: 0,
                    truncated: false,
                });
            }
        };
        let _ = meta;
        if is_home_or_root_dir(root) {
            return Ok(CollectedProjectFilesResult {
                uploadable: false,
                dir_name: String::new(),
                files: Vec::new(),
                skipped_count: 0,
                truncated: false,
            });
        }
        let dir_name = root
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| "imported-project".to_string());

        let mut files = Vec::new();
        let mut total_bytes = 0usize;
        let mut skipped_count = 0usize;
        let mut truncated = false;
        let mut stack: Vec<(PathBuf, String)> = vec![(root.to_path_buf(), String::new())];

        while let Some((cur_dir, prefix)) = stack.pop() {
            let Ok(entries) = fs::read_dir(&cur_dir) else {
                continue;
            };
            for entry in entries.flatten() {
                let Ok(ft) = entry.file_type() else { continue };
                if ft.is_symlink() {
                    skipped_count += 1;
                    continue;
                }
                let name = entry.file_name().to_string_lossy().to_string();
                if ft.is_dir() {
                    if IGNORED_DIRS.contains(&name.as_str()) {
                        skipped_count += 1;
                        continue;
                    }
                    let next_prefix = if prefix.is_empty() {
                        name
                    } else {
                        format!("{prefix}/{name}")
                    };
                    stack.push((entry.path(), next_prefix));
                } else if ft.is_file() {
                    if files.len() >= MAX_PROJECT_FILES {
                        truncated = true;
                        break;
                    }
                    let Ok(m) = entry.metadata() else {
                        skipped_count += 1;
                        continue;
                    };
                    if m.len() > MAX_PROJECT_FILE_BYTES {
                        skipped_count += 1;
                        continue;
                    }
                    if total_bytes + (m.len() as usize) > MAX_PROJECT_TOTAL_BYTES {
                        truncated = true;
                        break;
                    }
                    let Ok(bytes) = fs::read(entry.path()) else {
                        skipped_count += 1;
                        continue;
                    };
                    let rel_path = if prefix.is_empty() {
                        name
                    } else {
                        format!("{prefix}/{name}")
                    };
                    total_bytes += bytes.len();
                    files.push(CollectedProjectFile {
                        rel_path,
                        data_b64: encode_base64(&bytes),
                        size: bytes.len(),
                    });
                }
            }
            if truncated {
                break;
            }
        }

        Ok(CollectedProjectFilesResult {
            uploadable: !files.is_empty(),
            dir_name,
            files,
            skipped_count,
            truncated,
        })
    }
}

#[cfg(target_arch = "wasm32")]
mod native {
    use super::*;

    pub fn scan_local_sessions() -> Result<SessionImportScanResult, String> {
        Ok(SessionImportScanResult::default())
    }

    pub fn read_local_session_payload(
        source: &str,
        source_file: &str,
    ) -> Result<LocalSessionPayload, String> {
        Ok(LocalSessionPayload {
            source: source.to_string(),
            source_file: source_file.to_string(),
            raw_jsonl: String::new(),
            messages: Vec::new(),
        })
    }

    pub fn collect_local_project_files(
        _dir_path: &str,
    ) -> Result<CollectedProjectFilesResult, String> {
        Ok(CollectedProjectFilesResult {
            uploadable: false,
            dir_name: String::new(),
            files: Vec::new(),
            skipped_count: 0,
            truncated: false,
        })
    }
}

pub use native::{collect_local_project_files, read_local_session_payload, scan_local_sessions};

#[cfg(all(test, not(target_arch = "wasm32")))]
mod tests {
    use super::*;
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_dir(label: &str) -> std::path::PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("beatrice-session-import-{label}-{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn scans_claude_and_codex_with_sticky_archive_and_filters_internal() {
        let root = make_temp_dir("scan");
        let claude_proj = root.join("claude").join("-tmp-demo-app");
        fs::create_dir_all(&claude_proj).unwrap();

        let claude_valid = claude_proj.join("sess-c1.jsonl");
        fs::write(
            &claude_valid,
            concat!(
                r#"{"type":"user","sessionId":"sess-c1","cwd":"/tmp/demo-app","message":{"content":"<ide_opened_file>foo</ide_opened_file>\nBuild login page"}}"#,
                "\n",
                r#"{"type":"assistant","sessionId":"sess-c1","message":{"content":[{"type":"text","text":"Sure, let's build it."}]}}"#,
                "\n",
                r#"{"type":"custom-title","customTitle":"Login Feature"}"#,
                "\n"
            ),
        )
        .unwrap();

        let claude_sidechain = claude_proj.join("sess-side.jsonl");
        fs::write(
            &claude_sidechain,
            r#"{"type":"user","isSidechain":true,"sessionId":"sess-side","cwd":"/tmp/demo-app","message":{"content":"internal"}}"#,
        )
        .unwrap();

        let codex_home = root.join("codex");
        let codex_sessions = codex_home.join("sessions/2026/12/20");
        let codex_archived = codex_home.join("archived_sessions");
        fs::create_dir_all(&codex_sessions).unwrap();
        fs::create_dir_all(&codex_archived).unwrap();

        let rollout_name = "rollout-2026-12-20T10-00-00-019abcde-1111-2222-3333-444455556666.jsonl";
        let rollout_body = concat!(
            r#"{"type":"session_meta","payload":{"id":"019abcde-1111-2222-3333-444455556666","cwd":"/tmp/codex-repo","source":"cli"}}"#,
            "\n",
            r#"{"type":"event_msg","payload":{"type":"user_message","message":"Fix flaky test"}}"#,
            "\n",
            r#"{"type":"event_msg","payload":{"type":"agent_message","message":"Investigating now"}}"#,
            "\n"
        );
        fs::write(codex_sessions.join(rollout_name), rollout_body).unwrap();
        fs::write(codex_archived.join(rollout_name), rollout_body).unwrap();

        let subagent_rollout = codex_sessions.join("rollout-2026-12-20T11-00-00-sub.jsonl");
        fs::write(
            &subagent_rollout,
            r#"{"type":"session_meta","payload":{"id":"sub-1","cwd":"/tmp/codex-repo","source":{"subagent":"review"}}}"#,
        )
        .unwrap();

        let result = native::scan_local_sessions_from_roots(
            &[root.join("claude")],
            &[codex_home.clone()],
        );
        assert_eq!(result.rejected.claude, 1);
        assert_eq!(result.rejected.codex, 1);
        assert_eq!(result.candidates.len(), 2);

        let claude = result.candidates.iter().find(|c| c.source == "claude").unwrap();
        assert_eq!(claude.id, "sess-c1");
        assert_eq!(claude.title, "Login Feature");
        assert_eq!(claude.sidebar_bucket, "project");
        assert_eq!(claude.project_dir.as_deref(), Some("/tmp/demo-app"));

        let codex = result.candidates.iter().find(|c| c.source == "codex").unwrap();
        assert_eq!(codex.id, "019abcde-1111-2222-3333-444455556666");
        assert_eq!(codex.title, "Fix flaky test");
        assert!(codex.archived, "sticky archived must win across active + archived copies");

        let allowed_claude = vec![fs::canonicalize(root.join("claude")).unwrap()];
        let payload = native::read_local_session_payload_within(
            "claude",
            &claude.source_file,
            &allowed_claude,
        )
        .unwrap();
        assert_eq!(payload.messages.len(), 2);
        assert_eq!(payload.messages[0].role, "user");
        assert_eq!(payload.messages[0].content, "Build login page");
        assert_eq!(payload.messages[1].role, "assistant");

        // Arbitrary file outside allowed session directories must be refused.
        let outside = root.join("secret.jsonl");
        fs::write(&outside, r#"{"type":"user","message":{"content":"secret"}}"#).unwrap();
        assert!(
            native::read_local_session_payload_within(
                "claude",
                outside.to_str().unwrap(),
                &allowed_claude,
            )
            .is_err()
        );

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn collects_local_project_files_ignoring_git_and_node_modules() {
        let root = make_temp_dir("proj");
        fs::create_dir_all(root.join(".git")).unwrap();
        fs::create_dir_all(root.join("node_modules/pkg")).unwrap();
        fs::create_dir_all(root.join("src")).unwrap();
        fs::write(root.join(".git/HEAD"), "ref: refs/heads/main").unwrap();
        fs::write(root.join("node_modules/pkg/index.js"), "module.exports = 1").unwrap();
        fs::write(root.join("README.md"), "# Hello").unwrap();
        fs::write(root.join("src/app.ts"), "export const x = 1;").unwrap();

        let collected = collect_local_project_files(root.to_str().unwrap()).unwrap();
        assert!(collected.uploadable);
        assert_eq!(collected.files.len(), 2);
        let rels: Vec<&str> = collected.files.iter().map(|f| f.rel_path.as_str()).collect();
        assert!(rels.contains(&"README.md"));
        assert!(rels.contains(&"src/app.ts"));
        assert!(collected.skipped_count >= 2);

        let _ = fs::remove_dir_all(&root);
    }
}
