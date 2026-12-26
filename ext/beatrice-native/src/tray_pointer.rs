//! Whether the pointer rests on the app's tray icon on Windows. `nsh/desktop`'s `Tray` reports presses only, so
//! this asks the shell where the icon is and compares it with the pointer.
//!
//! NSH puts the icon on the app's main window under the id 1 (`nsh-platform-windows`, `tray.rs`). Should that
//! change, no icon is found and nothing is reported.

use serde::Serialize;

/// A monitor: its area in pixels, and its pixels per point.
#[derive(Clone, Copy, Debug)]
pub struct Monitor {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
    pub scale: f64,
    pub primary: bool,
}

/// A rectangle (a point has no size) from the top left corner of a monitor, in points.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Place {
    /// The monitor's index: the primary one first, then from left to right, as NSH's `displays()` lists them.
    pub display: usize,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Reading {
    /// The pointer is on the icon.
    pub over: bool,
    /// A mouse button went down since the last reading.
    pub pressed: bool,
    pub icon: Place,
    pub pointer: Place,
}

/// Left, top, right and bottom, in pixels.
pub type Rect = [i32; 4];

pub fn sort(monitors: &mut [Monitor]) {
    monitors.sort_by_key(|m| (!m.primary, m.left, m.top));
}

pub fn contains(rect: Rect, x: i32, y: i32) -> bool {
    x >= rect[0] && x < rect[2] && y >= rect[1] && y < rect[3]
}

/// Where `rect` is on the monitor its middle lies on.
pub fn place(monitors: &[Monitor], rect: Rect) -> Option<Place> {
    let (x, y) = (
        rect[0] + (rect[2] - rect[0]) / 2,
        rect[1] + (rect[3] - rect[1]) / 2,
    );
    let (display, monitor) = monitors
        .iter()
        .enumerate()
        .find(|(_, m)| contains([m.left, m.top, m.right, m.bottom], x, y))?;
    let points = |pixels: i32| f64::from(pixels) / monitor.scale;
    Some(Place {
        display,
        x: points(rect[0] - monitor.left),
        y: points(rect[1] - monitor.top),
        width: points(rect[2] - rect[0]),
        height: points(rect[3] - rect[1]),
    })
}

#[cfg(not(windows))]
pub fn read() -> Option<Reading> {
    None
}

#[cfg(windows)]
pub use windows::read;

#[cfg(windows)]
mod windows {
    use super::{Monitor, Reading, Rect, contains, place, sort};
    use std::ffi::c_void;
    use std::sync::Mutex;
    use std::time::{Duration, Instant};

    type Handle = *mut c_void;
    type Bool = i32;

    /// The id NSH gives the icon.
    const ICON_ID: u32 = 1;
    /// How long to wait before looking again for a window that has the icon.
    const SEARCH_PAUSE: Duration = Duration::from_secs(2);
    const MONITORINFOF_PRIMARY: u32 = 1;
    const MDT_EFFECTIVE_DPI: i32 = 0;
    const MOUSE_BUTTONS: [i32; 3] = [0x01, 0x02, 0x04];

    #[repr(C)]
    #[derive(Default)]
    struct Point {
        x: i32,
        y: i32,
    }

    #[repr(C)]
    struct NotifyIconIdentifier {
        size: u32,
        window: Handle,
        id: u32,
        guid: [u32; 4],
    }

    #[repr(C)]
    struct MonitorInfo {
        size: u32,
        area: Rect,
        work: Rect,
        flags: u32,
    }

    #[link(name = "user32")]
    unsafe extern "system" {
        fn GetCursorPos(point: *mut Point) -> Bool;
        fn GetAsyncKeyState(key: i32) -> i16;
        fn EnumWindows(
            visit: unsafe extern "system" fn(Handle, isize) -> Bool,
            data: isize,
        ) -> Bool;
        fn GetWindowThreadProcessId(window: Handle, process: *mut u32) -> u32;
        fn EnumDisplayMonitors(
            dc: Handle,
            clip: *const Rect,
            visit: unsafe extern "system" fn(Handle, Handle, *mut Rect, isize) -> Bool,
            data: isize,
        ) -> Bool;
        fn GetMonitorInfoW(monitor: Handle, info: *mut MonitorInfo) -> Bool;
    }

    #[link(name = "shell32")]
    unsafe extern "system" {
        fn Shell_NotifyIconGetRect(id: *const NotifyIconIdentifier, rect: *mut Rect) -> i32;
    }

    #[link(name = "shcore")]
    unsafe extern "system" {
        fn GetDpiForMonitor(monitor: Handle, kind: i32, x: *mut u32, y: *mut u32) -> i32;
    }

    /// The window that has the icon, and when it was last looked for.
    static OWNER: Mutex<(usize, Option<Instant>)> = Mutex::new((0, None));

    /// The icon of `window`. Only `S_OK` counts: any other success is about an icon that does not show.
    fn icon_of(window: Handle) -> Option<Rect> {
        let id = NotifyIconIdentifier {
            size: size_of::<NotifyIconIdentifier>() as u32,
            window,
            id: ICON_ID,
            guid: [0; 4],
        };
        let mut rect = [0; 4];
        // SAFETY: a complete structure of its own size and a local out value.
        let result = unsafe { Shell_NotifyIconGetRect(&id, &mut rect) };
        (result == 0 && rect[2] > rect[0] && rect[3] > rect[1]).then_some(rect)
    }

