//! Work on the user's own computer for an agent that runs on the server: commands, files and searches, and programs
//! the user configured as MCP servers.
//!
//! Every conversation has its own [`Session`]: a shell that stays open, so that `cd` and variables last from one command
//! to the next, and what it has read, so that it never overwrites a file it does not know.
//!
//! Upstream: `mcp-integrations/{host-exec,host-shell,host-search,hostOutputAccumulator,customMcpStream}.ts`.

use std::collections::{HashMap, VecDeque};
use std::ffi::OsString;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicU32, AtomicU64, Ordering};
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel};
use std::sync::{Arc, Condvar, LazyLock, Mutex, MutexGuard, OnceLock};
use std::thread;
use std::time::{Duration, Instant, UNIX_EPOCH};

use base64::Engine as _;
use serde::Deserialize;
use serde_json::{Value, json};

const DEFAULT_TIMEOUT: Duration = Duration::from_secs(60);
const MAX_TIMEOUT: Duration = Duration::from_secs(540);
/// A shell nobody uses is closed after this time.
const IDLE: Duration = Duration::from_secs(5 * 60);
/// What is kept of one stream; beyond it the start and the end remain.
const MAX_OUTPUT_BYTES: usize = 8 * 1024 * 1024;
const WINDOW_BYTES: usize = 512 * 1024;
/// Bounded stdout queue for detached/MCP child programs (prevents OOM when stdout is unread, e.g. Chrome).
const MAX_PROGRAM_QUEUE_LINES: usize = 2_048;
const MAX_PROGRAM_QUEUE_BYTES: usize = 8 * 1024 * 1024;
const MAX_PROGRAM_LINE_BYTES: usize = 4 * 1024 * 1024;
/// What the agent gets of a stream or a file, in characters.
const ANSWER_CHARS: usize = 32_000;
const ANSWER_TAIL_CHARS: usize = 8_000;
const MAX_READ_BYTES: u64 = 50 * 1024 * 1024;
const MAX_GREP_BYTES: u64 = 4 * 1024 * 1024;
const MAX_VISITED: usize = 200_000;
const MAX_DEPTH: usize = 12;
const IGNORED_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    "__pycache__",
    ".cache",
    ".vscode",
    ".idea",
    "coverage",
    ".sivi",
    ".cursor",
    "build",
    "dist",
    "out",
    ".next",
    ".turbo",
    "target",
    ".venv",
    "venv",
];

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

// ---------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------

/// Programs on Windows write UTF-8 or the system's own encoding; Chinese systems use GB18030.
fn decode(bytes: &[u8]) -> String {
    match std::str::from_utf8(bytes) {
        Ok(text) => text.to_owned(),
        Err(_) if cfg!(windows) => encoding_rs::GB18030.decode(bytes).0.into_owned(),
        Err(_) => String::from_utf8_lossy(bytes).into_owned(),
    }
}

/// Keeps the start and the end: errors are mostly at the end.
fn shorten(text: String) -> (String, bool) {
    let count = text.chars().count();
    if count <= ANSWER_CHARS {
        return (text, false);
    }
    let head: String = text
        .chars()
        .take(ANSWER_CHARS - ANSWER_TAIL_CHARS)
        .collect();
    let tail: String = text.chars().skip(count - ANSWER_TAIL_CHARS).collect();
    let left_out = count - ANSWER_CHARS;
    (
        format!("{head}\n...[truncated {left_out} chars]...\n{tail}"),
        true,
    )
}

/// Collects a stream without growing beyond its limit.
#[derive(Default)]
struct Output {
    head: Vec<u8>,
    tail: VecDeque<u8>,
    total: usize,
    cut: bool,
}

impl Output {
    fn push(&mut self, bytes: &[u8]) {
        self.push_within(bytes, MAX_OUTPUT_BYTES, WINDOW_BYTES);
    }

    fn push_within(&mut self, bytes: &[u8], limit: usize, window: usize) {
        self.total += bytes.len();
        if !self.cut {
            self.head.extend_from_slice(bytes);
            if self.head.len() <= limit {
                return;
            }
            self.cut = true;
            let start = self.head.len() - window;
            self.tail = self.head[start..].iter().copied().collect();
            self.head.truncate(window);
            return;
        }
        self.tail.extend(bytes);
        let extra = self.tail.len().saturating_sub(window);
        self.tail.drain(..extra);
    }

    fn text(self) -> (String, bool) {
        if !self.cut {
            return shorten(decode(&self.head));
        }
        // Characters cut in two at the edges of the gap are left out.
        let mut head = self.head;
        while !head.is_empty() && std::str::from_utf8(&head).is_err_and(|e| e.error_len().is_none())
        {
            head.pop();
        }
        let tail: Vec<u8> = self
            .tail
            .into_iter()
            .skip_while(|byte| byte & 0xc0 == 0x80)
            .collect();
        let text = format!(
            "{}\n...[output truncated]...\n{}",
            decode(&head),
            decode(&tail)
        );
        (shorten(text).0, true)
    }
}

// ---------------------------------------------------------------------------
// Shells
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, PartialEq, Eq)]
enum Family {
    PowerShell,
    Posix,
}

struct Shell {
    file: OsString,
    name: &'static str,
}

fn in_path(name: &str) -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    std::env::split_paths(&path)
        .map(|dir| dir.join(name))
        .find(|file| file.is_file())
}

/// PowerShell 7, else the one that comes with Windows; `sh` elsewhere.
fn resident_shell() -> Option<(Shell, Family)> {
    if !cfg!(windows) {
        let shell = Shell {
            file: "/bin/sh".into(),
            name: "sh",
        };
        return Some((shell, Family::Posix));
    }
    let found = [("pwsh.exe", "pwsh"), ("powershell.exe", "powershell")]
        .into_iter()
        .find_map(|(file, name)| in_path(file).map(|path| (path, name)));
    let (file, name) = found.or_else(|| {
        let root = std::env::var_os("SystemRoot")?;
        let file =
            PathBuf::from(root).join("System32\\WindowsPowerShell\\v1.0\\powershell.exe");
        file.is_file().then_some((file, "powershell"))
    })?;
    let shell = Shell {
        file: file.into_os_string(),
        name,
    };
    Some((shell, Family::PowerShell))
}

/// Only `git.exe` is in the PATH; `bash.exe` lies in another folder of Git.
fn git_bash() -> Option<PathBuf> {
    if !cfg!(windows) {
        let bash = PathBuf::from("/bin/bash");
        return bash.is_file().then_some(bash);
    }
    let beside_git = in_path("git.exe")
        .and_then(|git| git.parent().and_then(Path::parent).map(Path::to_path_buf));
    let installed = [
        ("ProgramFiles", "Git"),
        ("ProgramFiles(x86)", "Git"),
        ("LOCALAPPDATA", "Programs\\Git"),
    ]
    .into_iter()
    .filter_map(|(variable, dir)| Some(PathBuf::from(std::env::var_os(variable)?).join(dir)));
    beside_git
        .into_iter()
        .chain(installed)
        .map(|dir| dir.join("bin\\bash.exe"))
        .find(|bash| bash.is_file())
}

/// The whole environment of the app; Python writes UTF-8.
fn command(file: impl AsRef<std::ffi::OsStr>) -> Command {
    let mut command = Command::new(file);
    for (name, value) in [("PYTHONUTF8", "1"), ("PYTHONIOENCODING", "utf-8")] {
        if std::env::var_os(name).is_none() {
            command.env(name, value);
        }
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        // A group of its own, so that all of it can be ended.
        command.process_group(0);
    }
    command
}

