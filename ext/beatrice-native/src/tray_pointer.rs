//! Whether the pointer rests on the app's tray icon on Windows. `nsh/desktop`'s `Tray` reports presses only, so
//! this asks the shell where the icon is and compares it with the pointer.
//!
//! NSH puts the icon on the app's main window under the id 1 (`nsh-platform-windows`, `tray.rs`) with
//! `NOTIFYICON_VERSION_4` and `uCallbackMessage = WM_APP + 6`. Should that change, no icon is found and nothing
//! is reported. On Windows 11, `Shell_NotifyIconGetRect` still returns `S_OK` with the `^` overflow chevron's
//! rectangle while the icon is hidden in the closed overflow area, so `over` is gated on real `WM_NSH_TRAY`
//! hover notifications observed via thread-local hooks on the icon window's UI thread.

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

/// The id NSH gives the tray icon.
pub const ICON_ID: u32 = 1;
pub const WM_MOUSEMOVE: u32 = 0x0200;
pub const NIN_POPUPOPEN: u32 = 0x0406;
pub const NIN_POPUPCLOSE: u32 = 0x0407;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TrayEvent {
    Hover,
    Leave,
    Other,
}

/// Classifies a `WM_NSH_TRAY` callback message for both `NOTIFYICON_VERSION_4` and legacy v0 layouts.
pub fn classify_tray_message(wparam: usize, lparam: isize) -> TrayEvent {
    let lp = lparam as usize;
    let event = (lp & 0xFFFF) as u32;
    let icon_id = ((lp >> 16) & 0xFFFF) as u32;
    let for_icon = icon_id == ICON_ID || (icon_id == 0 && (wparam as u32) == ICON_ID);
    if !for_icon {
        return TrayEvent::Other;
    }
    match event {
        WM_MOUSEMOVE | NIN_POPUPOPEN => TrayEvent::Hover,
        NIN_POPUPCLOSE => TrayEvent::Leave,
        _ => TrayEvent::Other,
    }
}

/// Gates `over` on real shell hover events so Windows 11's overflow chevron rect never triggers a hover.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct HoverTracker {
    last_event_seq: u64,
    active_rect: Option<Rect>,
}

impl HoverTracker {
    pub const fn new() -> Self {
        Self {
            last_event_seq: 0,
            active_rect: None,
        }
    }

    pub fn reset(&mut self, event_token: u64) {
        self.last_event_seq = event_token >> 1;
        self.active_rect = None;
    }

