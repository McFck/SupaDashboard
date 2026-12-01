//! Tracks windows moved into split screen so they stay above the taskbar and return to their previous screen and state.
use super::model::{Rect, relocate};
use super::placement::{matches_monitor, position_window, unmaximize, workspace_offset};
use super::windows::{Monitor, monitors, rect};
use std::mem::size_of;
use std::sync::{LazyLock, Mutex};
use windows::Win32::Foundation::{HWND, RECT};
use windows::Win32::Graphics::Gdi::{MONITOR_DEFAULTTONEAREST, MonitorFromRect, MonitorFromWindow};
use windows::Win32::UI::WindowsAndMessaging::{
    GWL_EXSTYLE, GetWindowLongPtrW, GetWindowPlacement, GetWindowRect, HWND_NOTOPMOST,
    HWND_TOPMOST, IsIconic, IsWindow, IsWindowVisible, IsZoomed, SW_MINIMIZE, SW_SHOWMAXIMIZED,
    SW_SHOWMINNOACTIVE, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SetWindowPlacement, SetWindowPos,
    ShowWindow, WINDOWPLACEMENT, WPF_RESTORETOMAXIMIZED, WS_EX_TOPMOST,
};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum SavedShow {
    Normal,
    Maximized,
    Minimized { restore_maximized: bool },
}

#[derive(Clone, Debug)]
struct SavedPlacement {
    /// Previous monitor path/name, or `None` when a freshly launched app spawned on the split monitor.
    monitor_id: Option<String>,
    source_work: Rect,
    normal_screen: Rect,
    borderless_fullscreen: bool,
    show: SavedShow,
}

#[derive(Clone, Debug)]
struct SavedWindow {
    hwnd: isize,
    was_topmost: bool,
    promoted: bool,
    saved: Option<SavedPlacement>,
}

static SPLIT_WINDOWS: LazyLock<Mutex<Vec<SavedWindow>>> = LazyLock::new(|| Mutex::new(Vec::new()));

pub fn is_topmost(win: HWND) -> bool {
    (unsafe { GetWindowLongPtrW(win, GWL_EXSTYLE) } as u32 & WS_EX_TOPMOST.0) != 0
}

fn monitor_id(monitor: &Monitor) -> String {
    if !monitor.path.is_empty() {
        monitor.path.clone()
    } else {
        monitor.name.clone()
    }
}

/// Pure destination choice for restoring a split window: previous monitor if still present, else default (primary).
fn restore_target<'a>(
    saved: &SavedPlacement,
    screens: &'a [Monitor],
) -> Option<(&'a Monitor, Rect)> {
    let previous = saved
        .monitor_id
        .as_deref()
        .and_then(|id| screens.iter().find(|monitor| matches_monitor(monitor, id)));
    let target = previous
        .or_else(|| screens.iter().find(|monitor| monitor.primary))
        .or_else(|| screens.first())?;
    let bounds = if saved.borderless_fullscreen {
        target.rect
    } else if previous.is_some() && target.work == saved.source_work {
        saved.normal_screen
    } else {
        relocate(saved.normal_screen, saved.source_work, target.work)
    };
    Some((target, bounds))
}

fn read_saved_placement(
    win: HWND,
    screens: &[Monitor],
    split_display: Option<&str>,
    freshly_launched: bool,
) -> Option<SavedPlacement> {
    if !unsafe { IsWindowVisible(win) }.as_bool() {
        return None;
    }
    let mut wp = WINDOWPLACEMENT {
        length: size_of::<WINDOWPLACEMENT>() as u32,
        ..Default::default()
    };
    unsafe { GetWindowPlacement(win, &mut wp) }.ok()?;
    let minimized = unsafe { IsIconic(win) }.as_bool();
    let maximized = unsafe { IsZoomed(win) }.as_bool();
    let show = if minimized {
        SavedShow::Minimized {
            restore_maximized: (wp.flags.0 & WPF_RESTORETOMAXIMIZED.0) != 0,
        }
    } else if maximized {
        SavedShow::Maximized
    } else {
        SavedShow::Normal
    };
    // Minimized windows report (-32000, -32000) in GetWindowRect, so locate them via rcNormalPosition.
    let handle = if minimized {
        unsafe { MonitorFromRect(&wp.rcNormalPosition, MONITOR_DEFAULTTONEAREST) }
    } else {
        unsafe { MonitorFromWindow(win, MONITOR_DEFAULTTONEAREST) }
    };
    let source = screens
        .iter()
        .find(|monitor| monitor.handle == handle)
        .or_else(|| screens.iter().find(|monitor| monitor.primary))
        .or_else(|| screens.first())?;
    let mut bounds = RECT::default();
    let (normal_screen, borderless_fullscreen) = if !minimized && !maximized {
        unsafe { GetWindowRect(win, &mut bounds) }.ok()?;
        let screen = rect(bounds);
        (screen, screen == source.rect)
    } else {
        let (ox, oy) = workspace_offset(win, source);
        let normal = rect(wp.rcNormalPosition);
        (
            Rect {
                left: normal.left + ox,
                top: normal.top + oy,
                right: normal.right + ox,
                bottom: normal.bottom + oy,
            },
            false,
        )
    };
    let on_split_monitor = split_display.is_some_and(|id| matches_monitor(source, id));
    Some(SavedPlacement {
        monitor_id: if freshly_launched && on_split_monitor {
            None
        } else {
            Some(monitor_id(source))
        },
        source_work: source.work,
        normal_screen,
        borderless_fullscreen,
        show,
    })
}

