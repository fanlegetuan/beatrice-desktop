//! A browser has no commands and files of the computer to work on: what `host.rs` offers, without doing it.

use std::time::Duration;

const NONE: &str = "not available in a browser";

pub fn call(_session: &str, _tool: &str, _input: &str) -> String {
    format!(r#"{{"ok":false,"errorCode":"INTERNAL","data":{{"hint":"{NONE}"}}}}"#)
}

pub fn read_bytes(_path: &str, _max_bytes: u64) -> Result<Vec<u8>, String> {
    Err(NONE.into())
}

pub fn write_blocked(_session: &str, _path: &str) -> Result<Option<String>, String> {
    Err(NONE.into())
}

pub fn write_bytes(_session: &str, _path: &str, _bytes: &[u8]) -> Result<(), String> {
    Err(NONE.into())
}

pub fn program_push(
    _session: &str,
    _server: &str,
    _launch: &str,
    _line: &str,
) -> Result<(), String> {
    Err(NONE.into())
}

pub fn program_pull(
    _session: &str,
    _server: &str,
    _launch: &str,
    _wait: Duration,
) -> Result<String, String> {
    Err(NONE.into())
}

pub fn close(_session: &str) {}

pub fn find_program(_name: &str, _places: &[String]) -> Option<String> {
    None
}

pub fn idle_seconds() -> Option<f64> {
    None
}

pub fn open_web_view_port() -> Option<u32> {
    None
}

pub fn expand_path(_place: &str) -> Option<String> {
    None
}

pub fn open_folder(_place: &str) -> Result<(), String> {
    Err(NONE.into())
}
