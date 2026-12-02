//! Resolve the temporary caption set in the paired browser's exact split window.
use super::{
    model::Rect,
    placement, split_restore,
    windows::{monitors, top_level_windows},
};
use std::{thread, time::Duration};
use windows::Win32::Foundation::HWND;
use windows::Win32::UI::WindowsAndMessaging::{GetClassNameW, GetWindowTextW, IsWindowVisible};

fn marker_matches(title: &str, marker: &str) -> bool {
    title
        .strip_prefix(marker)
        .is_some_and(|tail| tail.is_empty() || tail.starts_with(" - "))
}

fn marked(win: HWND, marker: &str) -> bool {
    if !unsafe { IsWindowVisible(win) }.as_bool() {
        return false;
    }
    let mut class = [0; 64];
    let length = unsafe { GetClassNameW(win, &mut class) } as usize;
    if !String::from_utf16_lossy(&class[..length]).starts_with("Chrome_WidgetWin_") {
        return false;
    }
    let mut title = [0; 256];
    let length = unsafe { GetWindowTextW(win, &mut title) } as usize;
    marker_matches(&String::from_utf16_lossy(&title[..length]), marker)
}

pub(crate) fn cover(
    session: &str,
    left: i32,
    top: i32,
    width: i32,
    height: i32,
) -> Result<(), String> {
    let bounds = Rect {
        left,
        top,
        right: left + width,
        bottom: top + height,
    };
    if !monitors().iter().any(|monitor| {
        let screen = monitor.rect;
        bounds.left >= screen.left
            && bounds.top >= screen.top
            && bounds.right <= screen.right
            && bounds.bottom <= screen.bottom
            && (bounds.width() == screen.width() || bounds.height() == screen.height())
    }) {
        return Err("Split display changed".into());
    }
    let marker = format!("SupaDashboard split {session}");
    // Chromium can acknowledge creation before the marker title reaches Win32.
    for _ in 0..50 {
        let mut matches = top_level_windows()
            .into_iter()
            .filter(|&win| marked(win, &marker));
        if let Some(win) = matches.next() {
            if matches.next().is_some() {
                return Err("Multiple split browser windows matched".into());
            }
            split_restore::capture(win, None, false);
            return placement::snap(win, bounds, true);
        }
        thread::sleep(Duration::from_millis(20));
    }
    Err("Could not find the split browser window".into())
}

#[cfg(test)]
mod tests {
    use super::marker_matches;

    #[test]
    fn only_a_caption_with_the_exact_marker_can_identify_the_split() {
        let marker = "SupaDashboard split 12345678123412341234123456789abc";
        assert!(marker_matches(marker, marker));
        assert!(marker_matches(&format!("{marker} - Brave"), marker));
        assert!(!marker_matches(
            &format!("Another page {marker} - Brave"),
            marker
        ));
        assert!(!marker_matches(&format!("{marker}0 - Brave"), marker));
    }
}
