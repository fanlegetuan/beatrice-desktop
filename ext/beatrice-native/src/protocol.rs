use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Detects Beatrice node's post-accept 4401 / auth_required JSON payload.
pub fn is_unauthorized_ws_payload(raw: &str) -> bool {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || !trimmed.starts_with('{')
        || (!trimmed.contains("auth_required") && !trimmed.contains("unauthorized"))
    {
        return false;
    }
    let Ok(val) = serde_json::from_str::<Value>(trimmed) else {
        return false;
    };
    is_unauthorized_ws_value(&val)
}

fn is_unauthorized_ws_value(val: &Value) -> bool {
    let code = val.get("code").and_then(|v| v.as_str()).unwrap_or("");
    let error = val.get("error").and_then(|v| v.as_str()).unwrap_or("");
    code == "auth_required" || error == "unauthorized"
}

fn has_bad_path_chars(s: &str) -> bool {
    s.contains('\\') || s.bytes().any(|b| b < 0x20 || b == 0x7f)
}

fn has_traversal(segments: &[&str]) -> bool {
    segments
        .iter()
        .any(|s| *s == ".." || has_bad_path_chars(s))
}

/// Translates desktop `awb://<workspace>[/<rel>]` or `ssh://<host>/<abs-path>`
/// working directories into server absolute paths, rejecting path traversal,
/// backslashes, control characters, and UNC prefixes.
pub fn translate_codex_cwd(cwd: &str, workspace_root: &str) -> Result<String, String> {
    let trimmed = cwd.trim();
    if trimmed.is_empty() {
        return Err("cwd cannot be empty".to_owned());
    }
    if has_bad_path_chars(trimmed) {
        return Err("invalid characters in cwd".to_owned());
    }
    if let Some(rest) = trimmed.strip_prefix("awb://") {
        let parts: Vec<&str> = rest.split('/').filter(|s| !s.is_empty() && *s != ".").collect();
        if parts.is_empty() {
            return Err("awb:// workspace name is missing".to_owned());
        }
        if has_traversal(&parts) {
            return Err("path traversal is not allowed in awb:// cwd".to_owned());
        }
        let raw_root = workspace_root.trim();
        if raw_root.is_empty() || has_bad_path_chars(raw_root) {
            return Err("workspace_root is invalid".to_owned());
        }
        let root_parts: Vec<&str> = raw_root.split('/').filter(|s| !s.is_empty()).collect();
        if has_traversal(&root_parts) {
            return Err("path traversal is not allowed in workspace_root".to_owned());
        }
        let root = raw_root.trim_end_matches('/');
        if root.is_empty() {
            // `workspace_root == "/"` is valid root directory.
            return Ok(format!("/{}", parts.join("/")));
        }
        return Ok(format!("{root}/{}", parts.join("/")));
    }
    if let Some(rest) = trimmed.strip_prefix("ssh://") {
        let Some(slash_idx) = rest.find('/') else {
            return Err("ssh:// cwd missing remote path".to_owned());
        };
        let host = &rest[..slash_idx];
        if host.is_empty()
            || host
                .chars()
                .any(|c| c.is_whitespace() || c.is_control() || c == '\\')
        {
            return Err("ssh:// host is invalid".to_owned());
        }
        let path_part = &rest[slash_idx..];
        let parts: Vec<&str> = path_part.split('/').filter(|s| !s.is_empty() && *s != ".").collect();
        if has_traversal(&parts) {
            return Err("path traversal is not allowed in ssh:// cwd".to_owned());
        }
        if parts.is_empty() {
            return Ok("/".to_owned());
        }
        return Ok(format!("/{}", parts.join("/")));
    }
    if trimmed.starts_with('/') {
        if trimmed.starts_with("//") {
            return Err("UNC or double-slash paths are not allowed in cwd".to_owned());
        }
        let parts: Vec<&str> = trimmed.split('/').filter(|s| !s.is_empty()).collect();
        if has_traversal(&parts) {
            return Err("path traversal is not allowed in cwd".to_owned());
        }
        return Ok(trimmed.to_owned());
    }
    Err(format!("unsupported cwd scheme: {trimmed}"))
}

/// Incremental UTF-8 decoder that retains incomplete multi-byte CJK sequences
/// across WebSocket binary frames.
#[derive(Debug, Default)]
pub struct Utf8StreamDecoder {
    pending: Vec<u8>,
}

impl Utf8StreamDecoder {
    pub fn new() -> Self {
        Self { pending: Vec::new() }
    }

