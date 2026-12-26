//! Native desktop download helper saving fetched bytes safely into the OS Downloads folder.
//! Used by Team Project Cloud Files and Solo FilesTab downloads (Batch 3 & Batch 4).

#[cfg(not(target_arch = "wasm32"))]
mod native {
    use std::fs::{self, OpenOptions};
    use std::io::Write;
    use std::path::{Path, PathBuf};

    /// Maximum single download size allowed through the native bridge (128 MiB).
    const MAX_DOWNLOAD_BYTES: usize = 128 * 1024 * 1024;

    fn is_windows_reserved_stem(stem: &str) -> bool {
        matches!(
            stem.to_ascii_uppercase().as_str(),
            "CON"
                | "PRN"
                | "AUX"
                | "NUL"
                | "COM1"
                | "COM2"
                | "COM3"
                | "COM4"
                | "COM5"
                | "COM6"
                | "COM7"
                | "COM8"
                | "COM9"
                | "LPT1"
                | "LPT2"
                | "LPT3"
                | "LPT4"
                | "LPT5"
                | "LPT6"
                | "LPT7"
                | "LPT8"
                | "LPT9"
        )
    }

    /// Sanitizes an arbitrary filename into a safe single-segment basename (Windows & POSIX safe).
    pub fn sanitize_download_filename(raw: &str) -> Result<String, String> {
        let leaf = raw
            .rsplit(|c| c == '/' || c == '\\')
            .next()
            .unwrap_or("")
            .trim();
        let cleaned: String = leaf
            .chars()
            .filter(|c| !c.is_control() && !matches!(c, ':' | '*' | '?' | '"' | '<' | '>' | '|'))
            .collect();
        // Windows silently strips trailing dots and spaces, which can turn names invalid or reserved.
        let mut safe = cleaned.trim().trim_end_matches(['.', ' ']).to_owned();
        if safe.is_empty() || safe == "." || safe == ".." || safe.trim_matches('.').is_empty() {
            return Err("invalid download filename".to_owned());
        }
        let stem = safe.split('.').next().unwrap_or("").trim_end();
        if is_windows_reserved_stem(stem) {
            safe = format!("_{safe}");
        }
        Ok(safe)
    }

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
        if let (Ok(drive), Ok(path)) = (std::env::var("HOMEDRIVE"), std::env::var("HOMEPATH")) {
            let combined = format!("{}{}", drive.trim(), path.trim());
            if !combined.is_empty() {
                return Some(PathBuf::from(combined));
            }
        }
        None
    }

    pub fn resolve_downloads_dir() -> PathBuf {
        if let Ok(override_dir) = std::env::var("BEATRICE_DOWNLOAD_DIR") {
            let trimmed = override_dir.trim();
            if !trimmed.is_empty() {
                return PathBuf::from(trimmed);
            }
        }
        if let Ok(xdg) = std::env::var("XDG_DOWNLOAD_DIR") {
            let trimmed = xdg.trim();
            if !trimmed.is_empty() {
                return PathBuf::from(trimmed);
            }
        }
        if let Some(home) = user_home_dir() {
            return home.join("Downloads");
        }
        std::env::temp_dir().join("beatrice-downloads")
    }

    fn split_stem_and_ext(name: &str) -> (&str, &str) {
        if let Some(idx) = name.rfind('.') {
            if idx > 0 && idx + 1 < name.len() {
                return (&name[..idx], &name[idx..]);
            }
        }
        (name, "")
    }

    /// Saves `bytes` into `dir` under a collision-safe filename (`name.ext`, `name (1).ext`, ...).
    pub fn save_bytes_to_dir(dir: &Path, filename: &str, bytes: &[u8]) -> Result<PathBuf, String> {
        if bytes.len() > MAX_DOWNLOAD_BYTES {
            return Err(format!(
                "download exceeds maximum size ({} bytes)",
                MAX_DOWNLOAD_BYTES
            ));
        }
        let safe_name = sanitize_download_filename(filename)?;
        fs::create_dir_all(dir).map_err(|e| format!("failed to create downloads dir: {e}"))?;
        let (stem, ext) = split_stem_and_ext(&safe_name);
        for attempt in 0_u32..10_000 {
            let candidate_name = if attempt == 0 {
                safe_name.clone()
            } else {
                format!("{stem} ({attempt}){ext}")
            };
            let candidate_path = dir.join(&candidate_name);
            match OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&candidate_path)
            {
                Ok(mut file) => {
                    if let Err(err) = file.write_all(bytes) {
                        let _ = fs::remove_file(&candidate_path);
                        return Err(format!("failed to write download file: {err}"));
                    }
                    let _ = file.flush();
                    return Ok(candidate_path);
                }
                Err(err) if err.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(err) => return Err(format!("failed to create download file: {err}")),
            }
        }
        Err("could not allocate unique download filename".to_owned())
    }

    pub fn save_download_bytes(filename: &str, bytes: &[u8]) -> Result<String, String> {
        let dir = resolve_downloads_dir();
        let saved = save_bytes_to_dir(&dir, filename, bytes)?;
        Ok(saved.to_string_lossy().into_owned())
    }
}