    fn icon() -> Option<Rect> {
        let mut owner = OWNER.lock().ok()?;
        if owner.0 != 0
            && let Some(rect) = icon_of(owner.0 as Handle)
        {
            return Some(rect);
        }
        if owner.1.is_some_and(|at| at.elapsed() < SEARCH_PAUSE) {
            return None;
        }
        owner.1 = Some(Instant::now());
        let found = windows_of_app()
            .into_iter()
            .find_map(|window| icon_of(window).map(|rect| (window, rect)));
        owner.0 = found.map_or(0, |(window, _)| window as usize);
        found.map(|(_, rect)| rect)
    }

    fn windows_of_app() -> Vec<Handle> {
        unsafe extern "system" fn visit(window: Handle, data: isize) -> Bool {
            let mut process = 0;
            // SAFETY: `data` is the vector below, alive during the enumeration.
            unsafe {
                GetWindowThreadProcessId(window, &mut process);
                if process == std::process::id() {
                    (*(data as *mut Vec<Handle>)).push(window);
                }
            }
            1
        }
        let mut found: Vec<Handle> = Vec::new();
        // SAFETY: `visit` runs only during the call, with this vector.
        unsafe { EnumWindows(visit, &mut found as *mut Vec<Handle> as isize) };
        found
    }

    fn monitors() -> Vec<Monitor> {
        unsafe extern "system" fn visit(
            monitor: Handle,
            _: Handle,
            _: *mut Rect,
            data: isize,
        ) -> Bool {
            let mut info = MonitorInfo {
                size: size_of::<MonitorInfo>() as u32,
                area: [0; 4],
                work: [0; 4],
                flags: 0,
            };
            let (mut dpi, mut dpi_y) = (96, 96);
            // SAFETY: complete structures and local out values; `data` is the vector below.
            unsafe {
                if GetMonitorInfoW(monitor, &mut info) == 0 {
                    return 1;
                }
                if GetDpiForMonitor(monitor, MDT_EFFECTIVE_DPI, &mut dpi, &mut dpi_y) != 0 || dpi == 0 {
                    dpi = 96;
                }
                let [left, top, right, bottom] = info.area;
                (*(data as *mut Vec<Monitor>)).push(Monitor {
                    left,
                    top,
                    right,
                    bottom,
                    scale: f64::from(dpi) / 96.0,
                    primary: info.flags & MONITORINFOF_PRIMARY != 0,
                });
            }
            1
        }
        let mut found: Vec<Monitor> = Vec::new();
        // SAFETY: `visit` runs only during the call, with this vector.
        unsafe {
            EnumDisplayMonitors(
                std::ptr::null_mut(),
                std::ptr::null(),
                visit,
                &mut found as *mut Vec<Monitor> as isize,
            )
        };
        sort(&mut found);
        found
    }

    fn cached_monitors() -> Vec<Monitor> {
        use std::sync::{Mutex, OnceLock};
        use std::time::{Duration, Instant};

        static CACHE: OnceLock<Mutex<Option<(Instant, Vec<Monitor>)>>> = OnceLock::new();
        let cell = CACHE.get_or_init(|| Mutex::new(None));
        if let Ok(mut guard) = cell.lock() {
            if let Some((at, ref list)) = *guard {
                if at.elapsed() < Duration::from_secs(2) {
                    return list.clone();
                }
            }
            let fresh = monitors();
            *guard = Some((Instant::now(), fresh.clone()));
            return fresh;
        }
        monitors()
    }

    pub fn read() -> Option<Reading> {
        // Asked every time: the state's lowest bit is about the time since it was last asked.
        let pressed = MOUSE_BUTTONS
            .iter()
            // SAFETY: a plain query.
            .filter(|key| unsafe { GetAsyncKeyState(**key) } as u16 & 0x8001 != 0)
            .count()
            > 0;
        let mut point = Point::default();
        // SAFETY: a local out value.
        if unsafe { GetCursorPos(&mut point) } == 0 {
            return None;
        }
        let icon = icon()?;
        let monitors = cached_monitors();
        Some(Reading {
            over: contains(icon, point.x, point.y),
            pressed,
            icon: place(&monitors, icon)?,
            pointer: place(&monitors, [point.x, point.y, point.x, point.y])?,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn monitor(rect: Rect, scale: f64, primary: bool) -> Monitor {
        Monitor {
            left: rect[0],
            top: rect[1],
            right: rect[2],
            bottom: rect[3],
            scale,
            primary,
        }
    }

    #[test]
    fn places_are_in_points_of_their_own_monitor() {
        let mut monitors = [
            monitor([-1920, 0, 0, 1080], 1.0, false),
            monitor([0, 0, 2880, 1800], 1.5, true),
        ];
        sort(&mut monitors);
        assert!(monitors[0].primary);
        let icon = place(&monitors, [2700, 1740, 2736, 1776]).unwrap();
        assert_eq!((icon.display, icon.x, icon.y, icon.width), (0, 1800.0, 1160.0, 24.0));
        let pointer = place(&monitors, [-1920, 10, -1920, 10]).unwrap();
        assert_eq!((pointer.display, pointer.x, pointer.y), (1, 0.0, 10.0));
        assert_eq!(place(&monitors, [5000, 0, 5000, 0]), None);
    }

    #[test]
    fn a_rectangle_ends_before_its_right_and_bottom_edge() {
        assert!(contains([0, 0, 10, 10], 0, 9));
        assert!(!contains([0, 0, 10, 10], 10, 9));
    }
}
