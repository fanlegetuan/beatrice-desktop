//! OS-backed local secret encryption for sensitive client-side tokens (custom MCP `bearerToken`).
//!
//! Currently implemented on Windows using current-user DPAPI (`CryptProtectData` /
//! `CryptUnprotectData` with `CRYPTPROTECT_UI_FORBIDDEN` and app-scoped entropy), matching
//! Electron `safeStorage` isolation semantics with zero UI prompts and zero extra crates.
//! Non-Windows platforms report `is_available() == false` until macOS/Linux backends are added.

use base64::{Engine as _, engine::general_purpose::STANDARD};

/// Versioned ciphertext prefix identifying Windows DPAPI blobs on disk.
pub const DPAPI_PREFIX: &str = "dpapi:v1:";

/// Default legacy purpose used by `encrypt_string` / `decrypt_string` and MCP bearer tokens.
pub const PURPOSE_MCP_BEARER_TOKEN: &str = "mcp-bearer-token";
/// Dedicated domain purpose for stored auth session `nodeAccessToken`.
pub const PURPOSE_AUTH_NODE_TOKEN: &str = "auth-node-token";

#[cfg(any(windows, test))]
fn entropy_for_purpose(purpose: &str) -> Result<Vec<u8>, String> {
    let trimmed = purpose.trim();
    if trimmed.is_empty()
        || trimmed.len() > 64
        || !trimmed
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return Err("invalid secret purpose".to_owned());
    }
    Ok(format!("beatrice-client-nsh:{trimmed}:v1").into_bytes())
}

/// Returns `true` when OS-native local secret encryption is available on this platform.
pub fn is_available() -> bool {
    cfg!(windows)
}

/// Encrypts a UTF-8 secret string under a caller-specified domain `purpose` (e.g. `mcp-bearer-token`, `auth-node-token`).
pub fn encrypt_string_scoped(plaintext: &str, purpose: &str) -> Result<String, String> {
    #[cfg(windows)]
    {
        let entropy = entropy_for_purpose(purpose)?;
        let cipher = windows::protect(plaintext.as_bytes(), &entropy)?;
        Ok(format!("{DPAPI_PREFIX}{}", STANDARD.encode(cipher)))
    }
    #[cfg(not(windows))]
    {
        let _ = (plaintext, purpose);
        Err("local secret encryption is only supported on Windows".to_owned())
    }
}

/// Decrypts a versioned `dpapi:v1:<base64>` envelope strictly under `purpose` (no cross-domain fallback).
pub fn decrypt_string_scoped(ciphertext: &str, purpose: &str) -> Result<String, String> {
    let Some(encoded) = ciphertext.strip_prefix(DPAPI_PREFIX) else {
        return Err("unsupported secret ciphertext prefix".to_owned());
    };
    if encoded.is_empty() {
        return Err("empty secret ciphertext payload".to_owned());
    }
    let raw = STANDARD
        .decode(encoded.as_bytes())
        .map_err(|err| format!("invalid base64 secret payload: {err}"))?;
    if raw.is_empty() {
        return Err("empty secret ciphertext payload".to_owned());
    }
    #[cfg(windows)]
    {
        let entropy = entropy_for_purpose(purpose)?;
        let plain = windows::unprotect(&raw, &entropy)?;
        String::from_utf8(plain).map_err(|err| format!("decrypted secret is not valid UTF-8: {err}"))
    }
    #[cfg(not(windows))]
    {
        let _ = (raw, purpose);
        Err("local secret decryption is only supported on Windows".to_owned())
    }
}

/// Encrypts a UTF-8 secret string for local persistence, returning a versioned `dpapi:v1:<base64>` envelope.
pub fn encrypt_string(plaintext: &str) -> Result<String, String> {
    encrypt_string_scoped(plaintext, PURPOSE_MCP_BEARER_TOKEN)
}