#[cfg(target_arch = "wasm32")]
mod native {
    pub fn save_download_bytes(_filename: &str, _bytes: &[u8]) -> Result<String, String> {
        Err("desktop file download is not available on wasm32".to_owned())
    }
}

pub use native::save_download_bytes;

#[cfg(all(test, not(target_arch = "wasm32")))]
mod tests {
    use super::native::*;

    #[test]
    fn download_sanitizes_traversal_and_handles_collisions() {
        assert_eq!(sanitize_download_filename("../../etc/passwd").unwrap(), "passwd");
        assert_eq!(sanitize_download_filename(r"C:\secret\report.pdf").unwrap(), "report.pdf");
        assert!(sanitize_download_filename("..").is_err());
        assert!(sanitize_download_filename("   ").is_err());

        let dir = std::env::temp_dir().join(format!(
            "beatrice_dl_test_{}_{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        let p1 = save_bytes_to_dir(&dir, "../架构说明.pdf", b"%PDF-1.7\x00\xff").unwrap();
        let p2 = save_bytes_to_dir(&dir, "架构说明.pdf", b"second").unwrap();
        let p3 = save_bytes_to_dir(&dir, "架构说明.pdf", b"third").unwrap();

        assert_eq!(p1.file_name().unwrap().to_string_lossy(), "架构说明.pdf");
        assert_eq!(p2.file_name().unwrap().to_string_lossy(), "架构说明 (1).pdf");
        assert_eq!(p3.file_name().unwrap().to_string_lossy(), "架构说明 (2).pdf");
        assert_eq!(std::fs::read(&p1).unwrap(), b"%PDF-1.7\x00\xff");
        assert_eq!(std::fs::read(&p2).unwrap(), b"second");
        assert_eq!(std::fs::read(&p3).unwrap(), b"third");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn download_sanitizes_windows_reserved_names_and_trailing_dots() {
        assert_eq!(sanitize_download_filename("CON").unwrap(), "_CON");
        assert_eq!(sanitize_download_filename("nul.txt").unwrap(), "_nul.txt");
        assert_eq!(sanitize_download_filename("COM1.log").unwrap(), "_COM1.log");
        assert_eq!(sanitize_download_filename("lpt9").unwrap(), "_lpt9");
        assert_eq!(sanitize_download_filename("report.pdf...  ").unwrap(), "report.pdf");
        assert_eq!(sanitize_download_filename("CON...").unwrap(), "_CON");
        assert_eq!(sanitize_download_filename("CON .txt").unwrap(), "_CON .txt");
        assert_eq!(sanitize_download_filename("NUL   .log").unwrap(), "_NUL   .log");
        assert!(sanitize_download_filename("...").is_err());
    }
}
