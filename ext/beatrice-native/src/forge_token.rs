//! The user's own login of GitHub's and GitLab's command line tools on this computer, to ask how a pull request stands. Read
//! when it is needed, kept nowhere here and never written to a log.
//!
//! Upstream: `main/git-context/{ghCliTokenSource,gitlabMrDetails}.ts`.

use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

const WAIT: Duration = Duration::from_secs(3);
const STEP: Duration = Duration::from_millis(20);
const MAX_LENGTH: usize = 16 * 1024;

/// Where GitHub's tool is usually installed: an app started from the desktop may not have it in its `PATH`.
#[cfg(windows)]
const GH: &[&str] = &[
    r"C:\Program Files\GitHub CLI\gh.exe",
    r"C:\Program Files (x86)\GitHub CLI\gh.exe",
];
#[cfg(target_os = "macos")]
const GH: &[&str] = &["/opt/homebrew/bin/gh", "/usr/local/bin/gh"];
#[cfg(not(any(windows, target_os = "macos")))]
const GH: &[&str] = &[
    "/usr/bin/gh",
    "/usr/local/bin/gh",
    "/home/linuxbrew/.linuxbrew/bin/gh",
];

/// All that GitLab's tool may know of the environment. A token in it would be given out for any host that is asked for.
const GLAB_ENVIRONMENT: &[&str] = &[
    "path",
    "home",
    "userprofile",
    "appdata",
    "localappdata",
    "systemroot",
    "windir",
    "tmp",
    "temp",
    "xdg_config_home",
];

/// A name with an optional port; the host comes from a link somebody wrote.
fn is_host(host: &str) -> bool {
    let (name, port) = host.split_once(':').unwrap_or((host, "0"));
    !name.is_empty()
        && !name.starts_with('-')
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-')
        && !port.is_empty()
        && port.bytes().all(|b| b.is_ascii_digit())
}

/// What a tool printed, if it is a token at all.
fn token(printed: &str) -> Option<String> {
    let found = printed.trim();
    (!found.is_empty() && !found.contains(char::is_whitespace)).then(|| found.to_string())
}

fn run(mut command: Command) -> Option<String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let start = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if start.elapsed() < WAIT => std::thread::sleep(STEP),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    };
    let output = child.wait_with_output().ok()?;
    if !status.success() || output.stdout.len() > MAX_LENGTH {
        return None;
    }
    token(&String::from_utf8(output.stdout).ok()?)
}

/// For github.com only, whichever host the tool is set to.
pub fn github() -> Option<String> {
    let file = GH.iter().copied().find(|file| Path::new(file).exists());
    let mut command = Command::new(file.unwrap_or("gh"));
    command.args(["auth", "token", "--hostname", "github.com"]);
    run(command)
}

/// The login for exactly this host; none if there is no such one.
pub fn gitlab(host: &str) -> Option<String> {
    if !is_host(host) {
        return None;
    }
    let mut command = Command::new("glab");
    command
        .args(["config", "get", "token", "--host", host])
        .env_clear()
        .envs(std::env::vars_os().filter(|(name, _)| {
            name.to_str()
                .is_some_and(|name| GLAB_ENVIRONMENT.contains(&name.to_ascii_lowercase().as_str()))
        }));
    run(command)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_host_is_handed_to_the_tool() {
        for host in ["gitlab.com", "git.example.org:8443", "a-b.c"] {
            assert!(is_host(host), "{host}");
        }
        for host in ["", "-x", "--help", "a b", "a;b", "a/b", "a:", "a:b", "a\"b"] {
            assert!(!is_host(host), "{host}");
        }
    }

    #[test]
    fn a_message_is_no_token() {
        assert_eq!(token(" abc123\n").as_deref(), Some("abc123"));
        assert_eq!(token("no token set"), None);
        assert_eq!(token("\n"), None);
    }

    #[cfg(unix)]
    #[test]
    fn what_hangs_or_fails_gives_nothing() {
        let shell = |script: &str| {
            let mut command = Command::new("/bin/sh");
            command.args(["-c", script]);
            command
        };
        assert_eq!(run(shell("echo secret")).as_deref(), Some("secret"));
        assert_eq!(run(shell("echo secret; exit 1")), None);
        let start = Instant::now();
        assert_eq!(run(shell("exec sleep 20")), None);
        assert!(start.elapsed() < WAIT * 2);
    }
}