/// Decrypts a versioned `dpapi:v1:<base64>` secret envelope back into its original UTF-8 string.
pub fn decrypt_string(ciphertext: &str) -> Result<String, String> {
    decrypt_string_scoped(ciphertext, PURPOSE_MCP_BEARER_TOKEN)
}

#[cfg(windows)]
mod windows {
    use std::ffi::c_void;
    use std::ptr;
    use std::sync::atomic::{Ordering, compiler_fence};

    const CRYPTPROTECT_UI_FORBIDDEN: u32 = 0x1;

    #[repr(C)]
    struct DataBlob {
        cb_data: u32,
        pb_data: *mut u8,
    }

    #[link(name = "crypt32")]
    unsafe extern "system" {
        fn CryptProtectData(
            data_in: *const DataBlob,
            data_descr: *const u16,
            optional_entropy: *const DataBlob,
            reserved: *mut c_void,
            prompt_struct: *mut c_void,
            flags: u32,
            data_out: *mut DataBlob,
        ) -> i32;

        fn CryptUnprotectData(
            data_in: *const DataBlob,
            data_descr: *mut *mut u16,
            optional_entropy: *const DataBlob,
            reserved: *mut c_void,
            prompt_struct: *mut c_void,
            flags: u32,
            data_out: *mut DataBlob,
        ) -> i32;
    }

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn LocalFree(mem: *mut c_void) -> *mut c_void;
    }

    struct LocalBlob {
        blob: DataBlob,
        zeroize_on_drop: bool,
    }

    impl LocalBlob {
        fn empty(zeroize_on_drop: bool) -> Self {
            Self {
                blob: DataBlob {
                    cb_data: 0,
                    pb_data: ptr::null_mut(),
                },
                zeroize_on_drop,
            }
        }

        fn as_slice(&self) -> &[u8] {
            if self.blob.pb_data.is_null() || self.blob.cb_data == 0 {
                return &[];
            }
            // SAFETY: DPAPI populates `pb_data` with `cb_data` initialized bytes via LocalAlloc.
            unsafe { std::slice::from_raw_parts(self.blob.pb_data, self.blob.cb_data as usize) }
        }
    }

    impl Drop for LocalBlob {
        fn drop(&mut self) {
            if self.blob.pb_data.is_null() {
                return;
            }
            // SAFETY: `pb_data` was allocated by CryptProtectData / CryptUnprotectData with `cb_data` bytes.
            unsafe {
                if self.zeroize_on_drop {
                    for i in 0..self.blob.cb_data as usize {
                        ptr::write_volatile(self.blob.pb_data.add(i), 0);
                    }
                    compiler_fence(Ordering::SeqCst);
                }
                LocalFree(self.blob.pb_data.cast::<c_void>());
            }
            self.blob.pb_data = ptr::null_mut();
            self.blob.cb_data = 0;
        }
    }

    fn make_input_blob(bytes: &[u8]) -> Result<DataBlob, String> {
        let len = u32::try_from(bytes.len())
            .map_err(|_| "secret payload exceeds 4 GiB limit".to_owned())?;
        Ok(DataBlob {
            cb_data: len,
            // Rust slice pointers are always non-null even when empty, which Win32 DPAPI expects for cbData == 0.
            pb_data: bytes.as_ptr().cast_mut(),
        })
    }

    fn last_error(op: &str) -> String {
        format!("{op}: {}", std::io::Error::last_os_error())
    }

    pub fn protect(plaintext: &[u8], entropy: &[u8]) -> Result<Vec<u8>, String> {
        let in_blob = make_input_blob(plaintext)?;
        let entropy_blob = make_input_blob(entropy)?;
        let mut out = LocalBlob::empty(false);
        // SAFETY: `in_blob` and `entropy_blob` outlive the FFI call; DPAPI reads them and writes `out.blob`.
        let ok = unsafe {
            CryptProtectData(
                &in_blob,
                ptr::null(),
                &entropy_blob,
                ptr::null_mut(),
                ptr::null_mut(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out.blob,
            )
        };
        if ok == 0 {
            return Err(last_error("CryptProtectData"));
        }
        Ok(out.as_slice().to_vec())
    }

    pub fn unprotect(ciphertext: &[u8], entropy: &[u8]) -> Result<Vec<u8>, String> {
        let in_blob = make_input_blob(ciphertext)?;
        let entropy_blob = make_input_blob(entropy)?;
        let mut out = LocalBlob::empty(true);
        // SAFETY: `in_blob` and `entropy_blob` outlive the FFI call; null `data_descr` avoids extra allocation.
        let ok = unsafe {
            CryptUnprotectData(
                &in_blob,
                ptr::null_mut(),
                &entropy_blob,
                ptr::null_mut(),
                ptr::null_mut(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out.blob,
            )
        };
        if ok == 0 {
            return Err(last_error("CryptUnprotectData"));
        }
        Ok(out.as_slice().to_vec())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn availability_matches_platform() {
        assert_eq!(is_available(), cfg!(windows));
    }

    #[test]
    fn decrypt_rejects_bad_prefix_and_invalid_base64() {
        assert!(decrypt_string("plain-token").is_err());
        assert!(decrypt_string(DPAPI_PREFIX).is_err());
        assert!(decrypt_string(&format!("{DPAPI_PREFIX}!!!not-base64!!!")).is_err());
    }

    #[cfg(not(windows))]
    #[test]
    fn non_windows_reports_unsupported_error() {
        assert!(encrypt_string("tok-123").is_err());
        assert!(decrypt_string(&format!("{DPAPI_PREFIX}AQID")).is_err());
    }

    #[test]
    fn entropy_for_purpose_separates_domains_and_rejects_invalid() {
        let mcp = entropy_for_purpose(PURPOSE_MCP_BEARER_TOKEN).unwrap();
        let auth = entropy_for_purpose(PURPOSE_AUTH_NODE_TOKEN).unwrap();
        assert_ne!(mcp, auth);
        assert!(entropy_for_purpose("").is_err());
        assert!(entropy_for_purpose("bad purpose").is_err());
        assert!(entropy_for_purpose("../evil").is_err());
    }

    #[cfg(windows)]
    #[test]
    fn windows_dpapi_roundtrips_and_rejects_tampering() {
        let secret = "sk-mcp-测试-token-0123456789";
        let enc1 = encrypt_string(secret).unwrap();
        let enc2 = encrypt_string(secret).unwrap();
        assert!(enc1.starts_with(DPAPI_PREFIX));
        assert!(!enc1.contains(secret));
        assert_ne!(enc1, enc2, "DPAPI must produce randomized ciphertext per call");
        assert_eq!(decrypt_string(&enc1).unwrap(), secret);
        assert_eq!(decrypt_string(&enc2).unwrap(), secret);

        // Domain-separated ciphertexts strictly fail under another domain's purpose.
        let auth_enc = encrypt_string_scoped(secret, PURPOSE_AUTH_NODE_TOKEN).unwrap();
        assert_eq!(
            decrypt_string_scoped(&auth_enc, PURPOSE_AUTH_NODE_TOKEN).unwrap(),
            secret
        );
        assert!(decrypt_string_scoped(&auth_enc, PURPOSE_MCP_BEARER_TOKEN).is_err());
        assert!(decrypt_string_scoped(&enc1, PURPOSE_AUTH_NODE_TOKEN).is_err());

        // Flip a byte in the decoded DPAPI payload and confirm tamper rejection.
        let mut raw = STANDARD
            .decode(enc1.strip_prefix(DPAPI_PREFIX).unwrap())
            .unwrap();
        let mid = raw.len() / 2;
        raw[mid] ^= 0xff;
        let tampered = format!("{DPAPI_PREFIX}{}", STANDARD.encode(raw));
        assert!(decrypt_string(&tampered).is_err());
    }
}
