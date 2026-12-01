//! Move or snap an app window without changing the foreground window.
use super::model::{Position, Rect, region_rect, relocate};
use super::windows::{Monitor, monitors, rect};
use std::mem::size_of;
use std::sync::{LazyLock, Mutex};
use windows::Win32::Foundation::{HWND, RECT};
use windows::Win32::Graphics::Dwm::{DWMWA_EXTENDED_FRAME_BOUNDS, DwmGetWindowAttribute};
use windows::Win32::Graphics::Gdi::{MONITOR_DEFAULTTONEAREST, MonitorFromWindow};
use windows::Win32::UI::WindowsAndMessaging::{
    GWL_EXSTYLE, GetWindowLongPtrW, GetWindowPlacement, GetWindowRect, HWND_NOTOPMOST,
    HWND_TOPMOST, IsIconic, IsWindow, IsWindowVisible, IsZoomed, SW_MAXIMIZE, SW_SHOWNOACTIVATE,
    SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, SetWindowPlacement, SetWindowPos,
    ShowWindow, WINDOWPLACEMENT, WS_EX_TOOLWINDOW, WS_EX_TOPMOST,
};

/// Windows temporarily promoted to topmost so a split companion sits above the Windows taskbar.
static SPLIT_TOPMOST: LazyLock<Mutex<Vec<isize>>> = LazyLock::new(|| Mutex::new(Vec::new()));

pub fn matches_monitor(monitor: &Monitor, id: &str) -> bool {
    (!monitor.path.is_empty() && monitor.path.eq_ignore_ascii_case(id))
        || monitor.name.eq_ignore_ascii_case(id)
}

fn is_topmost(win: HWND) -> bool {
    (unsafe { GetWindowLongPtrW(win, GWL_EXSTYLE) } as u32 & WS_EX_TOPMOST.0) != 0
}

fn track_split_topmost(win: HWND) -> bool {
    if !unsafe { IsWindowVisible(win) }.as_bool() || unsafe { IsIconic(win) }.as_bool() {
        return false;
    }
    let raw = win.0 as isize;
    if let Ok(mut tracked) = SPLIT_TOPMOST.lock() {
        tracked.retain(|&id| unsafe { IsWindow(Some(HWND(id as *mut _))) }.as_bool());
        if !tracked.contains(&raw) && !is_topmost(win) {
            tracked.push(raw);
        }
    }
    true
}

pub fn release_split_topmost() {
    release_split_topmost_except(&[]);
}

pub fn release_split_topmost_except(keep: &[HWND]) {
    let keep_ids: Vec<isize> = keep.iter().map(|win| win.0 as isize).collect();
    let released = match SPLIT_TOPMOST.lock() {
        Ok(mut tracked) => {
            let mut released = Vec::new();
            tracked.retain(|&id| {
                if keep_ids.contains(&id) {
                    true
                } else {
                    released.push(id);
                    false
                }
            });
            released
        }
        Err(_) => return,
    };
    for raw in released {
        let handle = HWND(raw as *mut _);
        if unsafe { IsWindow(Some(handle)) }.as_bool() {
            let _ = unsafe {
                SetWindowPos(
                    handle,
                    Some(HWND_NOTOPMOST),
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                )
            };
        }
    }
}

/// Keeps visible split-companion windows above an Explorer taskbar that re-raised itself.
pub fn check_split_topmost() {
    let handles: Vec<HWND> = match SPLIT_TOPMOST.lock() {
        Ok(mut tracked) => {
            tracked.retain(|&id| unsafe { IsWindow(Some(HWND(id as *mut _))) }.as_bool());
            tracked.iter().map(|&id| HWND(id as *mut _)).collect()
        }
        Err(_) => return,
    };
    for handle in handles {
        if crate::dashboard::z_order::visible_topmost(handle)
            && crate::dashboard::z_order::taskbar_above(handle)
        {
            let _ = unsafe {
                SetWindowPos(
                    handle,
                    Some(HWND_TOPMOST),
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                )
            };
        }
    }
}