    pub fn push(&mut self, bytes: &[u8]) -> String {
        if bytes.is_empty() {
            return String::new();
        }
        self.pending.extend_from_slice(bytes);
        let mut out = String::new();
        let mut cursor = 0usize;
        while cursor < self.pending.len() {
            let slice = &self.pending[cursor..];
            match std::str::from_utf8(slice) {
                Ok(valid) => {
                    out.push_str(valid);
                    cursor = self.pending.len();
                    break;
                }
                Err(err) => {
                    let valid_up_to = err.valid_up_to();
                    if valid_up_to > 0 {
                        let valid_str = std::str::from_utf8(&slice[..valid_up_to])
                            .expect("valid_up_to guaranteed valid UTF-8");
                        out.push_str(valid_str);
                        cursor += valid_up_to;
                    }
                    match err.error_len() {
                        Some(bad_len) => {
                            out.push('\u{FFFD}');
                            cursor += bad_len;
                        }
                        None => {
                            break;
                        }
                    }
                }
            }
        }
        if cursor >= self.pending.len() {
            self.pending.clear();
        } else if cursor > 0 {
            self.pending.drain(..cursor);
        }
        out
    }

    pub fn flush(&mut self) -> String {
        if self.pending.is_empty() {
            return String::new();
        }
        let lossy = String::from_utf8_lossy(&self.pending).into_owned();
        self.pending.clear();
        lossy
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum TermControlFrame {
    Ready { pid: u32 },
    Exit { code: i32, reason: Option<String> },
    Error { code: String, message: String },
}

pub fn build_term_resize_frame(cols: u16, rows: u16) -> String {
    let safe_cols = cols.max(1);
    let safe_rows = rows.max(1);
    serde_json::json!({
        "type": "resize",
        "cols": safe_cols,
        "rows": safe_rows,
    })
    .to_string()
}

pub fn parse_term_control_frame(text: &str) -> Option<TermControlFrame> {
    let trimmed = text.trim();
    if !trimmed.starts_with('{') || !trimmed.ends_with('}') {
        return None;
    }
    let val: Value = serde_json::from_str(trimmed).ok()?;
    let obj = val.as_object()?;
    if is_unauthorized_ws_value(&val) {
        let err_msg = obj
            .get("error")
            .and_then(|v| v.as_str())
            .unwrap_or("unauthorized");
        return Some(TermControlFrame::Error {
            code: "node_unauthorized".to_owned(),
            message: err_msg.to_owned(),
        });
    }
    if let Some(frame_type) = obj.get("type").and_then(|v| v.as_str()) {
        return match frame_type {
            "ready" => {
                let pid = obj.get("pid").and_then(|v| v.as_u64())? as u32;
                Some(TermControlFrame::Ready { pid })
            }
            "exit" => {
                let code = obj.get("code").and_then(|v| v.as_i64())? as i32;
                let reason = obj
                    .get("reason")
                    .and_then(|v| v.as_str())
                    .filter(|s| !s.is_empty())
                    .map(str::to_owned);
                Some(TermControlFrame::Exit { code, reason })
            }
            "error" => {
                let message = obj
                    .get("error")
                    .or_else(|| obj.get("message"))
                    .and_then(|v| v.as_str())?
                    .to_owned();
                let code = obj
                    .get("code")
                    .and_then(|v| v.as_str())
                    .filter(|s| !s.is_empty())
                    .unwrap_or("term_error")
                    .to_owned();
                Some(TermControlFrame::Error { code, message })
            }
            _ => None,
        };
    }
    // Accept explicit node error envelopes carrying both string `code` and `error`
    // (avoid swallowing arbitrary PTY stdout JSON like `{"error":"..."}`).
    if let (Some(code), Some(err_msg)) = (
        obj.get("code").and_then(|v| v.as_str()).filter(|s| !s.is_empty()),
        obj.get("error").and_then(|v| v.as_str()),
    ) {
        return Some(TermControlFrame::Error {
            code: code.to_owned(),
            message: err_msg.to_owned(),
        });
    }
    None
}

pub fn build_jsonrpc_request(id: &str, method: &str, params_json: &str) -> Result<String, String> {
    let params: Value = if params_json.trim().is_empty() {
        Value::Object(Default::default())
    } else {
        serde_json::from_str(params_json).map_err(|e| format!("invalid params JSON: {e}"))?
    };
    let frame = serde_json::json!({
        "jsonrpc": "2.0",
        "id": id,
        "method": method,
        "params": params,
    });
    Ok(format!("{frame}\n"))
}

pub fn build_jsonrpc_response(id: &str, result_json: &str) -> Result<String, String> {
    let result: Value = if result_json.trim().is_empty() {
        Value::Null
    } else {
        serde_json::from_str(result_json).map_err(|e| format!("invalid result JSON: {e}"))?
    };
    let frame = serde_json::json!({
        "jsonrpc": "2.0",
        "id": id,
        "result": result,
    });
    Ok(format!("{frame}\n"))
}

#[derive(Debug, Default)]
pub struct NdjsonLineBuffer {
    buf: String,
}

impl NdjsonLineBuffer {
    pub fn push(&mut self, chunk: &str) -> Vec<String> {
        self.buf.push_str(chunk);
        let mut lines = Vec::new();
        let mut pos = 0usize;
        while let Some(rel) = self.buf[pos..].find('\n') {
            let end = pos + rel;
            let raw = self.buf[pos..end].trim_end_matches('\r');
            if !raw.trim().is_empty() {
                lines.push(raw.to_owned());
            }
            pos = end + 1;
        }
        if pos > 0 {
            if pos >= self.buf.len() {
                self.buf.clear();
            } else {
                self.buf.drain(..pos);
            }
        }
        lines
    }
}

/// Validates an IANA time zone identifier against the bundled tzdb (e.g. `"America/New_York"`).
pub fn is_time_zone(zone: &str) -> bool {
    zone.parse::<chrono_tz::Tz>().is_ok()
}

/// Returns the UTC offset in milliseconds of `zone` at epoch millisecond `at_ms`.
pub fn time_zone_offset_ms(zone: &str, at_ms: f64) -> Option<f64> {
    use chrono::{DateTime, Offset, TimeZone};
    if !at_ms.is_finite() {
        return None;
    }
    let tz: chrono_tz::Tz = zone.parse().ok()?;
    let utc = DateTime::from_timestamp_millis(at_ms.trunc() as i64)?;
    let local = tz.from_utc_datetime(&utc.naive_utc());
    Some((local.offset().fix().local_minus_utc() as f64) * 1000.0)
}

/// The zones one chooses from: named after a place, as `Intl.supportedValuesOf("timeZone")` lists them, without `Etc/`, `US/` and the like.
pub fn time_zones() -> Vec<String> {
    const REGIONS: [&str; 10] = [
        "Africa/", "America/", "Antarctica/", "Arctic/", "Asia/", "Atlantic/", "Australia/", "Europe/", "Indian/", "Pacific/",
    ];
    let mut names: Vec<String> = chrono_tz::TZ_VARIANTS
        .iter()
        .map(|zone| zone.name())
        .filter(|name| REGIONS.iter().any(|region| name.starts_with(region)))
        .map(str::to_owned)
        .collect();
    names.sort();
    names
}

/// Returns the host's local IANA time zone name when available.
pub fn local_time_zone() -> String {
    #[cfg(not(target_arch = "wasm32"))]
    {
        iana_time_zone::get_timezone().unwrap_or_default()
    }
    #[cfg(target_arch = "wasm32")]
    {
        String::new()
    }
}

#[cfg(test)]
mod timezone_tests {
    use super::*;

    #[test]
    fn iana_timezone_validation_and_dst_offsets() {
        assert!(is_time_zone("America/New_York"));
        assert!(is_time_zone("Asia/Shanghai"));
        let zones = time_zones();
        assert!(zones.contains(&"Asia/Shanghai".to_string()));
        assert!(zones.iter().all(|zone| is_time_zone(zone) && zone.contains('/')));
        assert!(is_time_zone("Asia/Kathmandu"));
        assert!(is_time_zone("Asia/Tokyo"));
        assert!(!is_time_zone("Mars/Base"));
        assert!(!is_time_zone("Nowhere"));
        assert!(!is_time_zone(""));

        // 2026-01-15T14:00:00Z -> EST (UTC-5)
        let winter_ms = 1_768_485_600_000.0;
        assert_eq!(time_zone_offset_ms("America/New_York", winter_ms), Some(-5.0 * 3_600_000.0));
        // 2026-07-15T13:00:00Z -> EDT (UTC-4)
        let summer_ms = 1_784_120_400_000.0;
        assert_eq!(time_zone_offset_ms("America/New_York", summer_ms), Some(-4.0 * 3_600_000.0));
        // Asia/Kathmandu -> UTC+5:45
        assert_eq!(
            time_zone_offset_ms("Asia/Kathmandu", winter_ms),
            Some((5.0 * 60.0 + 45.0) * 60_000.0)
        );
    }
}
