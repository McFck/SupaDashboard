//! PC power events: runs armed commands before sleep or shutdown and notifies the dashboard on resume.
//! The watcher needs a top-level window because message-only windows do not receive power broadcasts.
mod adb;

use std::os::windows::process::CommandExt;
use std::process::{Child, Stdio};
use std::sync::{OnceLock, mpsc};
use std::time::{Duration, Instant};

use tauri::{AppHandle, Emitter, Manager};
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::Power::RegisterSuspendResumeNotification;
use windows::Win32::System::Threading::{CREATE_NO_WINDOW, SetProcessShutdownParameters};
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DEVICE_NOTIFY_WINDOW_HANDLE, DefWindowProcW, DispatchMessageW, GetMessageW,
    MSG, PBT_APMRESUMEAUTOMATIC, PBT_APMSUSPEND, RegisterClassW, WINDOW_EX_STYLE, WINDOW_STYLE,
    WM_POWERBROADCAST, WM_QUERYENDSESSION, WNDCLASSW,
};
use windows::core::w;

use self::adb::{AdbOutcome, AdbShell};
use super::PluginHost;
use super::caps::process::Armed;

/// How long the PC is held for the commands.
const WAIT: Duration = Duration::from_millis(1500);
/// Highest application-reserved shutdown level (`0x300..=0x3FF`), ahead of default `0x280` processes like `adb.exe`.
const SHUTDOWN_PRIORITY: u32 = 0x3FF;

static APP: OnceLock<AppHandle> = OnceLock::new();
static WATCHING: OnceLock<Result<(), String>> = OnceLock::new();

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum PowerOff {
    Shutdown,
    Suspend,
}

fn spawn_armed(armed: &Armed) -> Option<Child> {
    std::process::Command::new(&armed.program)
        .args(&armed.args)
        .stdin(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW.0)
        .spawn()
        .inspect_err(|error| log::warn!("A power-off command did not start: {error}"))
        .ok()
}

fn run_adb_commands(
    adb_cmds: Vec<(Armed, AdbShell)>,
    deadline: Instant,
) -> Vec<(Armed, AdbOutcome)> {
    if adb_cmds.len() <= 1 {
        return adb_cmds
            .into_iter()
            .map(|(armed, adb)| {
                let outcome = adb.run(deadline);
                (armed, outcome)
            })
            .collect();
    }
    std::thread::scope(|scope| {
        let handles: Vec<_> = adb_cmds
            .into_iter()
            .map(|(armed, adb)| scope.spawn(move || (armed, adb.run(deadline))))
            .collect();
        handles
            .into_iter()
            .filter_map(|handle| handle.join().ok())
            .collect()
    })
}

