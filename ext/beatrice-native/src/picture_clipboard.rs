//! A picture on the clipboard together with the text it stands for: an app that takes pictures pastes the one, a text
//! editor or a spreadsheet the other. NSH's clipboard holds one of the two.
//!
//! Upstream: `media:copy-png-to-clipboard`, which gives both to Electron's `clipboard.write`.

/// The pixels of a PNG as the clipboard's `CF_DIB` wants them: a header, then rows of BGRA from the bottom up. What is
/// transparent becomes white: most apps that read it take no notice of the alpha.
#[cfg(any(windows, test))]
fn dib(png: &[u8]) -> Result<Vec<u8>, String> {
    const HEADER: u32 = 40;
    let picture = crate::picture::decode(png)?.into_rgba8();
    let (width, height) = picture.dimensions();
    let size = width as usize * height as usize * 4;
    let mut out = Vec::with_capacity(HEADER as usize + size);
    out.extend(HEADER.to_le_bytes());
    out.extend((width as i32).to_le_bytes());
    out.extend((height as i32).to_le_bytes());
    out.extend(1u16.to_le_bytes());
    out.extend(32u16.to_le_bytes());
    out.extend(0u32.to_le_bytes());
    out.extend((size as u32).to_le_bytes());
    out.extend([0; 16]);
    for row in picture.rows().rev() {
        for pixel in row {
            let [r, g, b, a] = pixel.0;
            let over = |c: u8| ((u32::from(c) * u32::from(a) + 255 * (255 - u32::from(a))) / 255) as u8;
            out.extend([over(b), over(g), over(r), 255]);
        }
    }
    Ok(out)
}

/// `false` where this cannot be done: the clipboard is as it was.
#[cfg(not(windows))]
pub fn write(_png: &[u8], _text: &str) -> Result<bool, String> {
    Ok(false)
}

#[cfg(windows)]
pub fn write(png: &[u8], text: &str) -> Result<bool, String> {
    let wide: Vec<u8> = text
        .encode_utf16()
        .chain([0])
        .flat_map(u16::to_le_bytes)
        .collect();
    windows::write(&wide, png, &dib(png)?).map(|()| true)
}

#[cfg(windows)]
mod windows {
    use std::ffi::c_void;
    use std::time::Duration;

    type Handle = *mut c_void;

    const CF_DIB: u32 = 8;
    const CF_UNICODETEXT: u32 = 13;
    const GMEM_MOVEABLE: u32 = 2;
    /// Another app may have it open for a moment.
    const ATTEMPTS: u32 = 10;
    const PAUSE: Duration = Duration::from_millis(15);

    #[link(name = "user32")]
    unsafe extern "system" {
        fn OpenClipboard(owner: Handle) -> i32;
        fn EmptyClipboard() -> i32;
        fn CloseClipboard() -> i32;
        fn SetClipboardData(format: u32, data: Handle) -> Handle;
        fn RegisterClipboardFormatW(name: *const u16) -> u32;
    }

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GlobalAlloc(flags: u32, bytes: usize) -> Handle;
        fn GlobalLock(memory: Handle) -> *mut c_void;
        fn GlobalUnlock(memory: Handle) -> i32;
        fn GlobalFree(memory: Handle) -> Handle;
    }

    struct Open;

    impl Open {
        fn new() -> Result<Self, String> {
            for attempt in 0..ATTEMPTS {
                if attempt > 0 {
                    std::thread::sleep(PAUSE);
                }
                // SAFETY: no window is named; closed again when this is dropped.
                if unsafe { OpenClipboard(std::ptr::null_mut()) } != 0 {
                    return Ok(Self);
                }
            }
            Err(failure("OpenClipboard"))
        }
    }

    impl Drop for Open {
        fn drop(&mut self) {
            // SAFETY: this thread opened it.
            unsafe { CloseClipboard() };
        }
    }

    fn failure(what: &str) -> String {
        format!("{what}: {}", std::io::Error::last_os_error())
    }

    /// Hands a copy of `bytes` over to the clipboard, which this thread has open.
    fn put(format: u32, bytes: &[u8]) -> Result<(), String> {
        // SAFETY: the memory is as large as what is copied into it while it is locked. The clipboard owns it once it
        // took it; until then it is freed here.
        unsafe {
            let memory = GlobalAlloc(GMEM_MOVEABLE, bytes.len());
            if memory.is_null() {
                return Err(failure("GlobalAlloc"));
            }
            let target = GlobalLock(memory);
            if target.is_null() {
                let error = failure("GlobalLock");
                GlobalFree(memory);
                return Err(error);
            }
            std::ptr::copy_nonoverlapping(bytes.as_ptr(), target.cast::<u8>(), bytes.len());
            GlobalUnlock(memory);
            if SetClipboardData(format, memory).is_null() {
                let error = failure("SetClipboardData");
                GlobalFree(memory);
                return Err(error);
            }
        }
        Ok(())
    }

    pub fn write(text: &[u8], png: &[u8], dib: &[u8]) -> Result<(), String> {
        let name: Vec<u16> = "PNG".encode_utf16().chain([0]).collect();
        // SAFETY: a string that ends in 0 and outlives the call.
        let png_format = unsafe { RegisterClipboardFormatW(name.as_ptr()) };
        let _open = Open::new()?;
        // SAFETY: this thread has it open.
        if unsafe { EmptyClipboard() } == 0 {
            return Err(failure("EmptyClipboard"));
        }
        put(CF_UNICODETEXT, text)?;
        if png_format != 0 {
            put(png_format, png)?;
        }
        put(CF_DIB, dib)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{DynamicImage, Rgba, RgbaImage};

    #[test]
    fn a_dib_starts_at_the_bottom_and_shows_white_through() {
        let picture = RgbaImage::from_fn(2, 2, |x, y| match (x, y) {
            (0, 0) => Rgba([255, 0, 0, 255]),
            (1, 1) => Rgba([0, 0, 0, 0]),
            _ => Rgba([0, 0, 255, 255]),
        });
        let png = crate::picture::png(&DynamicImage::ImageRgba8(picture)).unwrap();
        let dib = dib(&png).unwrap();
        assert_eq!(dib.len(), 40 + 16);
        assert_eq!(dib[4..12], [2, 0, 0, 0, 2, 0, 0, 0]);
        // The lower row first: blue, then what was transparent.
        assert_eq!(dib[40..48], [255, 0, 0, 255, 255, 255, 255, 255]);
        // The upper row: red, then blue.
        assert_eq!(dib[48..56], [0, 0, 255, 255, 255, 0, 0, 255]);
        assert!(super::dib(b"no picture").is_err());
    }
}
