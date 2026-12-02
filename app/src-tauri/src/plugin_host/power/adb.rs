//! Direct local ADB smart-socket client (`127.0.0.1:<port>`). Used by `power.rs` so armed `adb.exe shell` commands
//! run during Windows shutdown (`WM_QUERYENDSESSION`) without spawning a new `adb.exe`, whose `user32.dll` init fails
//! with `0xc0000142` once session teardown starts.
use std::io::{ErrorKind, Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::time::{Duration, Instant};

use crate::plugin_host::caps::process::Armed;

const DEFAULT_ADB_PORT: u16 = 5037;
const MAX_ADB_FRAME: usize = 0xFFFF;
const MAX_ADB_ERROR: usize = 4096;

#[derive(Debug, Eq, PartialEq)]
pub(super) struct AdbShell {
    port: u16,
    serial: Option<String>,
    command: String,
}

#[derive(Debug)]
pub(super) enum AdbOutcome {
    Done,
    Unreachable(std::io::Error),
    Failed(String),
    TimedOut,
}

fn default_port() -> u16 {
    std::env::var("ANDROID_ADB_SERVER_PORT")
        .ok()
        .and_then(|value| value.parse::<u16>().ok())
        .filter(|&port| port > 0)
        .unwrap_or(DEFAULT_ADB_PORT)
}

impl AdbShell {
    /// Parses a local `adb.exe [-s <serial>] [-P <port>] shell <command...>` invocation.
    pub(super) fn parse(armed: &Armed) -> Option<Self> {
        Self::parse_with_port(armed, default_port())
    }

    fn parse_with_port(armed: &Armed, default_port: u16) -> Option<Self> {
        let is_adb = armed
            .program
            .file_name()
            .and_then(|name| name.to_str())
            .is_some_and(|name| name.eq_ignore_ascii_case("adb.exe"));
        if !is_adb {
            return None;
        }
        let mut port = default_port;
        let mut port_set = false;
        let mut serial: Option<String> = None;
        let mut index = 0;
        while index < armed.args.len() {
            match armed.args[index].as_str() {
                "-s" if serial.is_none() => {
                    let value = armed.args.get(index + 1)?;
                    if value.is_empty() {
                        return None;
                    }
                    serial = Some(value.clone());
                    index += 2;
                }
                "-P" if !port_set => {
                    let value = armed.args.get(index + 1)?;
                    port = value.parse::<u16>().ok().filter(|&p| p > 0)?;
                    port_set = true;
                    index += 2;
                }
                "shell" => {
                    let rest = &armed.args[index + 1..];
                    if rest.is_empty() || rest[0].starts_with('-') {
                        return None;
                    }
                    let command = rest.join(" ");
                    let transport_len = serial.as_ref().map_or("host:transport-any".len(), |s| {
                        "host:transport:".len() + s.len()
                    });
                    if transport_len > MAX_ADB_FRAME
                        || "shell:".len() + command.len() > MAX_ADB_FRAME
                    {
                        return None;
                    }
                    return Some(Self {
                        port,
                        serial,
                        command,
                    });
                }
                _ => return None,
            }
        }
        None
    }

    /// Runs the shell command through the already-running local adb server and waits for EOF before `deadline`.
    pub(super) fn run(&self, deadline: Instant) -> AdbOutcome {
        let Some(timeout) = remaining(deadline) else {
            return AdbOutcome::TimedOut;
        };
        let addr = SocketAddr::from(([127, 0, 0, 1], self.port));
        let mut stream = match TcpStream::connect_timeout(&addr, timeout) {
            Ok(stream) => stream,
            Err(error) if is_timeout(&error) => return AdbOutcome::TimedOut,
            Err(error) => return AdbOutcome::Unreachable(error),
        };
        let _ = stream.set_nodelay(true);
        let transport = match &self.serial {
            Some(serial) => format!("host:transport:{serial}"),
            None => "host:transport-any".to_owned(),
        };
        if let Err(outcome) = send_request(&mut stream, &transport, deadline) {
            return outcome;
        }
        let service = format!("shell:{}", self.command);
        if let Err(outcome) = send_request(&mut stream, &service, deadline) {
            return outcome;
        }
        drain_until_eof(&mut stream, deadline)
    }
}

fn remaining(deadline: Instant) -> Option<Duration> {
    let left = deadline.saturating_duration_since(Instant::now());
    (!left.is_zero()).then_some(left)
}

fn is_timeout(error: &std::io::Error) -> bool {
    matches!(error.kind(), ErrorKind::TimedOut | ErrorKind::WouldBlock)
}

fn read_exact_deadline(
    stream: &mut TcpStream,
    buf: &mut [u8],
    deadline: Instant,
) -> Result<(), AdbOutcome> {
    let Some(timeout) = remaining(deadline) else {
        return Err(AdbOutcome::TimedOut);
    };
    let _ = stream.set_read_timeout(Some(timeout));
    stream.read_exact(buf).map_err(|error| {
        if is_timeout(&error) {
            AdbOutcome::TimedOut
        } else {
            AdbOutcome::Failed(error.to_string())
        }
    })
}

fn read_error(stream: &mut TcpStream, deadline: Instant) -> String {
    let mut len_hex = [0u8; 4];
    if read_exact_deadline(stream, &mut len_hex, deadline).is_err() {
        return "adb server returned FAIL".into();
    }
    let len = std::str::from_utf8(&len_hex)
        .ok()
        .and_then(|hex| usize::from_str_radix(hex, 16).ok())
        .unwrap_or(0)
        .min(MAX_ADB_ERROR);
    if len == 0 {
        return "adb server returned FAIL".into();
    }
    let mut message = vec![0u8; len];
    if read_exact_deadline(stream, &mut message, deadline).is_err() {
        return "adb server returned FAIL".into();
    }
    String::from_utf8_lossy(&message).into_owned()
}

fn send_request(
    stream: &mut TcpStream,
    payload: &str,
    deadline: Instant,
) -> Result<(), AdbOutcome> {
    let Some(timeout) = remaining(deadline) else {
        return Err(AdbOutcome::TimedOut);
    };
    let _ = stream.set_write_timeout(Some(timeout));
    let frame = format!("{:04x}{payload}", payload.len());
    stream.write_all(frame.as_bytes()).map_err(|error| {
        if is_timeout(&error) {
            AdbOutcome::TimedOut
        } else {
            AdbOutcome::Failed(error.to_string())
        }
    })?;
    let mut status = [0u8; 4];
    read_exact_deadline(stream, &mut status, deadline)?;
    match &status {
        b"OKAY" => Ok(()),
        b"FAIL" => Err(AdbOutcome::Failed(read_error(stream, deadline))),
        _ => Err(AdbOutcome::Failed("unexpected adb server reply".into())),
    }
}

fn drain_until_eof(stream: &mut TcpStream, deadline: Instant) -> AdbOutcome {
    let mut buf = [0u8; 512];
    loop {
        let Some(timeout) = remaining(deadline) else {
            return AdbOutcome::TimedOut;
        };
        let _ = stream.set_read_timeout(Some(timeout));
        match stream.read(&mut buf) {
            Ok(0) => return AdbOutcome::Done,
            Ok(_) => continue,
            Err(error) if error.kind() == ErrorKind::Interrupted => continue,
            Err(error) if is_timeout(&error) => return AdbOutcome::TimedOut,
            Err(error) => return AdbOutcome::Failed(error.to_string()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;
    use std::path::PathBuf;

    fn armed(program: &str, args: &[&str]) -> Armed {
        Armed {
            program: PathBuf::from(program),
            args: args.iter().map(|arg| (*arg).to_owned()).collect(),
        }
    }

    fn read_frame(stream: &mut TcpStream) -> String {
        let mut len_hex = [0u8; 4];
        stream.read_exact(&mut len_hex).unwrap();
        let len = usize::from_str_radix(std::str::from_utf8(&len_hex).unwrap(), 16).unwrap();
        let mut body = vec![0u8; len];
        stream.read_exact(&mut body).unwrap();
        String::from_utf8(body).unwrap()
    }

    #[test]
    fn parses_local_adb_shell_commands_and_rejects_other_invocations() {
        let lock = armed(
            r"C:\Android\platform-tools\ADB.EXE",
            &["-s", "R52Y208M6XE", "shell", "input", "keyevent", "223"],
        );
        assert_eq!(
            AdbShell::parse_with_port(&lock, 5037),
            Some(AdbShell {
                port: 5037,
                serial: Some("R52Y208M6XE".into()),
                command: "input keyevent 223".into(),
            })
        );
        let custom_port = armed(
            "adb.exe",
            &["-P", "5038", "shell", "input", "keyevent", "223"],
        );
        assert_eq!(
            AdbShell::parse_with_port(&custom_port, 5037),
            Some(AdbShell {
                port: 5038,
                serial: None,
                command: "input keyevent 223".into(),
            })
        );
        for other in [
            armed(
                "ping.exe",
                &["-s", "R52", "shell", "input", "keyevent", "223"],
            ),
            armed("adb.exe", &["-s", "R52", "shell"]),
            armed("adb.exe", &["-s", "R52", "shell", "-n", "echo", "hi"]),
            armed(
                "adb.exe",
                &["-H", "10.0.0.2", "-s", "R52", "shell", "echo", "hi"],
            ),
            armed("adb.exe", &["-s", "R52", "reboot"]),
            armed("adb.exe", &["-s", "", "shell", "echo", "hi"]),
            armed("adb.exe", &["-P", "0", "shell", "echo", "hi"]),
            armed("adb.exe", &["-s", "A", "-s", "B", "shell", "echo", "hi"]),
        ] {
            assert_eq!(AdbShell::parse_with_port(&other, 5037), None);
        }
    }

    #[test]
    fn sends_transport_and_command_frames_and_waits_for_eof() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let first = read_frame(&mut stream);
            stream.write_all(b"OKAY").unwrap();
            let second = read_frame(&mut stream);
            stream.write_all(b"OKAY").unwrap();
            stream.write_all(b"done\n").unwrap();
            (first, second)
        });
        let adb = AdbShell {
            port,
            serial: Some("R52Y208M6XE".into()),
            command: "input keyevent 223".into(),
        };
        assert!(matches!(
            adb.run(Instant::now() + Duration::from_secs(2)),
            AdbOutcome::Done
        ));
        assert_eq!(
            server.join().unwrap(),
            (
                "host:transport:R52Y208M6XE".to_owned(),
                "shell:input keyevent 223".to_owned()
            )
        );
    }

    #[test]
    fn reports_server_failure_and_timeout() {
        let fail_listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let fail_port = fail_listener.local_addr().unwrap().port();
        let fail_server = std::thread::spawn(move || {
            let (mut stream, _) = fail_listener.accept().unwrap();
            let _ = read_frame(&mut stream);
            stream.write_all(b"FAIL0010device not found").unwrap();
        });
        let adb_fail = AdbShell {
            port: fail_port,
            serial: Some("MISSING".into()),
            command: "input keyevent 223".into(),
        };
        assert!(matches!(
            adb_fail.run(Instant::now() + Duration::from_secs(2)),
            AdbOutcome::Failed(reason) if reason == "device not found"
        ));
        fail_server.join().unwrap();

        let slow_listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let slow_port = slow_listener.local_addr().unwrap().port();
        let _slow_server = std::thread::spawn(move || {
            let (mut stream, _) = slow_listener.accept().unwrap();
            let _ = read_frame(&mut stream);
            let _ = stream.write_all(b"OKAY");
            let _ = read_frame(&mut stream);
            let _ = stream.write_all(b"OKAY");
            std::thread::sleep(Duration::from_millis(400));
        });
        let adb_slow = AdbShell {
            port: slow_port,
            serial: None,
            command: "input keyevent 223".into(),
        };
        assert!(matches!(
            adb_slow.run(Instant::now() + Duration::from_millis(80)),
            AdbOutcome::TimedOut
        ));
    }
}