pub fn place(
    win: HWND,
    display: Option<&str>,
    position: Option<Position>,
    split_size: Option<u8>,
) -> Result<(), String> {
    let Some(pos) = position else {
        return match display {
            Some(id) => move_to(win, id),
            None => Ok(()),
        };
    };
    let screens = monitors();
    let target = match display {
        Some(id) => screens.iter().find(|monitor| matches_monitor(monitor, id)),
        None => {
            let current = unsafe { MonitorFromWindow(win, MONITOR_DEFAULTTONEAREST) };
            screens.iter().find(|monitor| monitor.handle == current)
        }
    };
    let Some(target) = target else {
        return Ok(());
    };
    if pos == Position::Full {
        if unsafe { MonitorFromWindow(win, MONITOR_DEFAULTTONEAREST) } != target.handle {
            move_to_monitor(win, &screens, target)?;
        }
        if unsafe { IsWindowVisible(win) }.as_bool() && !unsafe { IsZoomed(win) }.as_bool() {
            let _ = unsafe { ShowWindow(win, SW_MAXIMIZE) };
        }
        return Ok(());
    }
    // Split snaps partition the full monitor rectangle alongside the dashboard so both cover the taskbar.
    let area = if split_size.is_some() {
        target.rect
    } else {
        target.work
    };
    let topmost = split_size.is_some() && track_split_topmost(win);
    let desired = region_rect(area, pos, split_size.unwrap_or(50));
    unmaximize(win)?;
    let before = unsafe { MonitorFromWindow(win, MONITOR_DEFAULTTONEAREST) };
    position_window(win, expand_for_frame(desired, frame_insets(win)), topmost)?;
    // Moving across monitors with different DPI scales both the rect and DWM's invisible border.
    let expected = expand_for_frame(desired, frame_insets(win));
    let mut actual = RECT::default();
    if unsafe { MonitorFromWindow(win, MONITOR_DEFAULTTONEAREST) } != before
        || unsafe { GetWindowRect(win, &mut actual) }.is_ok_and(|_| rect(actual) != expected)
    {
        position_window(win, expected, topmost)?;
    }
    Ok(())
}

pub fn move_to(win: HWND, path: &str) -> Result<(), String> {
    let screens = monitors();
    // Resolve the stored device path on every pass; enumeration order and handles can change.
    let Some(target) = screens
        .iter()
        .find(|monitor| matches_monitor(monitor, path))
    else {
        return Ok(());
    };
    move_to_monitor(win, &screens, target)
}

fn move_to_monitor(win: HWND, screens: &[Monitor], target: &Monitor) -> Result<(), String> {
    let source = unsafe { MonitorFromWindow(win, MONITOR_DEFAULTTONEAREST) };
    if source == target.handle {
        return Ok(());
    }
    let Some(source) = screens.iter().find(|monitor| monitor.handle == source) else {
        return Ok(());
    };
    let mut bounds = RECT::default();
    unsafe { GetWindowRect(win, &mut bounds) }.map_err(|error| error.message())?;
    let maximized = unsafe { IsZoomed(win) }.as_bool();
    if rect(bounds) == source.rect && !maximized {
        // Preserve borderless fullscreen on the destination monitor.
        return position_window(win, target.rect, false);
    }
    let mut placement = WINDOWPLACEMENT {
        length: size_of::<WINDOWPLACEMENT>() as u32,
        ..Default::default()
    };
    unsafe { GetWindowPlacement(win, &mut placement) }.map_err(|error| error.message())?;
    // Tool windows use screen coordinates; other placements use workspace coordinates.
    let tool = unsafe { GetWindowLongPtrW(win, GWL_EXSTYLE) } as u32 & WS_EX_TOOLWINDOW.0 != 0;
    let offset = |monitor: &Monitor| {
        if tool {
            (0, 0)
        } else {
            (
                monitor.work.left - monitor.rect.left,
                monitor.work.top - monitor.rect.top,
            )
        }
    };
    let (sx, sy) = offset(source);
    let normal = rect(placement.rcNormalPosition);
    let screen = Rect {
        left: normal.left + sx,
        top: normal.top + sy,
        right: normal.right + sx,
        bottom: normal.bottom + sy,
    };
    let moved = relocate(screen, source.work, target.work);
    if maximized {
        let mut restored = placement;
        restored.showCmd = SW_SHOWNOACTIVATE.0 as u32;
        restored.flags = Default::default();
        unsafe { SetWindowPlacement(win, &restored) }.map_err(|error| error.message())?;
    }
    position_window(win, moved, false)?;
    if maximized {
        let (tx, ty) = offset(target);
        placement.rcNormalPosition = RECT {
            left: moved.left - tx,
            top: moved.top - ty,
            right: moved.right - tx,
            bottom: moved.bottom - ty,
        };
        unsafe { SetWindowPlacement(win, &placement) }.map_err(|error| error.message())?;
    }
    Ok(())
}

