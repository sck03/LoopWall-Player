//! Optional, read-only display capture through an already connected and authorized ADB device.
//! No connection, authorization, temporary device file, shell script or task cancellation is used.
use crate::model::DeviceConfig;
use std::net::SocketAddr;

const MAX_BYTES: usize = 8 * 1024 * 1024;
const MAX_EDGE: u32 = 8192;
const MAX_PIXELS: u64 = 32 * 1024 * 1024;

pub(super) struct Screen {
    pub data_url: String,
    pub width: u32,
    pub height: u32,
    pub captured_at: u64,
}

#[derive(Debug, PartialEq)]
pub(super) enum Error {
    Unconfigured,
    HostMismatch,
    Unavailable,
    Timeout,
    Limit,
    Invalid,
    #[cfg(not(windows))]
    Unsupported,
}

impl Error {
    pub fn message(&self) -> &'static str {
        match self {
            Self::Unconfigured => "未配置同设备 ADB，已显示应用画面",
            Self::HostMismatch => "ADB 与播放器地址不一致，已显示应用画面",
            Self::Unavailable => "ADB 暂不可用，已显示应用画面",
            Self::Timeout => "屏幕采集超时，已显示应用画面",
            Self::Limit => "屏幕画面超出安全限制，已显示应用画面",
            Self::Invalid => "屏幕画面无效，已显示应用画面",
            #[cfg(not(windows))]
            Self::Unsupported => "当前系统不支持屏幕采集，已显示应用画面",
        }
    }
}

fn matching_config(
    address: SocketAddr,
    config: Option<&DeviceConfig>,
) -> Result<&DeviceConfig, Error> {
    let config = config.ok_or(Error::Unconfigured)?;
    let adb: SocketAddr = config.address.parse().map_err(|_| Error::HostMismatch)?;
    if adb.ip() != address.ip() {
        return Err(Error::HostMismatch);
    }
    Ok(config)
}

/// Validate the bounded PNG container and allocation dimensions before browser decoding.
/// Pixel decoding remains in the browser, as with the existing JPEG preview.
fn png_dimensions(bytes: &[u8]) -> Result<(u32, u32), Error> {
    if bytes.len() > MAX_BYTES || !bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Err(Error::Invalid);
    }
    let mut cursor = 8usize;
    let mut dimensions = None;
    let mut image_data = false;
    while cursor < bytes.len() {
        let header = bytes.get(cursor..cursor + 8).ok_or(Error::Invalid)?;
        let length = u32::from_be_bytes(header[..4].try_into().unwrap()) as usize;
        let end = cursor
            .checked_add(12)
            .and_then(|value| value.checked_add(length))
            .filter(|&value| value <= bytes.len())
            .ok_or(Error::Invalid)?;
        let kind = &header[4..8];
        if dimensions.is_none() && kind != b"IHDR" {
            return Err(Error::Invalid);
        }
        match kind {
            b"IHDR" => {
                if dimensions.is_some() || length != 13 {
                    return Err(Error::Invalid);
                }
                let data = &bytes[cursor + 8..end - 4];
                let width = u32::from_be_bytes(data[..4].try_into().unwrap());
                let height = u32::from_be_bytes(data[4..8].try_into().unwrap());
                let valid_depth = match data[9] {
                    0 => matches!(data[8], 1 | 2 | 4 | 8 | 16),
                    2 | 4 | 6 => matches!(data[8], 8 | 16),
                    3 => matches!(data[8], 1 | 2 | 4 | 8),
                    _ => false,
                };
                if width == 0
                    || height == 0
                    || width.max(height) > MAX_EDGE
                    || u64::from(width) * u64::from(height) > MAX_PIXELS
                    || !valid_depth
                    || data[10] != 0
                    || data[11] != 0
                    || data[12] > 1
                {
                    return Err(Error::Invalid);
                }
                dimensions = Some((width, height));
            }
            b"IDAT" => image_data = true,
            b"IEND" => {
                if length != 0 || !image_data || end != bytes.len() {
                    return Err(Error::Invalid);
                }
                return dimensions.ok_or(Error::Invalid);
            }
            _ => {}
        }
        cursor = end;
    }
    Err(Error::Invalid)
}