/// Captures a window's pre-split screen and minimized/maximized state before `bring_to_front` alters it.
pub fn capture(win: HWND, split_display: Option<&str>, freshly_launched: bool) {
    let raw = win.0 as isize;
    if let Ok(tracked) = SPLIT_WINDOWS.lock()
        && tracked.iter().any(|entry| entry.hwnd == raw)
    {
        return;
    }
    let screens = monitors();
    let was_topmost = is_topmost(win);
    let saved = read_saved_placement(win, &screens, split_display, freshly_launched);
    if let Ok(mut tracked) = SPLIT_WINDOWS.lock() {
        tracked.retain(|entry| unsafe { IsWindow(Some(HWND(entry.hwnd as *mut _))) }.as_bool());
        if !tracked.iter().any(|entry| entry.hwnd == raw) {
            tracked.push(SavedWindow {
                hwnd: raw,
                was_topmost,
                promoted: false,
                saved,
            });
        }
    }
}

/// Marks a visible split companion window to be placed above the Windows taskbar.
pub fn mark_topmost(win: HWND) -> bool {
    if !unsafe { IsWindowVisible(win) }.as_bool() || unsafe { IsIconic(win) }.as_bool() {
        return false;
    }
    let raw = win.0 as isize;
    if let Ok(mut tracked) = SPLIT_WINDOWS.lock() {
        tracked.retain(|entry| unsafe { IsWindow(Some(HWND(entry.hwnd as *mut _))) }.as_bool());
        if let Some(entry) = tracked.iter_mut().find(|entry| entry.hwnd == raw) {
            if !entry.was_topmost {
                entry.promoted = true;
            }
        } else {
            let was_topmost = is_topmost(win);
            tracked.push(SavedWindow {
                hwnd: raw,
                was_topmost,
                promoted: !was_topmost,
                saved: None,
            });
        }
    }
    true
}

pub fn restore_all() {
    restore_except(&[]);
}

pub fn restore_except(keep: &[HWND]) {
    let keep_ids: Vec<isize> = keep.iter().map(|win| win.0 as isize).collect();
    let released = match SPLIT_WINDOWS.lock() {
        Ok(mut tracked) => {
            let mut released = Vec::new();
            tracked.retain(|entry| {
                if keep_ids.contains(&entry.hwnd) {
                    true
                } else {
                    released.push(entry.clone());
                    false
                }
            });
            released
        }
        Err(_) => return,
    };
    if released.is_empty() {
        return;
    }
    let screens = monitors();
    for entry in released {
        restore_window(&entry, &screens);
    }
}