fn unmaximize(win: HWND) -> Result<(), String> {
    if !unsafe { IsZoomed(win) }.as_bool() {
        return Ok(());
    }
    let mut placement = WINDOWPLACEMENT {
        length: size_of::<WINDOWPLACEMENT>() as u32,
        ..Default::default()
    };
    unsafe { GetWindowPlacement(win, &mut placement) }.map_err(|error| error.message())?;
    placement.showCmd = SW_SHOWNOACTIVATE.0 as u32;
    placement.flags = Default::default();
    unsafe { SetWindowPlacement(win, &placement) }.map_err(|error| error.message())
}

/// Invisible DWM drop-shadow resize border insets so snapped windows sit flush against monitor and split edges.
fn frame_insets(win: HWND) -> (i32, i32, i32, i32) {
    if !unsafe { IsWindowVisible(win) }.as_bool() || unsafe { IsIconic(win) }.as_bool() {
        return (0, 0, 0, 0);
    }
    let mut window = RECT::default();
    let mut frame = RECT::default();
    if unsafe { GetWindowRect(win, &mut window) }.is_err()
        || unsafe {
            DwmGetWindowAttribute(
                win,
                DWMWA_EXTENDED_FRAME_BOUNDS,
                &mut frame as *mut _ as *mut _,
                size_of::<RECT>() as u32,
            )
        }
        .is_err()
    {
        return (0, 0, 0, 0);
    }
    let insets = (
        frame.left - window.left,
        frame.top - window.top,
        window.right - frame.right,
        window.bottom - frame.bottom,
    );
    if [insets.0, insets.1, insets.2, insets.3]
        .iter()
        .all(|&pad| (0..=64).contains(&pad))
    {
        insets
    } else {
        (0, 0, 0, 0)
    }
}

fn expand_for_frame(target: Rect, insets: (i32, i32, i32, i32)) -> Rect {
    Rect {
        left: target.left - insets.0,
        top: target.top - insets.1,
        right: target.right + insets.2,
        bottom: target.bottom + insets.3,
    }
}