/// Ends the program and everything it started: what hangs is mostly a program in the shell.
fn kill_tree(pid: u32) {
    #[cfg(windows)]
    {
        let _ = command("taskkill")
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
    #[cfg(unix)]
    {
        // SAFETY: a signal to the group this process made for the child.
        unsafe {
            libc::kill(-(pid as i32), libc::SIGKILL);
        }
    }
}

fn end(mut child: Child) {
    kill_tree(child.id());
    let _ = child.kill();
    let _ = child.wait();
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Stream {
    Out,
    Err,
}

enum Piece {
    Bytes(Stream, Vec<u8>),
    End,
}

fn forward(mut from: impl Read + Send + 'static, stream: Stream, to: Sender<Piece>) {
    thread::spawn(move || {
        let mut buffer = [0u8; 16 * 1024];
        loop {
            match from.read(&mut buffer) {
                Ok(0) | Err(_) => break,
                Ok(count) => {
                    if to
                        .send(Piece::Bytes(stream, buffer[..count].to_vec()))
                        .is_err()
                    {
                        return;
                    }
                }
            }
        }
        let _ = to.send(Piece::End);
    });
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Exec {
    command: String,
    cwd: Option<String>,
    timeout_ms: Option<u64>,
    input: Option<String>,
    shell: Option<String>,
    #[serde(default)]
    detached: bool,
}

impl Exec {
    fn timeout(&self) -> Duration {
        self.timeout_ms
            .map_or(DEFAULT_TIMEOUT, Duration::from_millis)
            .clamp(Duration::from_millis(1), MAX_TIMEOUT)
    }

    fn cwd(&self) -> Option<&str> {
        self.cwd
            .as_deref()
            .map(str::trim)
            .filter(|dir| !dir.is_empty())
    }
}

struct Ran {
    out: Output,
    err: Output,
    code: Option<i32>,
    timed_out: bool,
}

/// PowerShell reports 0 or 1 only, unless the code of the last program is passed on.
fn powershell_once(command: &str) -> String {
    format!(
        "[Console]::OutputEncoding=[Text.Encoding]::UTF8; $global:LASTEXITCODE=0; {command}; exit $LASTEXITCODE"
    )
}

fn once_command(request: &Exec) -> Result<(Command, &'static str), String> {
    let (mut run, name) = if request.shell.as_deref() == Some("gitbash") {
        let bash = git_bash().ok_or("Git Bash is not installed on the host machine")?;
        let mut run = command(bash);
        run.args(["-c", &request.command]);
        (run, "gitbash")
    } else if let Some((shell, family)) = resident_shell() {
        let mut run = command(&shell.file);
        match family {
            Family::PowerShell => run.args([
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                &powershell_once(&request.command),
            ]),
            Family::Posix => run.args(["-c", &request.command]),
        };
        (run, shell.name)
    } else {
        let mut run =
            command(std::env::var_os("COMSPEC").unwrap_or_else(|| OsString::from("cmd.exe")));
        run.args(["/d", "/s", "/c"]);
        let line = format!("chcp 65001>nul & {}", request.command);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            run.raw_arg(format!("\"{line}\""));
        }
        #[cfg(not(windows))]
        run.arg(line);
        (run, "cmd")
    };
    if let Some(dir) = request.cwd() {
        run.current_dir(dir);
    }
    Ok((run, name))
}

/// A program of its own for one command.
fn run_once(request: &Exec) -> Result<(Ran, &'static str), String> {
    let (mut run, name) = once_command(request)?;
    let mut child = run
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| error.to_string())?;
    let deadline = Instant::now() + request.timeout();
    let (send, pieces) = channel();
    if let Some(out) = child.stdout.take() {
        forward(out, Stream::Out, send.clone());
    }
    if let Some(err) = child.stderr.take() {
        forward(err, Stream::Err, send);
    }
    if let Some(mut stdin) = child.stdin.take() {
        let input = request.input.clone().unwrap_or_default();
        thread::spawn(move || {
            let _ = stdin.write_all(input.as_bytes());
        });
    }
    let mut ran = Ran {
        out: Output::default(),
        err: Output::default(),
        code: None,
        timed_out: false,
    };
    loop {
        match pieces.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
            Ok(Piece::Bytes(Stream::Out, bytes)) => ran.out.push(&bytes),
            Ok(Piece::Bytes(Stream::Err, bytes)) => ran.err.push(&bytes),
            Ok(Piece::End) => {}
            Err(RecvTimeoutError::Disconnected) => break,
            Err(RecvTimeoutError::Timeout) => {
                ran.timed_out = true;
                end(child);
                return Ok((ran, name));
            }
        }
    }
    ran.code = child.wait().ok().and_then(|status| status.code());
    Ok((ran, name))
}

/// Goes on after the app has quit, which a command that restarts the app needs.
fn run_detached(request: &Exec) -> Result<Value, String> {
    let (mut run, name) = once_command(request)?;
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        run.creation_flags(CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP);
    }
    let child = run
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|error| error.to_string())?;
    let pid = child.id();
    // Collected when it ends, so that no dead entry stays behind.
    thread::spawn(move || {
        let mut child = child;
        let _ = child.wait();
    });
    Ok(
        json!({ "stdout": "", "stderr": "", "exitCode": null, "shell": name, "pid": pid, "detached": true }),
    )
}

/// Splits a stream at the line that marks the end of a command.
struct Framer {
    marker: Vec<u8>,
    held: Vec<u8>,
    /// After the marker: the exit code up to the end of the line.
    after: Option<Vec<u8>>,
    done: bool,
}

impl Framer {
    fn new(marker: &str) -> Self {
        Self {
            marker: marker.as_bytes().to_vec(),
            held: Vec::new(),
            after: None,
            done: false,
        }
    }

    fn push(&mut self, bytes: &[u8], output: &mut Output) {
        if self.done {
            return;
        }
        if let Some(after) = &mut self.after {
            after.extend_from_slice(bytes);
        } else {
            self.held.extend_from_slice(bytes);
            let found = self
                .held
                .windows(self.marker.len())
                .position(|window| window == self.marker);
            if let Some(at) = found {
                let after = self.held.split_off(at + self.marker.len());
                self.held.truncate(at);
                // The line break before the marker is ours.
                if self.held.last() == Some(&b'\n') {
                    self.held.pop();
                    if self.held.last() == Some(&b'\r') {
                        self.held.pop();
                    }
                }
                output.push(&self.held);
                self.held.clear();
                self.after = Some(after);
            } else {
                // The marker, or the break before it, may have begun.
                let keep = self.marker.len() + 2;
                if self.held.len() > keep {
                    let rest = self.held.split_off(self.held.len() - keep);
                    output.push(&self.held);
                    self.held = rest;
                }
            }
        }
        self.done = self
            .after
            .as_ref()
            .is_some_and(|after| after.contains(&b'\n'));
    }

    fn code(&self) -> Option<i32> {
        let after = self.after.as_ref()?;
        std::str::from_utf8(after)
            .ok()?
            .lines()
            .next()?
            .trim()
            .parse()
            .ok()
    }
}

static MARKERS: AtomicU64 = AtomicU64::new(1);

fn new_marker() -> String {
    let since = std::time::SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |time| time.as_nanos());
    let count = MARKERS.fetch_add(1, Ordering::Relaxed);
    format!("__beatrice_{since:x}_{count:x}__")
}

struct Resident {
    child: Child,
    stdin: ChildStdin,
    pieces: Receiver<Piece>,
    /// Where the last command that named a folder wanted to be.
    cwd: Option<String>,
}

enum ShellEnd {
    TimedOut,
    Left,
}

impl Resident {
    fn start(shell: &Shell, family: Family) -> Result<Self, String> {
        let mut run = command(&shell.file);
        if family == Family::PowerShell {
            run.args(["-NoProfile", "-NonInteractive", "-Command", "-"]);
        }
        let mut child = run
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|error| error.to_string())?;
        let (send, pieces) = channel();
        let (Some(stdin), Some(out), Some(err)) =
            (child.stdin.take(), child.stdout.take(), child.stderr.take())
        else {
            return Err("the shell has no streams".into());
        };
        forward(out, Stream::Out, send.clone());
        forward(err, Stream::Err, send);
        let mut resident = Self {
            child,
            stdin,
            pieces,
            cwd: None,
        };
        if family == Family::PowerShell {
            let _ = resident.stdin.write_all(b"[Console]::OutputEncoding = [Text.Encoding]::UTF8; $OutputEncoding = [Text.Encoding]::UTF8\n");
        }
        // What the shell says as it starts must not become the output of the first command.
        let first = if family == Family::PowerShell {
            "$null"
        } else {
            ":"
        };
        match resident.run(family, first, None, None, Duration::from_secs(20)) {
            Ok(_) => Ok(resident),
            Err(_) => {
                end(resident.child);
                Err("the host shell did not start".into())
            }
        }
    }

    fn payload(
        &self,
        family: Family,
        marker: &str,
        line: &str,
        cwd: Option<&str>,
        input: Option<&str>,
    ) -> (String, Option<String>) {
        let goes_to = cwd.filter(|dir| self.cwd.as_deref() != Some(*dir));
        let target_dir = goes_to.map(str::to_owned);
        if family == Family::PowerShell {
            // `-Command -` runs its input line by line, so everything has to be on one line.
            let encode = |text: &str| base64::engine::general_purpose::STANDARD.encode(text);
            let mut parts = Vec::new();
            parts.push("$global:LASTEXITCODE = 0".into());
            let from = |text: &str| {
                format!(
                    "[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String(\"{}\"))",
                    encode(text)
                )
            };
            let mut body_steps = Vec::new();
            if let Some(dir) = goes_to {
                parts.push(format!("$__bea_dir = {}", from(dir)));
                body_steps.push("Set-Location -LiteralPath $__bea_dir -ErrorAction Stop".to_owned());
            }
            parts.push(format!("$__bea_src = {}", from(line)));
            let run = match input {
                None => "Invoke-Expression $__bea_src".to_owned(),
                Some(text) => {
                    parts.push(format!("$__bea_in = {}", from(text)));
                    "$__bea_in | & ([ScriptBlock]::Create($__bea_src))".to_owned()
                }
            };
            body_steps.push(run);
            parts.push(format!(
                "try {{ {} }} catch {{ [Console]::Error.WriteLine($_.Exception.Message); $global:LASTEXITCODE = 1 }}",
                body_steps.join("; ")
            ));
            parts.push(
                "$__bea_rc = $(if ($null -eq $LASTEXITCODE) { 0 } else { $LASTEXITCODE })".into(),
            );
            parts.push("[Console]::Out.WriteLine(\"\")".into());
            parts.push(format!(
                "[Console]::Out.WriteLine(\"{marker}\" + $__bea_rc)"
            ));
            parts.push("[Console]::Error.WriteLine(\"\")".into());
            parts.push(format!("[Console]::Error.WriteLine(\"{marker}\")"));
            return (format!("{}\n", parts.join("; ")), target_dir);
        }
        let mut text = String::new();
        if let Some(dir) = goes_to {
            text.push_str(&format!("if cd -- '{}'; then\n", dir.replace('\'', "'\\''")));
        }
        // A group, not a shell of its own: `cd` and variables stay.
        text.push_str(&format!("{{\n{line}\n"));
        match input {
            None => text.push_str("} < /dev/null\n"),
            Some(input) => {
                let input = input.strip_suffix('\n').unwrap_or(input);
                text.push_str(&format!(
                    "}} <<'{marker}_stdin'\n{input}\n{marker}_stdin\n"
                ));
            }
        }
        if goes_to.is_some() {
            text.push_str("__bea_rc=$?\nelse\n__bea_rc=$?\nfi\n");
        } else {
            text.push_str("__bea_rc=$?\n");
        }
        text.push_str(&format!(
            "printf '\\n%s%s\\n' '{marker}' \"$__bea_rc\"\nprintf '\\n%s\\n' '{marker}' >&2\n"
        ));
        (text, target_dir)
    }

    fn run(
        &mut self,
        family: Family,
        line: &str,
        cwd: Option<&str>,
        input: Option<&str>,
        timeout: Duration,
    ) -> Result<Ran, ShellEnd> {
        let marker = new_marker();
        let (payload, target_dir) = self.payload(family, &marker, line, cwd, input);
        let deadline = Instant::now() + timeout;
        self.stdin
            .write_all(payload.as_bytes())
            .and_then(|()| self.stdin.flush())
            .map_err(|_| ShellEnd::Left)?;
        let (mut out, mut err) = (Output::default(), Output::default());
        let (mut out_end, mut err_end) = (Framer::new(&marker), Framer::new(&marker));
        while !(out_end.done && err_end.done) {
            match self
                .pieces
                .recv_timeout(deadline.saturating_duration_since(Instant::now()))
            {
                Ok(Piece::Bytes(Stream::Out, bytes)) => out_end.push(&bytes, &mut out),
                Ok(Piece::Bytes(Stream::Err, bytes)) => err_end.push(&bytes, &mut err),
                Ok(Piece::End) | Err(RecvTimeoutError::Disconnected) => {
                    return Err(ShellEnd::Left);
                }
                Err(RecvTimeoutError::Timeout) => return Err(ShellEnd::TimedOut),
            }
        }
        let code = out_end.code();
        if let Some(dir) = target_dir {
            if code == Some(0) {
                self.cwd = Some(dir);
            } else {
                // Directory change or command failed; force re-cd on the next call instead of assuming success.
                self.cwd = None;
            }
        }
        Ok(Ran {
            out,
            err,
            code,
            timed_out: false,
        })
    }
}