fn restore_window(entry: &SavedWindow, screens: &[Monitor]) {
    let handle = HWND(entry.hwnd as *mut _);
    if !unsafe { IsWindow(Some(handle)) }.as_bool() {
        return;
    }
    if entry.promoted {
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
    let Some(saved) = &entry.saved else {
        return;
    };
    if !unsafe { IsWindowVisible(handle) }.as_bool() {
        return;
    }
    let Some((target, dest)) = restore_target(saved, screens) else {
        return;
    };
    let (tx, ty) = workspace_offset(handle, target);
    let normal_workspace = RECT {
        left: dest.left - tx,
        top: dest.top - ty,
        right: dest.right - tx,
        bottom: dest.bottom - ty,
    };
    let mut wp = WINDOWPLACEMENT {
        length: size_of::<WINDOWPLACEMENT>() as u32,
        ..Default::default()
    };
    let _ = unsafe { GetWindowPlacement(handle, &mut wp) };
    wp.rcNormalPosition = normal_workspace;
    match saved.show {
        SavedShow::Normal => {
            let _ = unmaximize(handle);
            let before = unsafe { MonitorFromWindow(handle, MONITOR_DEFAULTTONEAREST) };
            let _ = position_window(handle, dest, false);
            if unsafe { MonitorFromWindow(handle, MONITOR_DEFAULTTONEAREST) } != before {
                let _ = position_window(handle, dest, false);
            }
        }
        SavedShow::Maximized => {
            let _ = unmaximize(handle);
            let _ = position_window(handle, dest, false);
            wp.flags = Default::default();
            wp.showCmd = SW_SHOWMAXIMIZED.0 as u32;
            let _ = unsafe { SetWindowPlacement(handle, &wp) };
        }
        SavedShow::Minimized { restore_maximized } => {
            wp.flags = if restore_maximized {
                WPF_RESTORETOMAXIMIZED
            } else {
                Default::default()
            };
            wp.showCmd = SW_SHOWMINNOACTIVE.0 as u32;
            let _ = unsafe { SetWindowPlacement(handle, &wp) };
            if !unsafe { IsIconic(handle) }.as_bool() {
                let _ = unsafe { ShowWindow(handle, SW_MINIMIZE) };
            }
        }
    }
}

/// Keeps visible split-companion windows above an Explorer taskbar that re-raised itself.
pub fn check_topmost() {
    let handles: Vec<HWND> = match SPLIT_WINDOWS.lock() {
        Ok(mut tracked) => {
            tracked.retain(|entry| unsafe { IsWindow(Some(HWND(entry.hwnd as *mut _))) }.as_bool());
            tracked
                .iter()
                .filter(|entry| entry.promoted || entry.was_topmost)
                .map(|entry| HWND(entry.hwnd as *mut _))
                .collect()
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

#[cfg(test)]
mod tests {
    use super::*;
    use windows::Win32::Graphics::Gdi::HMONITOR;

    fn screen(
        name: &str,
        path: &str,
        left: i32,
        width: i32,
        height: i32,
        primary: bool,
    ) -> Monitor {
        Monitor {
            handle: HMONITOR(std::ptr::null_mut()),
            rect: Rect {
                left,
                top: 0,
                right: left + width,
                bottom: height,
            },
            work: Rect {
                left,
                top: 0,
                right: left + width,
                bottom: height - 40,
            },
            name: name.into(),
            friendly: name.into(),
            path: path.into(),
            primary,
        }
    }

    #[test]
    fn restores_to_previous_monitor_when_present_and_falls_back_to_primary_otherwise() {
        let primary = screen("M1", "path-1", 0, 1920, 1080, true);
        let side = screen("M2", "path-2", 1920, 2560, 1440, false);
        let original = Rect {
            left: 2020,
            top: 80,
            right: 3220,
            bottom: 980,
        };
        let saved = SavedPlacement {
            monitor_id: Some("path-2".into()),
            source_work: side.work,
            normal_screen: original,
            borderless_fullscreen: false,
            show: SavedShow::Minimized {
                restore_maximized: true,
            },
        };

        // Previous monitor present: returns exact monitor and saved coordinates.
        let both = [primary, side];
        let (target, bounds) = restore_target(&saved, &both).unwrap();
        assert_eq!(target.path, "path-2");
        assert_eq!(bounds, original);

        // Previous monitor disconnected: falls back to primary and fits inside primary work area.
        let primary_only = [screen("M1", "path-1", 0, 1920, 1080, true)];
        let (fallback, moved) = restore_target(&saved, &primary_only).unwrap();
        assert!(fallback.primary);
        assert!(moved.left >= fallback.work.left && moved.right <= fallback.work.right);
        assert!(moved.top >= fallback.work.top && moved.bottom <= fallback.work.bottom);

        // Freshly launched on split monitor (`monitor_id: None`): returns to primary/default monitor.
        let fresh = SavedPlacement {
            monitor_id: None,
            ..saved
        };
        let screens = [
            screen("M2", "path-2", 1920, 2560, 720, false),
            screen("M1", "path-1", 0, 1920, 1080, true),
        ];
        let (default_target, _) = restore_target(&fresh, &screens).unwrap();
        assert!(default_target.primary);
    }
}