fn position_window(win: HWND, to: Rect, topmost: bool) -> Result<(), String> {
    let insert_after = if topmost { Some(HWND_TOPMOST) } else { None };
    let flags = if topmost {
        SWP_NOACTIVATE
    } else {
        SWP_NOZORDER | SWP_NOACTIVATE
    };
    unsafe {
        SetWindowPos(
            win,
            insert_after,
            to.left,
            to.top,
            to.width(),
            to.height(),
            flags,
        )
    }
    .map_err(|error| error.message())
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DestroyWindow, GetForegroundWindow, IsWindowVisible, WS_OVERLAPPEDWINDOW,
    };
    use windows::core::w;

    #[test]
    fn relocation_clamps_large_windows_on_negative_and_offset_work_areas() {
        let from = Rect {
            left: 40,
            top: 30,
            right: 1960,
            bottom: 1070,
        };
        let to = Rect {
            left: -1280,
            top: -900,
            right: 0,
            bottom: -40,
        };
        for window in [
            Rect {
                left: -200,
                top: -100,
                right: 400,
                bottom: 300,
            },
            Rect {
                left: 1800,
                top: 900,
                right: 4000,
                bottom: 2400,
            },
        ] {
            let moved = relocate(window, from, to);
            assert!(moved.left >= to.left && moved.right <= to.right);
            assert!(moved.top >= to.top && moved.bottom <= to.bottom);
            assert_eq!(moved.width(), window.width().min(to.width()));
            assert_eq!(moved.height(), window.height().min(to.height()));
        }
    }

    #[test]
    fn moving_a_hidden_test_window_never_shows_it_or_changes_foreground() {
        struct Hidden(HWND);
        impl Drop for Hidden {
            fn drop(&mut self) {
                unsafe { DestroyWindow(self.0) }.expect("destroy test window");
            }
        }
        let win = Hidden(
            unsafe {
                CreateWindowExW(
                    Default::default(),
                    w!("STATIC"),
                    w!("Display placement test"),
                    WS_OVERLAPPEDWINDOW,
                    -32000,
                    -32000,
                    400,
                    300,
                    None,
                    None,
                    None,
                    None,
                )
            }
            .expect("create hidden test window"),
        );
        let foreground = unsafe { GetForegroundWindow() };
        let mut before = RECT::default();
        unsafe { GetWindowRect(win.0, &mut before) }.unwrap();
        move_to(win.0, "missing-test-display").unwrap();
        let mut after = RECT::default();
        unsafe { GetWindowRect(win.0, &mut after) }.unwrap();
        assert_eq!(rect(before), rect(after));
        let screens = monitors();
        let source = unsafe { MonitorFromWindow(win.0, MONITOR_DEFAULTTONEAREST) };
        if let Some(target) = screens
            .iter()
            .find(|screen| screen.handle != source && !screen.path.is_empty())
        {
            move_to(win.0, &target.path.to_uppercase()).unwrap();
            unsafe { GetWindowRect(win.0, &mut after) }.unwrap();
            let moved = rect(after);
            assert!(moved.left >= target.work.left && moved.right <= target.work.right);
            assert!(moved.top >= target.work.top && moved.bottom <= target.work.bottom);
            assert_eq!(
                unsafe { MonitorFromWindow(win.0, MONITOR_DEFAULTTONEAREST) },
                target.handle
            );
            println!("Hidden test window moved between monitors");
        } else {
            println!("Cross-monitor native probe unavailable: fewer than two identified monitors");
        }
        assert!(!unsafe { IsWindowVisible(win.0) }.as_bool());
        assert_eq!(unsafe { GetForegroundWindow() }, foreground);
    }

    #[test]
    fn snapping_a_hidden_test_window_never_shows_it_or_changes_foreground() {
        struct Hidden(HWND);
        impl Drop for Hidden {
            fn drop(&mut self) {
                unsafe { DestroyWindow(self.0) }.expect("destroy test window");
            }
        }
        let win = Hidden(
            unsafe {
                CreateWindowExW(
                    Default::default(),
                    w!("STATIC"),
                    w!("Split snap test"),
                    WS_OVERLAPPEDWINDOW,
                    -32000,
                    -32000,
                    400,
                    300,
                    None,
                    None,
                    None,
                    None,
                )
            }
            .expect("create hidden test window"),
        );
        let foreground = unsafe { GetForegroundWindow() };
        let screen = monitors().into_iter().next().expect("at least one monitor");
        let id = if screen.path.is_empty() {
            screen.name.as_str()
        } else {
            screen.path.as_str()
        };
        place(win.0, Some(id), Some(Position::Left), Some(65)).unwrap();
        let mut after = RECT::default();
        unsafe { GetWindowRect(win.0, &mut after) }.unwrap();
        let expected = region_rect(screen.rect, Position::Left, 65);
        assert_eq!(rect(after), expected);
        assert!(!is_topmost(win.0));
        place(win.0, Some(id), Some(Position::Right), None).unwrap();
        unsafe { GetWindowRect(win.0, &mut after) }.unwrap();
        assert_eq!(rect(after), region_rect(screen.work, Position::Right, 50));
        assert!(!unsafe { IsWindowVisible(win.0) }.as_bool());
        assert_eq!(unsafe { GetForegroundWindow() }, foreground);
    }
}