#[derive(Default)]
struct ShellSlot {
    open: Option<Resident>,
    /// One was open before; what it remembered is gone when another one starts.
    used: bool,
    turn: u64,
}

const RESET_NOTICE: &str = "这条命令跑在新开的外壳里(上一个已被回收:空闲超时、命令超时或外壳自己退出),之前的 cd、设的变量、激活的环境都已失效。";

fn answer(ran: Ran, shell: &str) -> Value {
    let (out, out_cut) = ran.out.text();
    let (err, err_cut) = ran.err.text();
    let mut value =
        json!({ "shell": shell, "stdout": out, "stderr": err, "exitCode": ran.code });
    if out_cut || err_cut {
        value["truncated"] = json!(true);
    }
    value
}

fn timed_out(resident: bool, partial: Value) -> Failure {
    let hint = if resident {
        "命令超时被终止,常驻外壳随之重置:之前的 cd、设的变量已失效。"
    } else {
        "命令超时被终止。已拿到的输出见 stdout / stderr。"
    };
    Failure {
        code: "EXEC_TIMEOUT",
        hint: hint.into(),
        data: partial,
    }
}

fn exec(session: &Arc<Session>, request: Exec) -> Result<Value, Failure> {
    if let Some(dir) = request.cwd()
        && dir.bytes().any(|b| b == b'\r' || b == b'\n' || b == 0)
    {
        return Err("cwd must not contain newlines or NUL bytes".to_owned().into());
    }
    if request.detached {
        return Ok(run_detached(&request)?);
    }
    let resident = resident_shell().filter(|_| request.shell.as_deref() != Some("gitbash"));
    let Some((shell, family)) = resident else {
        let (ran, name) = run_once(&request)?;
        let late = ran.timed_out;
        let value = answer(ran, name);
        return if late {
            Err(timed_out(false, value))
        } else {
            Ok(value)
        };
    };
    // One command at a time, in the order they came.
    let mut slot = lock(&session.shell);
    let reset = slot.open.is_none() && slot.used;
    if slot.open.is_none() {
        let started = Resident::start(&shell, family)?;
        session.active_pid.store(started.child.id(), Ordering::Release);
        slot.open = Some(started);
        slot.used = true;
    }
    slot.turn += 1;
    let turn = slot.turn;
    let Some(open) = slot.open.as_mut() else {
        return Err("the host shell did not start".to_owned().into());
    };
    let ran = open.run(
        family,
        &request.command,
        request.cwd(),
        request.input.as_deref(),
        request.timeout(),
    );
    match ran {
        Ok(ran) => {
            close_when_idle(session, turn);
            let mut value = answer(ran, shell.name);
            if reset {
                value["shellReset"] = json!(true);
                value["notice"] = json!(RESET_NOTICE);
            }
            Ok(value)
        }
        Err(why) => {
            session.active_pid.store(0, Ordering::Release);
            if let Some(open) = slot.open.take() {
                end(open.child);
            }
            let partial =
                json!({ "shell": shell.name, "stdout": "", "stderr": "", "exitCode": null });
            match why {
                ShellEnd::TimedOut => Err(timed_out(true, partial)),
                ShellEnd::Left => Ok(json!({
                    "shell": shell.name,
                    "stdout": "",
                    "stderr": "the host shell exited before the command finished (a bare `exit` in the command will do this). A fresh shell opens on the next call; its working directory and exported variables are gone.",
                    "exitCode": null,
                })),
            }
        }
    }
}

fn close_when_idle(session: &Arc<Session>, turn: u64) {
    use std::sync::Weak;

    struct ReaperState {
        active: bool,
        entries: Vec<(Weak<Session>, u64, Instant)>,
    }

    static REAPER: OnceLock<Mutex<ReaperState>> = OnceLock::new();
    let state = REAPER.get_or_init(|| {
        Mutex::new(ReaperState {
            active: false,
            entries: Vec::new(),
        })
    });
    let deadline = Instant::now() + IDLE;

    let should_spawn = {
        let mut guard = lock(state);
        let session_ptr = Arc::as_ptr(session);
        if let Some(existing) = guard.entries.iter_mut().find(|(w, _, _)| w.as_ptr() == session_ptr) {
            existing.1 = turn;
            existing.2 = deadline;
        } else {
            guard.entries.push((Arc::downgrade(session), turn, deadline));
        }
        if guard.active {
            false
        } else {
            guard.active = true;
            true
        }
    };

    if !should_spawn {
        return;
    }

    thread::spawn(move || {
        loop {
            let (expired, sleep_for) = {
                let mut guard = lock(state);
                let now = Instant::now();
                let mut expired = Vec::new();
                guard.entries.retain(|(weak, t, dl)| {
                    if *dl <= now {
                        expired.push((weak.clone(), *t));
                        false
                    } else {
                        weak.strong_count() > 0
                    }
                });
                let next_sleep = guard
                    .entries
                    .iter()
                    .map(|(_, _, dl)| dl.saturating_duration_since(now))
                    .min();
                let sleep_for = if guard.entries.is_empty() {
                    guard.active = false;
                    None
                } else {
                    Some(
                        next_sleep
                            .unwrap_or(Duration::from_secs(5))
                            .clamp(Duration::from_millis(250), Duration::from_secs(15)),
                    )
                };
                (expired, sleep_for)
            };

            for (weak, t) in expired {
                if let Some(sess) = weak.upgrade()
                    && let Ok(mut slot) = sess.shell.try_lock()
                    && slot.turn == t
                    && let Some(open) = slot.open.take()
                {
                    sess.active_pid.store(0, Ordering::Release);
                    drop(slot);
                    end(open.child);
                }
            }

            let Some(dur) = sleep_for else {
                return;
            };
            thread::sleep(dur);
        }
    });
}

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------

type Version = (u128, u64);

fn version(info: &std::fs::Metadata) -> Version {
    let changed = info
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok());
    (changed.map_or(0, |time| time.as_nanos()), info.len())
}

fn absolute(path: &str) -> Result<PathBuf, String> {
    let path = Path::new(path);
    if path.is_absolute() {
        Ok(path.to_path_buf())
    } else {
        Err(format!(
            "path must be absolute on the host machine: {}",
            path.display()
        ))
    }
}