pub(super) fn capture(address: SocketAddr, config: Option<&DeviceConfig>) -> Result<Screen, Error> {
    let config = matching_config(address, config)?;
    capture_matched(config)
}

#[cfg(not(windows))]
fn capture_matched(_config: &DeviceConfig) -> Result<Screen, Error> {
    Err(Error::Unsupported)
}

#[cfg(windows)]
fn capture_matched(config: &DeviceConfig) -> Result<Screen, Error> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    use std::time::{Duration, SystemTime, UNIX_EPOCH};

    let path = crate::device::adb_path(config).map_err(|_| Error::Unavailable)?;
    let mut command = adb_command(&path, &config.address);
    let bytes = process::run(&mut command, Duration::from_secs(8), MAX_BYTES, 4096)?;
    let (width, height) = png_dimensions(&bytes)?;
    let captured_at = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| Error::Unavailable)?
        .as_millis()
        .try_into()
        .map_err(|_| Error::Unavailable)?;
    Ok(Screen {
        data_url: format!("data:image/png;base64,{}", STANDARD.encode(&*bytes)),
        width,
        height,
        captured_at,
    })
}

#[cfg(windows)]
fn adb_command(path: &std::path::Path, serial: &str) -> std::process::Command {
    let mut command = std::process::Command::new(path);
    command.args(["-s", serial, "exec-out", "screencap", "-p"]);
    command
}

#[cfg(windows)]
mod process {
    use super::Error;
    use std::{
        io::Read,
        os::windows::{io::AsRawHandle, process::CommandExt},
        process::{Child, Command, Stdio},
        thread,
        time::{Duration, Instant},
    };
    use windows_sys::Win32::{
        Foundation::{GetLastError, ERROR_BROKEN_PIPE},
        System::Pipes::PeekNamedPipe,
    };
    use zeroize::Zeroizing;

    // These pipe handles each have one reader, in this thread only. Peek before
    // reading available bytes avoids blocking on EOF held open by a descendant.
    enum ReadState {
        Pending,
        Read,
        Eof,
    }

    fn poll_pipe(
        pipe: &mut (impl Read + AsRawHandle + ?Sized),
        bytes: &mut Vec<u8>,
        limit: usize,
    ) -> Result<ReadState, Error> {
        let mut available = 0u32;
        let ok = unsafe {
            PeekNamedPipe(
                pipe.as_raw_handle(),
                std::ptr::null_mut(),
                0,
                std::ptr::null_mut(),
                &mut available,
                std::ptr::null_mut(),
            )
        };
        if ok == 0 {
            return if unsafe { GetLastError() } == ERROR_BROKEN_PIPE {
                Ok(ReadState::Eof)
            } else {
                Err(Error::Unavailable)
            };
        }
        if available == 0 {
            return Ok(ReadState::Pending);
        }
        if available as usize > limit.saturating_sub(bytes.len()) {
            return Err(Error::Limit);
        }
        // One bounded read per pipe per loop keeps timeout and stderr checks fair.
        let mut buffer = [0u8; 64 * 1024];
        let size = (available as usize).min(buffer.len());
        let count = pipe
            .read(&mut buffer[..size])
            .map_err(|_| Error::Unavailable)?;
        if count == 0 {
            return Ok(ReadState::Eof);
        }
        bytes.extend_from_slice(&buffer[..count]);
        Ok(ReadState::Read)
    }

    struct Reap(Child);
    impl Drop for Reap {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }

    pub(super) fn run(
        command: &mut Command,
        timeout: Duration,
        stdout_limit: usize,
        stderr_limit: usize,
    ) -> Result<Zeroizing<Vec<u8>>, Error> {
        let started = Instant::now();
        command
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .creation_flags(0x08000000); // CREATE_NO_WINDOW
        let mut child = Reap(command.spawn().map_err(|_| Error::Unavailable)?);
        let mut stdout = child.0.stdout.take().ok_or(Error::Unavailable)?;
        let mut stderr = child.0.stderr.take().ok_or(Error::Unavailable)?;
        let mut output = Zeroizing::new(Vec::new());
        let mut errors = Zeroizing::new(Vec::new());
        let mut stdout_eof = false;
        let mut stderr_eof = false;
        loop {
            if started.elapsed() >= timeout {
                return Err(Error::Timeout);
            }
            let status = child.0.try_wait().map_err(|_| Error::Unavailable)?;
            let mut progressed = false;
            for (pipe, bytes, limit, eof) in [
                (
                    &mut stdout as &mut dyn Pipe,
                    &mut *output,
                    stdout_limit,
                    &mut stdout_eof,
                ),
                (
                    &mut stderr as &mut dyn Pipe,
                    &mut *errors,
                    stderr_limit,
                    &mut stderr_eof,
                ),
            ] {
                if !*eof {
                    match poll_pipe(pipe, bytes, limit)? {
                        ReadState::Eof => *eof = true,
                        ReadState::Read => progressed = true,
                        ReadState::Pending => {}
                    }
                }
            }
            if let Some(status) = status {
                if !status.success() {
                    return Err(Error::Unavailable);
                }
                if stdout_eof && stderr_eof {
                    return Ok(output);
                }
            }
            if !progressed {
                thread::sleep(Duration::from_millis(10));
            }
        }
    }

    trait Pipe: Read + AsRawHandle {}
    impl<T: Read + AsRawHandle> Pipe for T {}
}

#[cfg(test)]
mod tests {
    use super::*;

    fn chunk(bytes: &mut Vec<u8>, kind: &[u8; 4], data: &[u8]) {
        bytes.extend((data.len() as u32).to_be_bytes());
        bytes.extend(kind);
        bytes.extend(data);
        bytes.extend([0; 4]); // Container tests do not pixel-decode fixture data.
    }

    fn png(width: u32, height: u32) -> Vec<u8> {
        let mut bytes = b"\x89PNG\r\n\x1a\n".to_vec();
        let mut header = Vec::new();
        header.extend(width.to_be_bytes());
        header.extend(height.to_be_bytes());
        header.extend([8, 6, 0, 0, 0]);
        chunk(&mut bytes, b"IHDR", &header);
        chunk(&mut bytes, b"IDAT", &[0]);
        chunk(&mut bytes, b"IEND", &[]);
        bytes
    }

    #[test]
    fn screen_requires_an_explicit_network_serial_on_the_tls_host() {
        let address = "192.0.2.10:19876".parse().unwrap();
        assert_eq!(
            matching_config(address, None).unwrap_err(),
            Error::Unconfigured
        );
        for serial in [
            "usb-serial",
            "192.0.2.11:5555",
            "localhost:5555",
            "192.0.2.10",
            "192.0.2.10:5555\n",
        ] {
            let config = DeviceConfig {
                address: serial.into(),
                ..Default::default()
            };
            assert_eq!(
                matching_config(address, Some(&config)).unwrap_err(),
                Error::HostMismatch
            );
        }
        let config = DeviceConfig {
            address: "192.0.2.10:5555".into(),
            ..Default::default()
        };
        assert!(matching_config(address, Some(&config)).is_ok());
        let config = DeviceConfig {
            address: "[2001:db8::1]:5555".into(),
            ..Default::default()
        };
        assert!(matching_config("[2001:db8::1]:19876".parse().unwrap(), Some(&config)).is_ok());
    }

    #[test]
    fn png_dimensions_and_allocations_are_bounded() {
        for (width, height) in [(1, 1), (1920, 1080), (1080, 1920), (8192, 4096)] {
            assert_eq!(
                png_dimensions(&png(width, height)).unwrap(),
                (width, height)
            );
        }
        for (width, height) in [
            (0, 1),
            (1, 0),
            (8193, 1),
            (8192, 4097),
            (u32::MAX, u32::MAX),
        ] {
            assert_eq!(png_dimensions(&png(width, height)), Err(Error::Invalid));
        }
        let mut oversized = png(1, 1);
        oversized.resize(MAX_BYTES + 1, 0);
        assert_eq!(png_dimensions(&oversized), Err(Error::Invalid));
    }