    pub fn update(&mut self, event_token: u64, icon: Rect, x: i32, y: i32) -> bool {
        let event_seq = event_token >> 1;
        let is_hover = (event_token & 1) != 0;
        let changed = event_seq != self.last_event_seq;
        self.last_event_seq = event_seq;
        let inside = contains(icon, x, y);
        if changed {
            if is_hover && inside {
                self.active_rect = Some(icon);
                true
            } else {
                self.active_rect = None;
                false
            }
        } else if self.active_rect == Some(icon) && inside {
            true
        } else {
            self.active_rect = None;
            false
        }
    }
}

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
    use super::{
        HoverTracker, ICON_ID, Monitor, Reading, Rect, TrayEvent, classify_tray_message, place,
        sort,
    };
    use std::ffi::c_void;
    use std::sync::Mutex;
    use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
    use std::time::{Duration, Instant};

    pub(super) type Handle = *mut c_void;
    pub(super) type Bool = i32;
    type HookProc = unsafe extern "system" fn(code: i32, wparam: usize, lparam: isize) -> isize;

    /// `WM_APP + 6`: the callback message NSH registers for the tray icon (`nsh-platform-windows`, `window.rs`).
    const WM_APP: u32 = 0x8000;
    pub(super) const WM_NSH_TRAY: u32 = WM_APP + 6;
    const PM_REMOVE: usize = 0x0001;
    const WH_GETMESSAGE: i32 = 3;
    const WH_CALLWNDPROC: i32 = 4;
    /// How long to wait before looking again for a window that has the icon.
    const SEARCH_PAUSE: Duration = Duration::from_secs(2);
    const MONITORINFOF_PRIMARY: u32 = 1;
    const MDT_EFFECTIVE_DPI: i32 = 0;
    const MOUSE_BUTTONS: [i32; 3] = [0x01, 0x02, 0x04];

    #[repr(C)]
    #[derive(Default)]
    pub(super) struct Point {
        x: i32,
        y: i32,
    }

    #[repr(C)]
    pub(super) struct Msg {
        pub(super) hwnd: Handle,
        pub(super) message: u32,
        pub(super) wparam: usize,
        pub(super) lparam: isize,
        pub(super) time: u32,
        pub(super) pt: Point,
    }

    /// Win32 `CWPSTRUCT` (field order is reversed relative to `MSG`).
    #[repr(C)]
    struct CwpStruct {
        lparam: isize,
        wparam: usize,
        message: u32,
        hwnd: Handle,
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
        fn SetWindowsHookExW(
            id_hook: i32,
            lpfn: HookProc,
            hmod: Handle,
            thread_id: u32,
        ) -> Handle;
        fn CallNextHookEx(hhk: Handle, code: i32, wparam: usize, lparam: isize) -> isize;
        pub(super) fn UnhookWindowsHookEx(hhk: Handle) -> Bool;
    }

    #[link(name = "shell32")]
    unsafe extern "system" {
        fn Shell_NotifyIconGetRect(id: *const NotifyIconIdentifier, rect: *mut Rect) -> i32;
    }

    #[link(name = "shcore")]
    unsafe extern "system" {
        fn GetDpiForMonitor(monitor: Handle, kind: i32, x: *mut u32, y: *mut u32) -> i32;
    }

    /// Lock-free state shared with the UI-thread hook callbacks (hooks must never acquire a `Mutex`).
    pub(super) static TARGET_HWND: AtomicUsize = AtomicUsize::new(0);
    /// Packed `(seq << 1) | u64::from(is_hover)`.
    pub(super) static LAST_EVENT: AtomicU64 = AtomicU64::new(0);

    fn record_event(is_hover: bool) {
        let mut cur = LAST_EVENT.load(Ordering::Relaxed);
        loop {
            let next = ((cur >> 1).wrapping_add(1) << 1) | u64::from(is_hover);
            match LAST_EVENT.compare_exchange_weak(cur, next, Ordering::Release, Ordering::Relaxed)
            {
                Ok(_) => return,
                Err(actual) => cur = actual,
            }
        }
    }

    fn observe_message(hwnd: Handle, message: u32, wparam: usize, lparam: isize) {
        if message != WM_NSH_TRAY {
            return;
        }
        let target = TARGET_HWND.load(Ordering::Acquire);
        if target == 0 || hwnd as usize != target {
            return;
        }
        match classify_tray_message(wparam, lparam) {
            TrayEvent::Hover => record_event(true),
            TrayEvent::Leave => record_event(false),
            TrayEvent::Other => {}
        }
    }

    unsafe extern "system" fn getmsg_hook(code: i32, wparam: usize, lparam: isize) -> isize {
        if code >= 0 && (wparam & PM_REMOVE) != 0 && lparam != 0 {
            // SAFETY: when `code >= 0`, Win32 guarantees `lparam` points to a valid `MSG`.
            let msg = unsafe { &*(lparam as *const Msg) };
            observe_message(msg.hwnd, msg.message, msg.wparam, msg.lparam);
        }
        // SAFETY: chaining to the next hook in the thread's hook chain.
        unsafe { CallNextHookEx(std::ptr::null_mut(), code, wparam, lparam) }
    }

    unsafe extern "system" fn callwnd_hook(code: i32, wparam: usize, lparam: isize) -> isize {
        if code >= 0 && lparam != 0 {
            // SAFETY: when `code >= 0`, Win32 guarantees `lparam` points to a valid `CWPSTRUCT`.
            let cwp = unsafe { &*(lparam as *const CwpStruct) };
            observe_message(cwp.hwnd, cwp.message, cwp.wparam, cwp.lparam);
        }
        // SAFETY: chaining to the next hook in the thread's hook chain.
        unsafe { CallNextHookEx(std::ptr::null_mut(), code, wparam, lparam) }
    }

    pub(super) fn install_hooks(tid: u32) -> (Handle, Handle) {
        // SAFETY: same-process thread hooks with `hmod = NULL` and static hook procedures.
        unsafe {
            let h_getmsg = SetWindowsHookExW(WH_GETMESSAGE, getmsg_hook, std::ptr::null_mut(), tid);
            let h_callwnd =
                SetWindowsHookExW(WH_CALLWNDPROC, callwnd_hook, std::ptr::null_mut(), tid);
            (h_getmsg, h_callwnd)
        }
    }

    struct OwnerState {
        hwnd: usize,
        searched_at: Option<Instant>,
        hooked_tid: u32,
        getmsg_hook: usize,
        callwnd_hook: usize,
        tracker: HoverTracker,
    }

    impl OwnerState {
        const fn new() -> Self {
            Self {
                hwnd: 0,
                searched_at: None,
                hooked_tid: 0,
                getmsg_hook: 0,
                callwnd_hook: 0,
                tracker: HoverTracker::new(),
            }
        }

        fn unhook(&mut self) {
            // SAFETY: only called with handles returned by `SetWindowsHookExW` and cleared immediately.
            unsafe {
                if self.getmsg_hook != 0 {
                    let _ = UnhookWindowsHookEx(self.getmsg_hook as Handle);
                    self.getmsg_hook = 0;
                }
                if self.callwnd_hook != 0 {
                    let _ = UnhookWindowsHookEx(self.callwnd_hook as Handle);
                    self.callwnd_hook = 0;
                }
            }
            self.hooked_tid = 0;
        }

        fn attach_window(&mut self, hwnd: Handle) {
            let mut pid = 0;
            // SAFETY: plain query with a local out value.
            let tid = unsafe { GetWindowThreadProcessId(hwnd, &mut pid) };
            if self.hwnd != hwnd as usize {
                self.hwnd = hwnd as usize;
                TARGET_HWND.store(hwnd as usize, Ordering::Release);
                self.tracker.reset(LAST_EVENT.load(Ordering::Acquire));
            }
            if tid != 0
                && pid == std::process::id()
                && (self.hooked_tid != tid || (self.getmsg_hook == 0 && self.callwnd_hook == 0))
            {
                self.unhook();
                self.tracker.reset(LAST_EVENT.load(Ordering::Acquire));
                let (h_getmsg, h_callwnd) = install_hooks(tid);
                self.hooked_tid = tid;
                self.getmsg_hook = h_getmsg as usize;
                self.callwnd_hook = h_callwnd as usize;
            }
        }

        fn clear_window(&mut self) {
            if self.hwnd != 0 {
                self.hwnd = 0;
                TARGET_HWND.store(0, Ordering::Release);
                self.tracker.reset(LAST_EVENT.load(Ordering::Acquire));
            }
            self.unhook();
        }
    }

    /// The window that has the icon, its thread hooks, and when it was last looked for.
    static OWNER: Mutex<OwnerState> = Mutex::new(OwnerState::new());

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

    fn locate_icon(owner: &mut OwnerState) -> Option<Rect> {
        if owner.hwnd != 0 {
            let hwnd = owner.hwnd as Handle;
            if let Some(rect) = icon_of(hwnd) {
                owner.attach_window(hwnd);
                return Some(rect);
            }
            owner.clear_window();
        }
        if owner.searched_at.is_some_and(|at| at.elapsed() < SEARCH_PAUSE) {
            return None;
        }
        owner.searched_at = Some(Instant::now());
        let (window, rect) = windows_of_app()
            .into_iter()
            .find_map(|window| icon_of(window).map(|rect| (window, rect)))?;
        owner.attach_window(window);
        Some(rect)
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
        let (icon, over) = {
            let mut owner = OWNER.lock().ok()?;
            let rect = locate_icon(&mut owner)?;
            let over = owner
                .tracker
                .update(LAST_EVENT.load(Ordering::Acquire), rect, point.x, point.y);
            (rect, over)
        };
        let monitors = cached_monitors();
        Some(Reading {
            over,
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

    fn token(seq: u64, is_hover: bool) -> u64 {
        (seq << 1) | u64::from(is_hover)
    }

    fn v4_lparam(event: u32, icon_id: u32) -> isize {
        ((event & 0xFFFF) | ((icon_id & 0xFFFF) << 16)) as isize
    }

    #[test]
    fn classifies_v4_and_legacy_tray_messages() {
        assert_eq!(
            classify_tray_message(0, v4_lparam(WM_MOUSEMOVE, ICON_ID)),
            TrayEvent::Hover
        );
        assert_eq!(
            classify_tray_message(0, v4_lparam(NIN_POPUPOPEN, ICON_ID)),
            TrayEvent::Hover
        );
        assert_eq!(
            classify_tray_message(0, v4_lparam(NIN_POPUPCLOSE, ICON_ID)),
            TrayEvent::Leave
        );
        // NIN_SELECT (0x0400) and WM_CONTEXTMENU (0x007B) are neither hover nor leave.
        assert_eq!(classify_tray_message(0, v4_lparam(0x0400, ICON_ID)), TrayEvent::Other);
        assert_eq!(classify_tray_message(0, v4_lparam(0x007B, ICON_ID)), TrayEvent::Other);
        // Wrong icon ID is ignored in both v4 and legacy formats.
        assert_eq!(classify_tray_message(0, v4_lparam(WM_MOUSEMOVE, 2)), TrayEvent::Other);
        assert_eq!(classify_tray_message(2, WM_MOUSEMOVE as isize), TrayEvent::Other);
        // Legacy pre-NIM_SETVERSION format: wparam carries icon id, lparam carries message.
        assert_eq!(
            classify_tray_message(ICON_ID as usize, WM_MOUSEMOVE as isize),
            TrayEvent::Hover
        );
        assert_eq!(
            classify_tray_message(ICON_ID as usize, NIN_POPUPCLOSE as isize),
            TrayEvent::Leave
        );
    }

    #[test]
    fn hover_ignores_overflow_chevron_without_shell_event() {
        let chevron = [2109, 1368, 2157, 1440];
        let mut tracker = HoverTracker::new();
        assert!(!tracker.update(0, chevron, 2130, 1400));
        assert!(!tracker.update(0, chevron, 2130, 1400));
        assert!(!tracker.update(0, chevron, 2135, 1410));
    }

    #[test]
    fn hover_opens_on_shell_mousemove_and_stays_during_dwell_until_leave_or_rect_jump() {
        let icon = [100, 100, 132, 132];
        let chevron = [2109, 1368, 2157, 1440];
        let mut tracker = HoverTracker::new();

        // 1. Shell hover event while pointer is inside icon rect activates hover.
        assert!(tracker.update(token(1, true), icon, 110, 110));
        // 2. Subsequent dwell polls with unchanged token and pointer still inside stay active.
        assert!(tracker.update(token(1, true), icon, 115, 115));
        assert!(tracker.update(token(1, true), icon, 115, 115));
        // 3. Overflow flyout closes and rect jumps to chevron: clears active hover and stays false on chevron.
        assert!(!tracker.update(token(1, true), chevron, 115, 115));
        assert!(!tracker.update(token(1, true), chevron, 2130, 1400));
        // 4. Spurious hover event while pointer is outside icon rect is ignored.
        assert!(!tracker.update(token(2, true), icon, 2130, 1400));
        // Re-enter legitimately, then receive NIN_POPUPCLOSE while still inside rect.
        assert!(tracker.update(token(3, true), icon, 112, 112));
        // 5. Leave event clears active hover even when cursor remains inside rect.
        assert!(!tracker.update(token(4, false), icon, 112, 112));
        // 6. reset() clears active hover without waiting for another event.
        assert!(tracker.update(token(5, true), icon, 112, 112));
        tracker.reset(token(5, true));
        assert!(!tracker.update(token(5, true), icon, 112, 112));
    }

    #[cfg(windows)]
    #[test]
    fn thread_hooks_observe_posted_and_sent_tray_messages() {
        use std::sync::atomic::Ordering;
        use std::sync::mpsc;
        use std::time::{Duration, Instant};

        use super::windows::{
            Bool, Handle, LAST_EVENT, Msg, Point, TARGET_HWND, UnhookWindowsHookEx, WM_NSH_TRAY,
            install_hooks,
        };

        const WM_QUIT: u32 = 0x0012;

        #[link(name = "user32")]
        unsafe extern "system" {
            fn CreateWindowExW(
                ex_style: u32,
                class_name: *const u16,
                window_name: *const u16,
                style: u32,
                x: i32,
                y: i32,
                width: i32,
                height: i32,
                parent: Handle,
                menu: Handle,
                instance: Handle,
                param: Handle,
            ) -> Handle;
            fn DestroyWindow(hwnd: Handle) -> Bool;
            fn GetMessageW(msg: *mut Msg, hwnd: Handle, min: u32, max: u32) -> i32;
            fn DispatchMessageW(msg: *const Msg) -> isize;
            fn PostMessageW(hwnd: Handle, msg: u32, wparam: usize, lparam: isize) -> Bool;
            fn SendMessageW(hwnd: Handle, msg: u32, wparam: usize, lparam: isize) -> isize;
            fn PostThreadMessageW(thread_id: u32, msg: u32, wparam: usize, lparam: isize) -> Bool;
        }

        #[link(name = "kernel32")]
        unsafe extern "system" {
            fn GetCurrentThreadId() -> u32;
        }

        struct Guard {
            tid: u32,
            h_getmsg: Handle,
            h_callwnd: Handle,
            thread: Option<std::thread::JoinHandle<()>>,
        }

        impl Drop for Guard {
            fn drop(&mut self) {
                TARGET_HWND.store(0, Ordering::Release);
                // SAFETY: cleanup of handles created by this test.
                unsafe {
                    if !self.h_getmsg.is_null() {
                        let _ = UnhookWindowsHookEx(self.h_getmsg);
                    }
                    if !self.h_callwnd.is_null() {
                        let _ = UnhookWindowsHookEx(self.h_callwnd);
                    }
                    let _ = PostThreadMessageW(self.tid, WM_QUIT, 0, 0);
                }
                if let Some(handle) = self.thread.take() {
                    let _ = handle.join();
                }
                LAST_EVENT.store(0, Ordering::Release);
            }
        }

        let (tx, rx) = mpsc::channel();
        let thread = std::thread::spawn(move || {
            let class: Vec<u16> = "STATIC\0".encode_utf16().collect();
            let title: Vec<u16> = "tray-hook-test\0".encode_utf16().collect();
            // SAFETY: creating a hidden test window owned by this thread.
            let hwnd = unsafe {
                CreateWindowExW(
                    0,
                    class.as_ptr(),
                    title.as_ptr(),
                    0,
                    0,
                    0,
                    0,
                    0,
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                )
            };
            assert!(!hwnd.is_null());
            // SAFETY: plain query.
            let tid = unsafe { GetCurrentThreadId() };
            tx.send((tid, hwnd as usize)).unwrap();
            let mut msg = Msg {
                hwnd: std::ptr::null_mut(),
                message: 0,
                wparam: 0,
                lparam: 0,
                time: 0,
                pt: Point::default(),
            };
            // SAFETY: standard message loop until `WM_QUIT`.
            unsafe {
                while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {
                    DispatchMessageW(&msg);
                }
                let _ = DestroyWindow(hwnd);
            }
        });

        let (ui_tid, hwnd_raw) = rx.recv().unwrap();
        let hwnd = hwnd_raw as Handle;
        TARGET_HWND.store(hwnd_raw, Ordering::Release);
        LAST_EVENT.store(0, Ordering::Release);
        let (h_getmsg, h_callwnd) = install_hooks(ui_tid);
        let _guard = Guard {
            tid: ui_tid,
            h_getmsg,
            h_callwnd,
            thread: Some(thread),
        };
        assert!(!h_getmsg.is_null(), "WH_GETMESSAGE hook failed to install");
        assert!(!h_callwnd.is_null(), "WH_CALLWNDPROC hook failed to install");

        let wait_for_event = |prev_seq: u64, expected_hover: bool| {
            let deadline = Instant::now() + Duration::from_secs(2);
            loop {
                let tok = LAST_EVENT.load(Ordering::Acquire);
                let seq = tok >> 1;
                if seq > prev_seq {
                    assert_eq!((tok & 1) != 0, expected_hover);
                    return seq;
                }
                assert!(Instant::now() < deadline, "timed out waiting for tray hook event");
                std::thread::sleep(Duration::from_millis(5));
            }
        };

        // 1. Posted WM_NSH_TRAY with WM_MOUSEMOVE for ICON_ID -> Hover.
        // SAFETY: sending message to live window owned by the test thread.
        assert!(unsafe { PostMessageW(hwnd, WM_NSH_TRAY, 0, v4_lparam(WM_MOUSEMOVE, ICON_ID)) } != 0);
        let seq1 = wait_for_event(0, true);

        // 2. Sent WM_NSH_TRAY with NIN_POPUPCLOSE for ICON_ID -> Leave.
        // SAFETY: synchronous send to live window owned by the test thread.
        unsafe {
            let _ = SendMessageW(hwnd, WM_NSH_TRAY, 0, v4_lparam(NIN_POPUPCLOSE, ICON_ID));
        }
        let seq2 = wait_for_event(seq1, false);

        // 3. Posted WM_NSH_TRAY with wrong icon ID (2) -> ignored (FIFO followed by valid Leave advances seq by exactly 1).
        // SAFETY: posting messages to live window owned by the test thread.
        assert!(unsafe { PostMessageW(hwnd, WM_NSH_TRAY, 0, v4_lparam(WM_MOUSEMOVE, 2)) } != 0);
        assert!(unsafe { PostMessageW(hwnd, WM_NSH_TRAY, 0, v4_lparam(NIN_POPUPCLOSE, ICON_ID)) } != 0);
        let seq3 = wait_for_event(seq2, false);
        assert_eq!(seq3, seq2 + 1, "wrong icon ID message must not advance LAST_EVENT");
    }
}