/// The text of a file, which must be one.
fn text_of(path: &Path) -> Result<(String, std::fs::Metadata), String> {
    let info = std::fs::metadata(path).map_err(|error| format!("{}: {error}", path.display()))?;
    if !info.is_file() {
        return Err(format!("not a regular file: {}", path.display()));
    }
    if info.len() > MAX_READ_BYTES {
        return Err(format!(
            "file is {} bytes (> {MAX_READ_BYTES}); use host_exec to slice it instead",
            info.len()
        ));
    }
    let bytes = std::fs::read(path).map_err(|error| format!("{}: {error}", path.display()))?;
    if bytes.contains(&0) {
        return Err(format!(
            "looks like a binary file (contains NUL): {}",
            path.display()
        ));
    }
    Ok((decode(&bytes), info))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReadFile {
    path: String,
    max_chars: Option<usize>,
    offset: Option<usize>,
    limit: Option<usize>,
}

/// Goes through a file in fixed-size chunks so huge/single-line files cannot OOM and `from + limit` cannot overflow.
fn slice_of(path: &Path, from: usize, limit: Option<usize>) -> Result<(String, usize), String> {
    let fail = |error: std::io::Error| format!("{}: {error}", path.display());
    let mut file = std::fs::File::open(path).map_err(fail)?;
    let end_line = limit.map(|l| from.saturating_add(l));
    // Hold at least ANSWER_CHARS + 1 complete 4-byte UTF-8 scalars so trimming any
    // mid-codepoint tail preserves accurate truncation detection (`> ANSWER_CHARS`).
    const MAX_SLICE_BYTES: usize = (ANSWER_CHARS + 1) * 4;
    let mut wanted = Vec::new();
    let mut slice_capped = false;
    let mut buf = [0u8; 8192];
    let mut total_bytes: u64 = 0;
    let mut count: usize = 0;
    let mut line_has_bytes = false;
    loop {
        let n = file.read(&mut buf).map_err(fail)?;
        if n == 0 {
            break;
        }
        total_bytes = total_bytes.saturating_add(n as u64);
        if total_bytes > MAX_READ_BYTES {
            return Err(format!(
                "file exceeds {MAX_READ_BYTES} bytes; use host_exec to slice it instead"
            ));
        }
        let chunk = &buf[..n];
        if chunk.contains(&0) {
            return Err(format!(
                "looks like a binary file (contains NUL): {}",
                path.display()
            ));
        }
        let mut cursor = 0;
        while cursor < chunk.len() {
            let nl_rel = chunk[cursor..].iter().position(|&b| b == b'\n');
            let seg_end = match nl_rel {
                Some(pos) => cursor + pos + 1,
                None => chunk.len(),
            };
            let seg = &chunk[cursor..seg_end];
            line_has_bytes = true;
            let inside = count >= from && end_line.is_none_or(|end| count < end);
            if inside {
                if wanted.len() < MAX_SLICE_BYTES {
                    let remaining = MAX_SLICE_BYTES - wanted.len();
                    if seg.len() > remaining {
                        slice_capped = true;
                    }
                    wanted.extend_from_slice(&seg[..seg.len().min(remaining)]);
                } else {
                    slice_capped = true;
                }
            }
            if nl_rel.is_some() {
                count = count.saturating_add(1);
                line_has_bytes = false;
            }
            cursor = seg_end;
        }
    }
    if line_has_bytes {
        count = count.saturating_add(1);
    }
    // Only trim an incomplete trailing UTF-8 sequence when `MAX_SLICE_BYTES` actually cut the
    // slice, so short uncapped GB18030 files on Windows never lose a trailing 2-byte character.
    if slice_capped {
        while !wanted.is_empty()
            && std::str::from_utf8(&wanted).is_err_and(|e| e.error_len().is_none())
        {
            wanted.pop();
        }
    }
    Ok((decode(&wanted).replace("\r\n", "\n"), count))
}

fn read(session: &Session, request: ReadFile) -> Result<Value, String> {
    let path = absolute(&request.path)?;
    let cap = request
        .max_chars
        .unwrap_or(ANSWER_CHARS)
        .clamp(1, ANSWER_CHARS);
    let cut = |text: String| -> (String, bool) {
        let short: String = text.chars().take(cap).collect();
        let less = short.len() < text.len();
        (short, less)
    };
    if request.offset.is_some() || request.limit.is_some() {
        let info =
            std::fs::metadata(&path).map_err(|error| format!("{}: {error}", path.display()))?;
        if !info.is_file() {
            return Err(format!("not a regular file: {}", path.display()));
        }
        if info.len() > MAX_READ_BYTES {
            return Err(format!(
                "file is {} bytes (> {MAX_READ_BYTES}); use host_exec to slice it instead",
                info.len()
            ));
        }
        let from = request.offset.unwrap_or(1).max(1) - 1;
        let (text, total) = slice_of(&path, from, request.limit)?;
        lock(&session.seen).insert(path, version(&info));
        let (content, less) = cut(text);
        let mut value = json!({ "content": content, "size": info.len(), "startLine": from + 1, "totalLines": total });
        if less || request.limit.is_some_and(|limit| from.saturating_add(limit) < total) {
            value["truncated"] = json!(true);
        }
        return Ok(value);
    }
    let (text, info) = text_of(&path)?;
    lock(&session.seen).insert(path, version(&info));
    let (content, less) = cut(text);
    let mut value = json!({ "content": content, "size": info.len() });
    if less {
        value["truncated"] = json!(true);
    }
    Ok(value)
}

/// Why a file must not be overwritten: the user or a program may have written what is in it.
fn blocked(session: &Session, path: &Path) -> Option<String> {
    let info = std::fs::metadata(path)
        .ok()
        .filter(std::fs::Metadata::is_file)?;
    match lock(&session.seen).get(path) {
        None => Some(format!(
            "{} 已经存在，但本会话没有读过它。先用 host_read 看一眼再写，避免覆盖掉不知道的内容（要改其中一段用 host_edit）。",
            path.display()
        )),
        Some(seen) if *seen != version(&info) => Some(format!(
            "{} 在你读过之后被改动了（mtime/大小已变），拒绝覆盖。重新 host_read 确认当前内容后再写。",
            path.display()
        )),
        Some(_) => None,
    }
}

/// Written beside its place first: the old file stays whole until the new one is.
fn put(session: &Session, path: &Path, bytes: &[u8]) -> Result<(), String> {
    let fail = |error: std::io::Error| format!("{}: {error}", path.display());
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(fail)?;
    }
    let mut beside = path.as_os_str().to_owned();
    beside.push(format!(
        ".beatrice-tmp-{:x}",
        MARKERS.fetch_add(1, Ordering::Relaxed)
    ));
    let beside = PathBuf::from(beside);
    let done =
        std::fs::write(&beside, bytes).and_then(|()| std::fs::rename(&beside, path));
    if let Err(error) = done {
        let _ = std::fs::remove_file(&beside);
        return Err(fail(error));
    }
    if let Ok(info) = std::fs::metadata(path) {
        lock(&session.seen).insert(path.to_path_buf(), version(&info));
    }
    Ok(())
}

#[derive(Deserialize)]
struct WriteFile {
    path: String,
    content: String,
}