    #[test]
    fn png_requires_complete_chunks_and_a_final_empty_iend() {
        let valid = png(1920, 1080);
        for length in 0..valid.len() {
            assert_eq!(
                png_dimensions(&valid[..length]),
                Err(Error::Invalid),
                "{length}"
            );
        }
        let mut trailing = valid.clone();
        trailing.push(0);
        assert_eq!(png_dimensions(&trailing), Err(Error::Invalid));
        let mut bad_length = valid.clone();
        bad_length[8..12].copy_from_slice(&u32::MAX.to_be_bytes());
        assert_eq!(png_dimensions(&bad_length), Err(Error::Invalid));
        let mut no_data = valid[..33].to_vec();
        chunk(&mut no_data, b"IEND", &[]);
        assert_eq!(png_dimensions(&no_data), Err(Error::Invalid));
        let mut nonempty_end = valid[..valid.len() - 12].to_vec();
        chunk(&mut nonempty_end, b"IEND", &[0]);
        assert_eq!(png_dimensions(&nonempty_end), Err(Error::Invalid));
        let mut duplicate_header = valid[..33].to_vec();
        duplicate_header.extend_from_slice(&valid[8..]);
        assert_eq!(png_dimensions(&duplicate_header), Err(Error::Invalid));
        for (index, value) in [(24, 0), (25, 7), (26, 1), (27, 1), (28, 2)] {
            let mut bad_header = valid.clone();
            bad_header[index] = value;
            assert_eq!(png_dimensions(&bad_header), Err(Error::Invalid));
        }
    }

    #[test]
    #[cfg(windows)]
    fn adb_capture_arguments_are_fixed() {
        let command = adb_command(std::path::Path::new("fake-adb.exe"), "192.0.2.10:5555");
        assert_eq!(command.get_program(), "fake-adb.exe");
        assert_eq!(
            command.get_args().collect::<Vec<_>>(),
            ["-s", "192.0.2.10:5555", "exec-out", "screencap", "-p"]
        );
    }

    #[cfg(windows)]
    fn fixture(script: &str) -> std::process::Command {
        // Minimal tool environments may omit Windows PowerShell from PATH.
        // Resolve the OS-provided fixture explicitly so spawn failures cannot
        // masquerade as pipe-limit or timeout behavior.
        let shell = std::path::PathBuf::from(
            std::env::var_os("SystemRoot").expect("Windows provides SystemRoot"),
        )
        .join("System32/WindowsPowerShell/v1.0/powershell.exe");
        let mut command = std::process::Command::new(shell);
        command.args(["-NoProfile", "-NonInteractive", "-Command", script]);
        command
    }

    #[test]
    #[cfg(windows)]
    fn child_stdout_and_stderr_are_independently_bounded() {
        use std::time::Duration;
        let scripts = [
            (
                "[Console]::OpenStandardOutput().Write([byte[]]::new(1025),0,1025)",
                1024,
                512,
            ),
            (
                "[Console]::OpenStandardError().Write([byte[]]::new(513),0,513)",
                1024,
                512,
            ),
        ];
        for (script, output, error) in scripts {
            let result = process::run(&mut fixture(script), Duration::from_secs(5), output, error);
            assert_eq!(result.unwrap_err(), Error::Limit);
        }
        let script = "[Console]::OpenStandardOutput().Write([byte[]]::new(1024),0,1024); [Console]::OpenStandardError().Write([byte[]]::new(512),0,512)";
        let bytes = process::run(&mut fixture(script), Duration::from_secs(5), 1024, 512).unwrap();
        assert_eq!(bytes.len(), 1024);
    }

    #[test]
    #[cfg(windows)]
    fn child_timeout_and_failures_return_fixed_errors() {
        use std::time::{Duration, Instant};
        let started = Instant::now();
        let result = process::run(
            &mut fixture("Start-Sleep -Seconds 20"),
            Duration::from_millis(250),
            1024,
            512,
        );
        assert_eq!(result.unwrap_err(), Error::Timeout);
        assert!(started.elapsed() < Duration::from_secs(3));
        let result = process::run(
            &mut fixture("[Console]::Error.Write('private fixture path'); exit 1"),
            Duration::from_secs(5),
            1024,
            512,
        );
        let error = result.unwrap_err();
        assert_eq!(error, Error::Unavailable);
        assert!(!error.message().contains("private"));
        let mut missing = std::process::Command::new("loopwall-nonexistent-adb-fixture.exe");
        assert_eq!(
            process::run(&mut missing, Duration::from_secs(1), 1024, 512).unwrap_err(),
            Error::Unavailable
        );
    }
}