fn wait_for_children(mut children: Vec<Child>, deadline: Instant) {
    if children.is_empty() {
        return;
    }
    while Instant::now() < deadline {
        children.retain_mut(|child| match child.try_wait() {
            Ok(None) => true,
            Ok(Some(status)) if status.success() => false,
            Ok(Some(status)) => {
                log::warn!("A power-off command failed: {status}");
                false
            }
            Err(error) => {
                log::warn!("Could not wait for a power-off command: {error}");
                false
            }
        });
        if children.is_empty() {
            return;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    log::warn!("Power-off commands were still running when the wait ended");
}

/// Runs every armed command in parallel and waits for them up to 1.5 s; one still running then is left to finish.
fn power_off(event: PowerOff) {
    let Some(host) = APP.get().and_then(|app| app.try_state::<PluginHost>()) else {
        return;
    };
    let deadline = Instant::now() + WAIT;
    let mut adb_cmds = Vec::new();
    let mut children = Vec::new();
    for armed in host.caps.power_off() {
        if let Some(adb) = AdbShell::parse(&armed) {
            adb_cmds.push((armed, adb));
        } else if let Some(child) = spawn_armed(&armed) {
            children.push(child);
        }
    }
    for (armed, outcome) in run_adb_commands(adb_cmds, deadline) {
        match outcome {
            AdbOutcome::Done => {}
            AdbOutcome::Unreachable(error) if event == PowerOff::Suspend => {
                // During sleep the session is still alive, so adb.exe can start its server and run the command.
                if let Some(child) = spawn_armed(&armed) {
                    children.push(child);
                } else {
                    log::warn!("Power-off adb server unreachable: {error}");
                }
            }
            AdbOutcome::Unreachable(error) => {
                log::warn!("Power-off adb server unreachable during shutdown: {error}");
            }
            AdbOutcome::Failed(reason) => {
                log::warn!("A power-off adb command failed: {reason}");
            }
            AdbOutcome::TimedOut => {
                log::warn!("A power-off adb command timed out");
            }
        }
    }
    wait_for_children(children, deadline);
}

/// Starts the hidden power window once for resume events and armed commands.
/// ponytail: a shutdown that another app then cancels still runs the commands.
pub fn watch(app: &AppHandle) -> Result<(), String> {
    WATCHING
        .get_or_init(|| {
            APP.get_or_init(|| app.clone());
            let (ready, started) = mpsc::sync_channel(1);
            std::thread::Builder::new()
                .name("plugin-power".into())
                .spawn(move || {
                    let window = create_window();
                    let listening = window.is_ok();
                    let _ = ready.send(window.map(|_| ()));
                    if listening {
                        let mut message = MSG::default();
                        unsafe {
                            while GetMessageW(&mut message, None, 0, 0).0 > 0 {
                                DispatchMessageW(&message);
                            }
                        }
                    }
                })
                .map_err(|error| error.to_string())?;
            started.recv().map_err(|error| error.to_string())?
        })
        .clone()
}

fn create_window() -> Result<HWND, String> {
    unsafe {
        // Run before default-level (0x280) processes like the adb server are shut down.
        if let Err(error) = SetProcessShutdownParameters(SHUTDOWN_PRIORITY, 0) {
            log::warn!("Could not raise shutdown priority: {error}");
        }
        let module = GetModuleHandleW(None).map_err(|error| error.to_string())?;
        let class = WNDCLASSW {
            lpfnWndProc: Some(window_proc),
            hInstance: module.into(),
            lpszClassName: w!("SupaDashboardPluginPower"),
            ..Default::default()
        };
        if RegisterClassW(&class) == 0 {
            return Err(windows::core::Error::from_thread().to_string());
        }
        // A hidden top-level window receives broadcasts, including WM_QUERYENDSESSION.
        let window = CreateWindowExW(
            WINDOW_EX_STYLE(0),
            class.lpszClassName,
            w!(""),
            WINDOW_STYLE(0),
            0,
            0,
            0,
            0,
            None,
            None,
            Some(class.hInstance),
            None,
        )
        .map_err(|error| error.to_string())?;
        // Modern Standby sends suspend events to desktop applications that opt in.
        if let Err(error) =
            RegisterSuspendResumeNotification(window.into(), DEVICE_NOTIFY_WINDOW_HANDLE)
        {
            log::warn!("Could not register for Modern Standby suspend events: {error}");
        }
        Ok(window)
    }
}

fn power_off_event(message: u32, wparam: usize) -> Option<PowerOff> {
    if message == WM_QUERYENDSESSION {
        Some(PowerOff::Shutdown)
    } else if message == WM_POWERBROADCAST && wparam == PBT_APMSUSPEND as usize {
        Some(PowerOff::Suspend)
    } else {
        None
    }
}

unsafe extern "system" fn window_proc(
    window: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    if let Some(event) = power_off_event(message, wparam.0) {
        power_off(event);
        return LRESULT(1);
    }
    if message == WM_POWERBROADCAST && wparam.0 == PBT_APMRESUMEAUTOMATIC as usize {
        if let Some(app) = APP.get()
            && let Err(error) = app.emit_to("main", "plugin-power-resumed", ())
        {
            log::warn!("Could not notify plugins of PC resume: {error}");
        }
        return LRESULT(1);
    }
    unsafe { DefWindowProcW(window, message, wparam, lparam) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows::Win32::UI::WindowsAndMessaging::{PBT_POWERSETTINGCHANGE, WM_ENDSESSION};

    #[test]
    fn only_suspend_and_end_session_queries_run_power_off_commands() {
        assert_eq!(
            power_off_event(WM_QUERYENDSESSION, 0),
            Some(PowerOff::Shutdown)
        );
        assert_eq!(
            power_off_event(WM_POWERBROADCAST, PBT_APMSUSPEND as usize),
            Some(PowerOff::Suspend)
        );
        assert_eq!(power_off_event(WM_ENDSESSION, 1), None);
        assert_eq!(
            power_off_event(WM_POWERBROADCAST, PBT_APMRESUMEAUTOMATIC as usize),
            None
        );
        assert_eq!(
            power_off_event(WM_POWERBROADCAST, PBT_POWERSETTINGCHANGE as usize),
            None
        );
    }
}