fn write(session: &Session, request: WriteFile) -> Result<Value, String> {
    let path = absolute(&request.path)?;
    if let Some(reason) = blocked(session, &path) {
        return Err(reason);
    }
    put(session, &path, request.content.as_bytes())?;
    Ok(json!({ "bytes": request.content.len() }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Edit {
    old_string: String,
    new_string: String,
    #[serde(default)]
    replace_all: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct EditFile {
    path: String,
    old_string: Option<String>,
    new_string: Option<String>,
    #[serde(default)]
    replace_all: bool,
    edits: Option<Vec<Edit>>,
}

fn edit(session: &Session, request: EditFile) -> Result<Value, String> {
    let path = absolute(&request.path)?;
    let edits = match request.edits {
        Some(edits) if !edits.is_empty() => edits,
        _ => vec![Edit {
            old_string: request.old_string.unwrap_or_default(),
            new_string: request.new_string.unwrap_or_default(),
            replace_all: request.replace_all,
        }],
    };
    if edits.iter().any(|edit| edit.old_string.is_empty()) {
        return Err("需要 oldString + newString，或者一个非空的 edits 数组".into());
    }
    let (mut text, _) = text_of(&path)?;
    let mut replaced = 0;
    // All of them in memory first: a file is changed completely or not at all.
    for (index, edit) in edits.iter().enumerate() {
        let place = if edits.len() > 1 {
            format!("edits[{index}] 的 ")
        } else {
            String::new()
        };
        let count = text.matches(&edit.old_string).count();
        if count == 0 {
            return Err(format!(
                "{place}oldString 在文件中不存在（检查空白与行尾），文件未被修改"
            ));
        }
        if count > 1 && !edit.replace_all {
            return Err(format!(
                "{place}oldString 出现 {count} 次，不唯一。请带上更多上下文，或开 replaceAll（文件未被修改）"
            ));
        }
        text = text.replace(&edit.old_string, &edit.new_string);
        replaced += count;
    }
    put(session, &path, text.as_bytes())?;
    Ok(json!({ "bytes": text.len(), "replaced": replaced, "edits": edits.len() }))
}

#[derive(Deserialize)]
struct ListDir {
    path: String,
}

fn list(request: ListDir) -> Result<Value, String> {
    let dir = absolute(&request.path)?;
    let mut entries = Vec::new();
    for entry in std::fs::read_dir(&dir)
        .map_err(|error| format!("{}: {error}", dir.display()))?
        .flatten()
    {
        let name = entry.file_name().to_string_lossy().into_owned();
        // Reuse entry metadata (lstat on Unix, stat on Windows); only follow symlinks when needed.
        let own = entry.metadata().ok();
        let (kind, meta_for_info) = match own.as_ref() {
            Some(info) if info.file_type().is_symlink() => {
                let target_kind = match std::fs::metadata(entry.path()) {
                    Ok(target) if target.is_dir() => "dir",
                    Ok(target) if target.is_file() => "file",
                    _ => "link",
                };
                (target_kind, own.as_ref())
            }
            Some(info) if info.is_dir() => ("dir", Some(info)),
            Some(info) if info.is_file() => ("file", Some(info)),
            _ => ("link", own.as_ref()),
        };
        let size = meta_for_info.map_or(0, std::fs::Metadata::len);
        let changed = meta_for_info.map_or(0, |info| version(info).0 / 1_000_000_000);
        entries.push((
            name.to_lowercase(),
            json!({ "name": name, "type": kind, "size": size, "mtime": changed as u64 }),
        ));
    }
    entries.sort_by(|a, b| a.0.cmp(&b.0));
    let entries: Vec<Value> = entries.into_iter().map(|(_, entry)| entry).collect();
    Ok(json!({ "path": request.path, "entries": entries }))
}

// ---------------------------------------------------------------------------
// Searches
// ---------------------------------------------------------------------------

struct Pattern {
    matcher: globset::GlobMatcher,
    /// Without a slash it is about the name of a file, in any folder.
    name_only: bool,
}

impl Pattern {
    fn new(pattern: &str) -> Result<Self, String> {
        let matcher = globset::GlobBuilder::new(pattern)
            .literal_separator(true)
            .case_insensitive(true)
            .build()
            .map_err(|error| error.to_string())?
            .compile_matcher();
        Ok(Self {
            matcher,
            name_only: !pattern.contains('/'),
        })
    }

    fn matches(&self, relative: &str) -> bool {
        let target = if self.name_only {
            relative.rsplit('/').next().unwrap_or(relative)
        } else {
            relative
        };
        self.matcher.is_match(target)
    }
}

/// The files below `root` that `.gitignore` does not name, without folders that are hidden or hold built things.
fn files_below(
    root: &Path,
    pattern: Option<&Pattern>,
    depth: Option<usize>,
) -> Result<(Vec<(String, PathBuf)>, bool), String> {
    if !root.is_dir() {
        return Err(format!("not a directory: {}", root.display()));
    }
    let walk = ignore::WalkBuilder::new(root)
        .hidden(false)
        .require_git(false)
        .parents(false)
        .max_depth(Some(depth.unwrap_or(MAX_DEPTH).clamp(1, MAX_DEPTH)))
        .filter_entry(|entry| {
            let is_dir = entry.file_type().is_some_and(|kind| kind.is_dir());
            let name = entry.file_name().to_string_lossy();
            entry.depth() == 0
                || !is_dir
                || !(name.starts_with('.') || IGNORED_DIRS.contains(&name.as_ref()))
        })
        .build();
    let (mut files, mut visited) = (Vec::new(), 0);
    for entry in walk.flatten() {
        if !entry.file_type().is_some_and(|kind| kind.is_file()) {
            continue;
        }
        visited += 1;
        if visited > MAX_VISITED {
            files.sort();
            return Ok((files, true));
        }
        let Ok(relative) = entry.path().strip_prefix(root) else {
            continue;
        };
        let relative = relative.to_string_lossy().replace('\\', "/");
        if pattern.is_none_or(|pattern| pattern.matches(&relative)) {
            files.push((relative, entry.into_path()));
        }
    }
    files.sort();
    Ok((files, false))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Glob {
    path: String,
    pattern: String,
    cap: Option<usize>,
    max_depth: Option<usize>,
}

fn glob(request: Glob) -> Result<Value, String> {
    let root = absolute(&request.path)?;
    let (files, more) = files_below(
        &root,
        Some(&Pattern::new(&request.pattern)?),
        request.max_depth,
    )?;
    let cap = request.cap.unwrap_or(500).clamp(1, 2000);
    let truncated = more || files.len() > cap;
    let files: Vec<String> = files.into_iter().take(cap).map(|(name, _)| name).collect();
    Ok(json!({ "root": request.path, "files": files, "truncated": truncated }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Grep {
    path: String,
    pattern: String,
    max_matches: Option<usize>,
    output_mode: Option<String>,
    before: Option<usize>,
    after: Option<usize>,
    #[serde(default)]
    case_insensitive: bool,
    #[serde(default)]
    fixed_strings: bool,
    glob: Option<String>,
    max_depth: Option<usize>,
}

fn grep(request: Grep) -> Result<Value, String> {
    let root = absolute(&request.path)?;
    let source = if request.fixed_strings {
        regex::escape(&request.pattern)
    } else {
        request.pattern.clone()
    };
    let pattern = regex::RegexBuilder::new(&source)
        .case_insensitive(request.case_insensitive)
        .build()
        .map_err(|error| format!("invalid regular expression: {error}"))?;
    let only = request.glob.as_deref().map(Pattern::new).transpose()?;
    let (files, mut truncated) = files_below(&root, only.as_ref(), request.max_depth)?;
    let max = request.max_matches.unwrap_or(200).clamp(1, 2000);
    let mode = request.output_mode.as_deref().unwrap_or("content");
    let (before, after) = (
        request.before.unwrap_or(0).min(20),
        request.after.unwrap_or(0).min(20),
    );
    let (mut found, mut hits) = (Vec::new(), 0);
    'files: for (name, path) in files {
        if std::fs::metadata(&path).map_or(true, |info| info.len() > MAX_GREP_BYTES) {
            continue;
        }
        let Ok(bytes) = std::fs::read(&path) else {
            continue;
        };
        if bytes[..bytes.len().min(8192)].contains(&0) {
            continue;
        }
        let text = decode(&bytes);
        let lines: Vec<&str> = text.lines().collect();
        let at: Vec<usize> = (0..lines.len())
            .filter(|&line| pattern.is_match(lines[line]))
            .collect();
        if at.is_empty() {
            continue;
        }
        if mode != "content" {
            if found.len() == max {
                truncated = true;
                break;
            }
            found.push(if mode == "count" {
                format!("{name}:{}", at.len())
            } else {
                name
            });
            continue;
        }
        let mut next = 0;
        for &line in &at {
            if hits == max {
                truncated = true;
                break 'files;
            }
            hits += 1;
            // Lines around two matches near each other are shown once.
            for index in line.saturating_sub(before).max(next)..=(line + after).min(lines.len() - 1)
            {
                let mark = if at.binary_search(&index).is_ok() {
                    ':'
                } else {
                    '-'
                };
                if index > line && mark == ':' {
                    break;
                }
                found.push(format!("{name}{mark}{}{mark}{}", index + 1, lines[index]));
                next = index + 1;
            }
        }
    }
    Ok(
        json!({ "root": request.path, "matches": found, "truncated": truncated, "outputMode": mode }),
    )
}

// ---------------------------------------------------------------------------
// Conversations
// ---------------------------------------------------------------------------

#[derive(Default)]
struct Session {
    shell: Mutex<ShellSlot>,
    /// PID of the active resident shell child, allowing `close()` to kill immediately without waiting on `shell` lock.
    active_pid: AtomicU32,
    seen: Mutex<HashMap<PathBuf, Version>>,
}

static SESSIONS: LazyLock<Mutex<HashMap<String, Arc<Session>>>> = LazyLock::new(Mutex::default);

fn session(id: &str) -> Arc<Session> {
    lock(&SESSIONS).entry(id.to_owned()).or_default().clone()
}

struct Failure {
    code: &'static str,
    hint: String,
    data: Value,
}

impl From<String> for Failure {
    fn from(hint: String) -> Self {
        Self {
            code: "INTERNAL",
            hint,
            data: json!({}),
        }
    }
}

/// Does what the tool says and answers in JSON: `{ok: true, ...}`, or `{ok: false, errorCode, data: {hint, ...}}`.
pub fn call(session_id: &str, tool: &str, arguments: &str) -> String {
    fn parse<T: for<'a> Deserialize<'a>>(arguments: &str) -> Result<T, Failure> {
        serde_json::from_str(arguments)
            .map_err(|error| format!("invalid arguments: {error}").into())
    }
    let session = session(session_id);
    let done = (|| -> Result<Value, Failure> {
        Ok(match tool {
            "host_exec" => exec(&session, parse(arguments)?)?,
            "host_read" => read(&session, parse(arguments)?)?,
            "host_write" => write(&session, parse(arguments)?)?,
            "host_edit" => edit(&session, parse(arguments)?)?,
            "host_list" => list(parse(arguments)?)?,
            "host_glob" => glob(parse(arguments)?)?,
            "host_grep" => grep(parse(arguments)?)?,
            _ => return Err(format!("unknown tool: {tool}").into()),
        })
    })();
    let value = match done {
        Ok(mut value) => {
            value["ok"] = json!(true);
            value
        }
        Err(failure) => {
            let mut data = failure.data;
            data["hint"] = json!(failure.hint);
            json!({ "ok": false, "errorCode": failure.code, "data": data })
        }
    };
    value.to_string()
}

/// Reads a file to send it to the server.
pub fn read_bytes(path: &str, max_bytes: u64) -> Result<Vec<u8>, String> {
    let path = absolute(path)?;
    let info =
        std::fs::metadata(&path).map_err(|error| format!("{}: {error}", path.display()))?;
    if !info.is_file() {
        return Err(format!("not a regular file: {}", path.display()));
    }
    if info.len() > max_bytes {
        return Err(format!(
            "file is {} bytes (> {max_bytes}), too large to transfer",
            info.len()
        ));
    }
    std::fs::read(&path).map_err(|error| format!("{}: {error}", path.display()))
}

/// Why a file of the server must not be put there; asked before it is fetched.
pub fn write_blocked(session_id: &str, path: &str) -> Result<Option<String>, String> {
    let path = absolute(path)?;
    Ok(blocked(&session(session_id), &path))
}

pub fn write_bytes(session_id: &str, path: &str, bytes: &[u8]) -> Result<(), String> {
    put(&session(session_id), &absolute(path)?, bytes)
}

/// Ends what the conversation started and forgets what it read.
pub fn close(session_id: &str) {
    let gone = lock(&SESSIONS).remove(session_id);
    if let Some(session) = gone {
        // Kill the running shell tree immediately without waiting up to 540s for `session.shell`.
        let pid = session.active_pid.swap(0, Ordering::AcqRel);
        if pid != 0 {
            kill_tree(pid);
        }
        // Reap the Child handle asynchronously once `exec()` wakes and drops the lock.
        thread::spawn(move || {
            let open = lock(&session.shell).open.take();
            if let Some(open) = open {
                end(open.child);
            }
        });
    }
    let prefix = format!("{session_id}\n");
    let programs: Vec<Arc<Program>> = {
        let mut all = lock(&PROGRAMS);
        let keys: Vec<String> = all
            .keys()
            .filter(|key| key.starts_with(&prefix))
            .cloned()
            .collect();
        keys.iter().filter_map(|key| all.remove(key)).collect()
    };
    for program in programs {
        program.stop();
    }
}

// ---------------------------------------------------------------------------
// The computer itself
// ---------------------------------------------------------------------------

/// `~` and `%NAME%` as the user's shell would read them (single-pass: self-referencing vars never loop;
/// lone literal `%` is kept; unset `%NAME%` returns `None`).
fn expand(place: &str) -> Option<PathBuf> {
    let home = || std::env::var(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).ok();
    let base = match place.strip_prefix('~') {
        Some(rest) => home()? + rest,
        None => place.to_owned(),
    };
    let mut out = String::with_capacity(base.len());
    let mut rest = base.as_str();
    while let Some(start) = rest.find('%') {
        out.push_str(&rest[..start]);
        let after_start = &rest[start + 1..];
        if let Some(end) = after_start.find('%') {
            let var_name = &after_start[..end];
            let valid_name = !var_name.is_empty()
                && !var_name
                    .bytes()
                    .any(|b| b == b'/' || b == b'\\' || b.is_ascii_whitespace());
            if valid_name {
                let value = std::env::var(var_name).ok()?;
                out.push_str(&value);
                rest = &after_start[end + 1..];
                continue;
            }
        }
        // Unpaired or non-variable `%`: keep literally and advance past it.
        out.push('%');
        rest = after_start;
    }
    out.push_str(rest);
    Some(PathBuf::from(out))
}

/// The arguments with which WebView2 is to listen on `port`, after those it was given already.
#[cfg_attr(not(windows), allow(dead_code))]
fn listening(given: Option<&str>, port: u32) -> String {
    let given = given.unwrap_or("").trim();
    let own = format!("--remote-debugging-port={port}");
    if given.is_empty() { own } else { format!("{given} {own}") }
}

/// Tells WebView2 to listen for the DevTools protocol. It reads this variable when the first web view is made.
#[cfg(windows)]
pub fn open_web_view_port() -> Option<u32> {
    const ARGUMENTS: &str = "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS";
    static PORT: std::sync::OnceLock<Option<u32>> = std::sync::OnceLock::new();
    *PORT.get_or_init(|| {
        // The system names a free one; it is let go again for the engine.
        let free = std::net::TcpListener::bind(("127.0.0.1", 0)).ok()?;
        let port = u32::from(free.local_addr().ok()?.port());
        drop(free);
        let arguments = listening(std::env::var(ARGUMENTS).ok().as_deref(), port);
        // SAFETY: on Windows the system guards the variables of a process against others changing them meanwhile.
        unsafe { std::env::set_var(ARGUMENTS, arguments) };
        Some(port)
    })
}

#[cfg(not(windows))]
pub fn open_web_view_port() -> Option<u32> {
    None
}

/// Such a place as a path other programs understand.
pub fn expand_path(place: &str) -> Option<String> {
    expand(place).map(|path| path.to_string_lossy().into_owned())
}

/// Shows a folder in the file manager of the system; it is made if it is not there yet.
pub fn open_folder(place: &str) -> Result<(), String> {
    let folder = expand(place).ok_or_else(|| "there is no such folder".to_owned())?;
    std::fs::create_dir_all(&folder).map_err(|error| error.to_string())?;
    let program = if cfg!(windows) {
        "explorer.exe"
    } else if cfg!(target_os = "macos") {
        "open"
    } else {
        "xdg-open"
    };
    let mut child = Command::new(program)
        .arg(&folder)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|error| format!("{program}: {error}"))?;
    std::thread::spawn(move || child.wait());
    Ok(())
}

/// The first of the places where there is a file, else what the search path knows by the name.
pub fn find_program(name: &str, places: &[String]) -> Option<String> {
    let known = places
        .iter()
        .filter_map(|place| expand(place))
        .find(|path| path.is_file());
    let file = format!("{name}{}", std::env::consts::EXE_SUFFIX);
    known
        .or_else(|| in_path(&file))
        .map(|path| path.to_string_lossy().into_owned())
}

/// For how many seconds nobody has used the keyboard or the mouse; `None` where that cannot be told.
#[cfg(windows)]
pub fn idle_seconds() -> Option<f64> {
    #[repr(C)]
    struct LastInput {
        size: u32,
        tick: u32,
    }
    #[link(name = "user32")]
    unsafe extern "system" {
        fn GetLastInputInfo(info: *mut LastInput) -> i32;
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetTickCount() -> u32;
    }
    let mut last = LastInput {
        size: std::mem::size_of::<LastInput>() as u32,
        tick: 0,
    };
    // SAFETY: the structure is as the system defines it and says how large it is.
    let now = unsafe {
        if GetLastInputInfo(&mut last) == 0 {
            return None;
        }
        GetTickCount()
    };
    // The counter starts again after 49 days.
    Some(f64::from(now.wrapping_sub(last.tick)) / 1000.0)
}

#[cfg(target_os = "macos")]
pub fn idle_seconds() -> Option<f64> {
    #[link(name = "ApplicationServices", kind = "framework")]
    unsafe extern "C" {
        fn CGEventSourceSecondsSinceLastEventType(state: i32, event: u32) -> f64;
    }
    // SAFETY: takes and returns plain numbers: of the combined state of the session, any kind of input.
    Some(unsafe { CGEventSourceSecondsSinceLastEventType(0, u32::MAX) })
}

#[cfg(not(any(windows, target_os = "macos")))]
pub fn idle_seconds() -> Option<f64> {
    None
}

// ---------------------------------------------------------------------------
// The user's own MCP servers
// ---------------------------------------------------------------------------

#[derive(Default)]
struct Lines {
    waiting: VecDeque<String>,
    bytes: usize,
    ended: bool,
}

impl Lines {
    fn push_bounded(&mut self, mut text: String) {
        if text.len() > MAX_PROGRAM_LINE_BYTES {
            let mut end = MAX_PROGRAM_LINE_BYTES;
            while end > 0 && !text.is_char_boundary(end) {
                end -= 1;
            }
            text.truncate(end);
        }
        while !self.waiting.is_empty()
            && (self.waiting.len() >= MAX_PROGRAM_QUEUE_LINES
                || self.bytes.saturating_add(text.len()) > MAX_PROGRAM_QUEUE_BYTES)
        {
            if let Some(dropped) = self.waiting.pop_front() {
                self.bytes = self.bytes.saturating_sub(dropped.len());
            }
        }
        self.bytes = self.bytes.saturating_add(text.len());
        self.waiting.push_back(text);
    }

    fn pop(&mut self) -> Option<String> {
        let item = self.waiting.pop_front()?;
        self.bytes = self.bytes.saturating_sub(item.len());
        Some(item)
    }
}

struct Program {
    child: Mutex<Option<Child>>,
    stdin: Mutex<Option<ChildStdin>>,
    lines: Mutex<Lines>,
    arrived: Condvar,
}

impl Program {
    fn stop(&self) {
        lock(&self.stdin).take();
        if let Some(child) = lock(&self.child).take() {
            end(child);
        }
        lock(&self.lines).ended = true;
        self.arrived.notify_all();
    }
}

static PROGRAMS: LazyLock<Mutex<HashMap<String, Arc<Program>>>> = LazyLock::new(Mutex::default);

#[derive(Deserialize)]
struct Launch {
    command: String,
    #[serde(default)]
    args: Vec<String>,
    #[serde(default)]
    env: HashMap<String, String>,
}

/// Escapes one token for `cmd.exe /d /s /c "<line>"` safely against BatBadBut (CVE-2024-24576).
/// Rejects NUL, CR, LF, and double quotes (which can break cmd.exe quote parity); wraps in quotes
/// (so `& | < > ( ) ^` stay literal), doubles trailing backslashes, and escapes `%` outside quotes as `"^%"`.
#[cfg_attr(not(windows), allow(dead_code))]
fn escape_windows_cmd_batch_token(token: &str) -> Result<String, String> {
    if token
        .bytes()
        .any(|b| b == 0 || b == b'\r' || b == b'\n' || b == b'"')
    {
        return Err(
            "Windows batch command argument contains forbidden control character or quote".to_owned(),
        );
    }
    if token.is_empty() {
        return Ok("\"\"".to_owned());
    }
    let mut out = String::with_capacity(token.len() + 2);
    let mut in_quotes = false;
    let mut backslashes = 0usize;
    for ch in token.chars() {
        if ch == '%' {
            if in_quotes {
                for _ in 0..backslashes {
                    out.push('\\');
                }
                backslashes = 0;
                out.push('"');
                in_quotes = false;
            }
            out.push_str("^%");
        } else {
            if !in_quotes {
                out.push('"');
                in_quotes = true;
            }
            if ch == '\\' {
                backslashes += 1;
            } else {
                backslashes = 0;
            }
            out.push(ch);
        }
    }
    if in_quotes {
        for _ in 0..backslashes {
            out.push('\\');
        }
        out.push('"');
    }
    Ok(out)
}

#[cfg_attr(not(windows), allow(dead_code))]
fn format_windows_cmd_batch_line(command: &str, args: &[String]) -> Result<String, String> {
    if command.trim().is_empty() {
        return Err("command must not be empty".to_owned());
    }
    let mut parts = Vec::with_capacity(1 + args.len());
    parts.push(escape_windows_cmd_batch_token(command)?);
    for arg in args {
        parts.push(escape_windows_cmd_batch_token(arg)?);
    }
    Ok(format!("\"{}\"", parts.join(" ")))
}

#[cfg(windows)]
fn resolve_windows_direct_exe(cmd: &str) -> Option<PathBuf> {
    let lower = cmd.to_ascii_lowercase();
    if lower.ends_with(".exe") || lower.ends_with(".com") {
        return Some(PathBuf::from(cmd));
    }
    let path = Path::new(cmd);
    if path.components().count() > 1 {
        for ext in ["exe", "com"] {
            let candidate = PathBuf::from(format!("{cmd}.{ext}"));
            if candidate.is_file() {
                return Some(candidate);
            }
        }
        return None;
    }
    in_path(&format!("{cmd}.exe")).or_else(|| in_path(&format!("{cmd}.com")))
}

/// Resolves direct `.exe`/`.com` executables on Windows without `cmd.exe`, and safely escapes `.cmd`/`.bat` shims.
fn launch_command(launch: &Launch) -> Result<Command, String> {
    if launch.command.contains('\0') || launch.args.iter().any(|a| a.contains('\0')) {
        return Err("command or argument contains NUL byte".to_owned());
    }
    #[cfg(windows)]
    {
        if let Some(direct_exe) = resolve_windows_direct_exe(&launch.command) {
            let mut run = command(direct_exe);
            run.args(&launch.args).envs(&launch.env);
            return Ok(run);
        }
        use std::os::windows::process::CommandExt;
        let line = format_windows_cmd_batch_line(&launch.command, &launch.args)?;
        let mut run =
            command(std::env::var_os("COMSPEC").unwrap_or_else(|| OsString::from("cmd.exe")));
        run.args(["/d", "/v:off", "/s", "/c"])
            .raw_arg(line)
            .envs(&launch.env);
        return Ok(run);
    }
    #[cfg(not(windows))]
    {
        let mut run = command(&launch.command);
        run.args(&launch.args).envs(&launch.env);
        Ok(run)
    }
}

/// Reads at most `max_bytes + 1` bytes of a newline-delimited line into `out`.
/// When a line exceeds `max_bytes` without reaching `\n`, discards ONLY through the
/// terminating `\n` using `BufRead::fill_buf` + `consume`, keeping subsequent lines intact.
fn read_bounded_line<R: BufRead>(
    reader: &mut R,
    max_bytes: usize,
    out: &mut Vec<u8>,
) -> std::io::Result<usize> {
    out.clear();
    let count = reader
        .by_ref()
        .take((max_bytes + 1) as u64)
        .read_until(b'\n', out)?;
    if count == 0 {
        return Ok(0);
    }
    if out.len() > max_bytes && !out.ends_with(b"\n") {
        loop {
            let avail = match reader.fill_buf() {
                Ok(b) => b,
                Err(err) if err.kind() == std::io::ErrorKind::Interrupted => continue,
                Err(err) => return Err(err),
            };
            if avail.is_empty() {
                break;
            }
            if let Some(pos) = avail.iter().position(|&b| b == b'\n') {
                reader.consume(pos + 1);
                break;
            }
            let n = avail.len();
            reader.consume(n);
        }
    }
    Ok(count)
}

fn program(session_id: &str, server: &str, launch: &str) -> Result<Arc<Program>, String> {
    let key = format!("{session_id}\n{server}");
    let mut all = lock(&PROGRAMS);
    if let Some(program) = all.get(&key) {
        return Ok(program.clone());
    }
    let launch: Launch = serde_json::from_str(launch).map_err(|error| error.to_string())?;
    let mut child = launch_command(&launch)?
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|error| format!("{}: {error}", launch.command))?;
    let (stdin, stdout) = (child.stdin.take(), child.stdout.take());
    let program = Arc::new(Program {
        child: Mutex::new(Some(child)),
        stdin: Mutex::new(stdin),
        lines: Mutex::default(),
        arrived: Condvar::new(),
    });
    if let Some(stdout) = stdout {
        let program = program.clone();
        thread::spawn(move || {
            let mut reader = BufReader::new(stdout);
            let mut line = Vec::new();
            while read_bounded_line(&mut reader, MAX_PROGRAM_LINE_BYTES, &mut line)
                .is_ok_and(|count| count > 0)
            {
                let text = String::from_utf8_lossy(&line)
                    .trim_end_matches(['\r', '\n'])
                    .to_owned();
                lock(&program.lines).push_bounded(text);
                program.arrived.notify_one();
            }
            lock(&program.lines).ended = true;
            program.arrived.notify_all();
        });
    }
    all.insert(key, program.clone());
    Ok(program)
}

/// Gives the program one line of its protocol.
pub fn program_push(
    session_id: &str,
    server: &str,
    launch: &str,
    line: &str,
) -> Result<(), String> {
    let program = program(session_id, server, launch)?;
    let mut stdin = lock(&program.stdin);
    let writer = stdin.as_mut().ok_or("the program has ended")?;
    writer
        .write_all(format!("{line}\n").as_bytes())
        .and_then(|()| writer.flush())
        .map_err(|error| error.to_string())
}

/// The next line the program wrote: `{"line": "..."}`, `{"line": null}` when none came in time, `{"ended": true}`.
pub fn program_pull(
    session_id: &str,
    server: &str,
    launch: &str,
    wait: Duration,
) -> Result<String, String> {
    let program = program(session_id, server, launch)?;
    let (mut lines, _) = program
        .arrived
        .wait_timeout_while(lock(&program.lines), wait, |lines| {
            lines.waiting.is_empty() && !lines.ended
        })
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    if let Some(line) = lines.pop() {
        return Ok(json!({ "line": line }).to_string());
    }
    if !lines.ended {
        return Ok(json!({ "line": null }).to_string());
    }
    drop(lines);
    // The next connection starts it again.
    lock(&PROGRAMS).remove(&format!("{session_id}\n{server}"));
    program.stop();
    Ok(json!({ "ended": true }).to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_engine_keeps_the_arguments_it_was_given() {
        assert!(listening(None, 5).ends_with("--remote-debugging-port=5"));
        assert!(listening(Some(" --lang=de "), 5).starts_with("--lang=de --remote-"));
        assert!(!listening(Some(""), 5).starts_with(' '));
    }

    #[test]
    fn programs_are_found_where_they_are_expected_or_in_the_search_path() {
        let dir = folder("programs");
        std::fs::create_dir_all(&dir).unwrap();
        let tool = dir.join("tool");
        std::fs::write(&tool, "").unwrap();
        let place = tool.to_string_lossy().into_owned();
        let places = ["%NO_SUCH_VARIABLE%/tool".to_owned(), place.clone()];
        assert_eq!(find_program("tool", &places), Some(place));
        let home_var = if cfg!(windows) { "USERPROFILE" } else { "HOME" };
        let home = std::env::var(home_var).unwrap();
        assert_eq!(expand("~/x"), Some(PathBuf::from(&home).join("x")));
        assert_eq!(expand(&format!("%{home_var}%/x")), expand("~/x"));
        let (shell, suffix) = if cfg!(windows) { ("cmd", "cmd.exe") } else { ("sh", "/sh") };
        assert!(find_program(shell, &[]).is_some_and(|path| path.to_ascii_lowercase().ends_with(suffix)));
        assert_eq!(find_program("no-such-program", &[]), None);
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn ask(session: &str, tool: &str, arguments: Value) -> Value {
        serde_json::from_str(&call(session, tool, &arguments.to_string())).unwrap()
    }

    fn folder(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("beatrice-host-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn output_keeps_its_start_and_end() {
        let mut output = Output::default();
        for _ in 0..10 {
            output.push_within("ab中".as_bytes(), 20, 7);
        }
        let (text, cut) = output.text();
        assert!(cut);
        assert!(text.starts_with("ab中ab\n...["), "{text}");
        assert!(text.ends_with("ab中"), "{text}");
        assert!(!text.contains('\u{fffd}'), "{text}");
        let (short, cut) = shorten("x".repeat(ANSWER_CHARS + 5));
        assert!(cut && short.contains("[truncated 5 chars]"));
    }

    #[test]
    fn a_marker_is_found_in_pieces() {
        for size in 1..12 {
            let mut framer = Framer::new("__end__");
            let mut output = Output::default();
            for piece in b"one\ntwo\n\n__end__3\nrest".chunks(size) {
                framer.push(piece, &mut output);
            }
            assert!(framer.done);
            assert_eq!(framer.code(), Some(3));
            assert_eq!(output.text().0, "one\ntwo\n");
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_shell_remembers_and_starts_again() {
        let dir = folder("shell");
        let id = "shell-test";
        let first = ask(
            id,
            "host_exec",
            json!({ "command": "X=5; cd /tmp; echo hi; echo bad >&2; (exit 3)", "cwd": dir }),
        );
        assert_eq!(first["stdout"], "hi\n");
        assert_eq!(first["stderr"], "bad\n");
        assert_eq!(first["exitCode"], 3);
        let second = ask(id, "host_exec", json!({ "command": "echo $X; pwd" }));
        assert_eq!(second["stdout"], "5\n/tmp\n");
        let input = ask(
            id,
            "host_exec",
            json!({ "command": "cat; echo", "input": "a'b\n中" }),
        );
        assert_eq!(input["stdout"], "a'b\n中\n\n");

        let started = Instant::now();
        let late = ask(
            id,
            "host_exec",
            json!({ "command": "sleep 30", "timeoutMs": 200 }),
        );
        assert_eq!(late["errorCode"], "EXEC_TIMEOUT");
        assert!(started.elapsed() < Duration::from_secs(5));
        let again = ask(id, "host_exec", json!({ "command": "echo [$X]" }));
        assert_eq!(again["stdout"], "[]\n");
        assert_eq!(again["shellReset"], true);

        let left = ask(id, "host_exec", json!({ "command": "exit 4" }));
        assert_eq!(left["exitCode"], Value::Null);
        assert!(left["stderr"].as_str().unwrap().contains("exited"));
        close(id);
    }

    #[cfg(unix)]
    #[test]
    fn a_command_of_its_own_ends_with_all_it_started() {
        let id = "once-test";
        let started = Instant::now();
        let late = ask(
            id,
            "host_exec",
            json!({ "command": "echo before; sleep 30 & sleep 30", "timeoutMs": 300, "shell": "gitbash" }),
        );
        assert_eq!(late["errorCode"], "EXEC_TIMEOUT");
        assert_eq!(late["data"]["stdout"], "before\n");
        assert!(started.elapsed() < Duration::from_secs(5));
        let far = ask(
            id,
            "host_exec",
            json!({ "command": "true", "detached": true }),
        );
        assert!(far["pid"].as_u64().unwrap() > 0);
        close(id);
    }

    #[test]
    fn files_are_not_overwritten_unseen() {
        let dir = folder("files");
        let path = dir.join("sub").join("a.txt");
        let id = "file-test";
        assert_eq!(
            ask(id, "host_write", json!({ "path": path, "content": "one\ntwo\nthree\n" }))["ok"],
            true
        );
        let other = ask("other", "host_write", json!({ "path": path, "content": "x" }));
        assert_eq!(other["ok"], false);
        assert!(other["data"]["hint"].as_str().unwrap().contains("host_read"));

        let part = ask(id, "host_read", json!({ "path": path, "offset": 2, "limit": 1 }));
        assert_eq!(part["content"], "two\n");
        assert_eq!(part["totalLines"], 3);
        assert_eq!(part["truncated"], true);

        let twice = ask(id, "host_edit", json!({ "path": path, "oldString": "t", "newString": "T" }));
        assert!(twice["data"]["hint"].as_str().unwrap().contains("2 次"));
        let half = ask(
            id,
            "host_edit",
            json!({ "path": path, "edits": [{ "oldString": "one", "newString": "1" }, { "oldString": "nine", "newString": "9" }] }),
        );
        assert_eq!(half["ok"], false);
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "one\ntwo\nthree\n");
        ask(id, "host_edit", json!({ "path": path, "oldString": "two", "newString": "2" }));
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "one\n2\nthree\n");

        std::fs::write(&path, "changed by somebody else").unwrap();
        assert!(write_blocked(id, path.to_str().unwrap()).unwrap().is_some());
        std::fs::write(dir.join("b.bin"), [0u8, 1, 2]).unwrap();
        let binary = ask(id, "host_read", json!({ "path": dir.join("b.bin") }));
        assert!(binary["data"]["hint"].as_str().unwrap().contains("binary"));
        assert_eq!(ask(id, "host_read", json!({ "path": "a.txt" }))["ok"], false);
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 2);
        close(id);
    }

    #[test]
    fn searches_leave_out_what_is_ignored() {
        let dir = folder("search");
        for (name, text) in [
            (".gitignore", "made.ts\n"),
            ("made.ts", "needle"),
            ("a.ts", "x\nneedle one\ny\nz\nNeedle two\n"),
            ("src/b.ts", "needle"),
            ("src/c.py", "needle"),
            ("node_modules/d.ts", "needle"),
            (".hidden/e.ts", "needle"),
        ] {
            let path = dir.join(name);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, text).unwrap();
        }
        let id = "search-test";
        let glob = |pattern: &str| ask(id, "host_glob", json!({ "path": dir, "pattern": pattern }))["files"].clone();
        assert_eq!(glob("*.TS"), json!(["a.ts", "src/b.ts"]));
        assert_eq!(glob("src/**/*.ts"), json!(["src/b.ts"]));
        assert_eq!(glob("**/*.py"), json!(["src/c.py"]));

        let grep = |more: Value| {
            let mut arguments = json!({ "path": dir, "pattern": "needle" });
            for (key, value) in more.as_object().unwrap() {
                arguments[key] = value.clone();
            }
            ask(id, "host_grep", arguments)
        };
        assert_eq!(
            grep(json!({ "glob": "a.ts", "caseInsensitive": true, "before": 1, "after": 2 }))["matches"],
            json!(["a.ts-1-x", "a.ts:2:needle one", "a.ts-3-y", "a.ts-4-z", "a.ts:5:Needle two"])
        );
        assert_eq!(
            grep(json!({ "outputMode": "count" }))["matches"],
            json!(["a.ts:1", "src/b.ts:1", "src/c.py:1"])
        );
        let less = grep(json!({ "maxMatches": 1 }));
        assert_eq!(less["matches"].as_array().unwrap().len(), 1);
        assert_eq!(less["truncated"], true);
        assert_eq!(grep(json!({ "pattern": "(" }))["ok"], false);
        assert_eq!(grep(json!({ "pattern": "(", "fixedStrings": true }))["ok"], true);
        let names: Vec<Value> = ask(id, "host_list", json!({ "path": dir }))["entries"]
            .as_array()
            .unwrap()
            .iter()
            .map(|entry| entry["name"].clone())
            .collect();
        assert_eq!(
            names,
            [".gitignore", ".hidden", "a.ts", "made.ts", "node_modules", "src"]
        );
        close(id);
    }

    #[cfg(unix)]
    #[test]
    fn a_program_answers_line_by_line() {
        let launch = json!({ "command": "/bin/sh", "args": ["-c", "read a; echo \"got $a $NAME\"; sleep 0.2"], "env": { "NAME": "x" } })
            .to_string();
        let pull = |wait| program_pull("p", "own", &launch, Duration::from_millis(wait)).unwrap();
        assert_eq!(pull(30), r#"{"line":null}"#);
        program_push("p", "own", &launch, "hello").unwrap();
        assert_eq!(pull(3000), r#"{"line":"got hello x"}"#);
        assert_eq!(pull(3000), r#"{"ended":true}"#);
        assert!(program("p", "bad", r#"{"command":"/no/such"}"#).is_err());
        close("p");
        assert!(lock(&PROGRAMS).keys().all(|key| !key.starts_with("p\n")));
    }

    #[test]
    fn windows_cmd_batch_quoting_hardens_metachars_and_rejects_control_chars() {
        let line = format_windows_cmd_batch_line(
            "npx",
            &[
                "foo&calc".to_owned(),
                "%PATH%".to_owned(),
                r"a\b\".to_owned(),
                String::new(),
            ],
        )
        .unwrap();
        assert_eq!(
            line,
            r#"""npx" "foo&calc" ^%"PATH"^% "a\b\\" """"#
        );
        assert!(format_windows_cmd_batch_line("npx", &["bad\"quote".to_owned()]).is_err());
        assert!(format_windows_cmd_batch_line("npx", &["bad\nline".to_owned()]).is_err());
        assert!(format_windows_cmd_batch_line("npx", &["bad\rline".to_owned()]).is_err());
        assert!(format_windows_cmd_batch_line("npx", &["bad\0nul".to_owned()]).is_err());
        assert!(format_windows_cmd_batch_line("   ", &[]).is_err());
    }

    #[test]
    fn expand_is_single_pass_and_handles_literal_percent() {
        // Lone or invalid `%` stays literal and terminates immediately.
        assert_eq!(
            expand("/tmp/100%done").unwrap().to_str().unwrap(),
            "/tmp/100%done"
        );
        assert_eq!(
            expand("/tmp/a%b c%d").unwrap().to_str().unwrap(),
            "/tmp/a%b c%d"
        );
        // Self-referencing env var (if present) or existing PATH expands once without looping.
        let path_val = std::env::var("PATH").unwrap_or_default();
        if !path_val.is_empty() {
            let expanded = expand("prefix/%PATH%/suffix").unwrap();
            assert_eq!(
                expanded.to_str().unwrap(),
                format!("prefix/{path_val}/suffix")
            );
        }
    }

    #[test]
    fn lines_queue_is_bounded_and_slice_of_handles_large_offset() {
        let mut lines = Lines::default();
        for i in 0..(MAX_PROGRAM_QUEUE_LINES + 50) {
            lines.push_bounded(format!("line-{i}"));
        }
        assert_eq!(lines.waiting.len(), MAX_PROGRAM_QUEUE_LINES);
        assert_eq!(lines.pop().as_deref(), Some("line-50"));

        let dir = folder("slice");
        let path = dir.join("small.txt");
        std::fs::write(&path, "one\ntwo\nthree\n").unwrap();
        let (content, total) = slice_of(&path, usize::MAX - 1, Some(10)).unwrap();
        assert_eq!(content, "");
        assert_eq!(total, 3);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn read_bounded_line_preserves_following_lines_after_overlong_line() {
        let input = b"0123456789abcdefghij\nsecond-line\nthird-line\n";
        let mut reader = BufReader::new(&input[..]);
        let mut buf = Vec::new();

        let n1 = read_bounded_line(&mut reader, 8, &mut buf).unwrap();
        assert_eq!(n1, 9);
        assert_eq!(&buf, b"012345678");

        let n2 = read_bounded_line(&mut reader, 8, &mut buf).unwrap();
        assert_eq!(n2, 9);
        assert_eq!(&buf, b"second-li");

        let n3 = read_bounded_line(&mut reader, 32, &mut buf).unwrap();
        assert_eq!(n3, 11);
        assert_eq!(&buf, b"third-line\n");

        let n4 = read_bounded_line(&mut reader, 32, &mut buf).unwrap();
        assert_eq!(n4, 0);
    }

    #[test]
    fn slice_of_trims_incomplete_trailing_utf8_sequence() {
        let dir = folder("slice-utf8");
        let path = dir.join("cjk.txt");
        // 1 ASCII byte + 50,000 3-byte Chinese chars (150,001 bytes > (ANSWER_CHARS + 1) * 4)
        // guarantees the byte cap splits inside a multi-byte UTF-8 character.
        let mut text = String::with_capacity(1 + 50_000 * 3);
        text.push('a');
        for _ in 0..50_000 {
            text.push('中');
        }
        std::fs::write(&path, &text).unwrap();
        let (content, total) = slice_of(&path, 0, Some(1)).unwrap();
        assert_eq!(total, 1);
        assert!(content.starts_with("a中中中"), "must not garble UTF-8 via GB18030 fallback");
        assert!(!content.contains('\u{fffd}'));
        assert!(content.chars().count() > ANSWER_CHARS);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn resident_shell_aborts_when_cwd_is_missing() {
        let id = "missing-cwd-test";
        let marker = std::env::temp_dir().join(format!("beatrice-should-not-exist-{}", std::process::id()));
        let _ = std::fs::remove_file(&marker);
        let res = ask(
            id,
            "host_exec",
            json!({
                "command": format!("touch {}", marker.display()),
                "cwd": "/nonexistent-beatrice-dir-for-audit-test"
            }),
        );
        assert_ne!(res["exitCode"], 0);
        assert!(!marker.exists(), "command must not execute when requested cwd does not exist");
        close(id);
    }
}
