//! ADB process lifecycle and connection details.
use super::{check_cancel, logical_guard, quote, root_path, task::take_cancel, DeviceConfig};
use serde::Serialize;
use std::{
    io::Read,
    path::PathBuf,
    process::{Command, Stdio},
    thread,
    time::{Duration, Instant},
};

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceInfo {
    pub serial: String,
    pub state: String,
    pub model: String,
    pub android_version: String,
    pub player_version: String,
    pub clock: String,
    pub space: String,
}
fn validate_config(config: &DeviceConfig) -> Result<(), String> {
    root_path(config)?;
    if config.address.is_empty()
        || config.address.len() > 256
        || config
            .address
            .chars()
            .any(|c| c.is_whitespace() || c.is_control())
    {
        return Err("请填写有效的设备地址或 USB 序列号".into());
    }
    if config.package_name.is_empty()
        || !config
            .package_name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '.')
    {
        return Err("播放器包名无效".into());
    }
    Ok(())
}
pub(crate) fn adb_path(config: &DeviceConfig) -> Result<PathBuf, String> {
    if !config.adb_path.trim().is_empty() {
        let p = PathBuf::from(config.adb_path.trim());
        if p.is_file() {
            return Ok(p);
        }
        return Err(format!("找不到 ADB：{}", p.display()));
    }
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let mut candidates = Vec::new();
    if let Some(dir) = exe.parent() {
        candidates.push(dir.join("tools/adb.exe"));
        candidates.push(dir.join("adb.exe"));
    }
    candidates.push(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../tools/adb.exe"));
    for p in candidates {
        if p.is_file() {
            return Ok(p);
        }
    }
    Err("未找到随包 tools/adb.exe，请在设备设置中选择 ADB 程序".into())
}
pub(crate) fn run(
    config: &DeviceConfig,
    args: &[&str],
    timeout: Duration,
    serial: bool,
) -> Result<Vec<u8>, String> {
    check_cancel()?;
    validate_config(config)?;
    let mut cmd = Command::new(adb_path(config)?);
    if serial {
        cmd.args(["-s", &config.address]);
    }
    cmd.args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let mut child = cmd.spawn().map_err(|e| format!("无法启动 ADB：{e}"))?;
    let mut out = child.stdout.take().ok_or("ADB stdout 未建立")?;
    let mut err = child.stderr.take().ok_or("ADB stderr 未建立")?;
    let stdout = thread::spawn(move || {
        let mut bytes = Vec::new();
        let _ = out.read_to_end(&mut bytes);
        bytes
    });
    let stderr = thread::spawn(move || {
        let mut bytes = Vec::new();
        let _ = err.read_to_end(&mut bytes);
        bytes
    });
    let started = Instant::now();
    let status = loop {
        if take_cancel() {
            let _ = child.kill();
            let _ = child.wait();
            return Err("设备任务已取消；传输进程已停止".into());
        }
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) => {}
            Err(e) => {
                let _ = child.kill();
                return Err(e.to_string());
            }
        }
        if started.elapsed() >= timeout {
            let _ = child.kill();
            let _ = child.wait();
            return Err(format!(
                "ADB 操作超时（{} 秒）；可检查设备连接后重试",
                timeout.as_secs()
            ));
        }
        thread::sleep(Duration::from_millis(40));
    };
    let out = stdout.join().map_err(|_| "读取 ADB 输出失败")?;
    let err = stderr.join().map_err(|_| "读取 ADB 错误失败")?;
    if !status.success() {
        return Err(format!(
            "ADB 操作失败：{}{}",
            String::from_utf8_lossy(&out),
            String::from_utf8_lossy(&err)
        )
        .trim()
        .into());
    }
    Ok(out)
}
fn adb(config: &DeviceConfig, args: &[&str]) -> Result<String, String> {
    String::from_utf8(run(config, args, Duration::from_secs(30), true)?)
        .map_err(|_| "ADB 输出不是有效 UTF-8".into())
}
pub(super) fn shell_bytes(config: &DeviceConfig, script: &str) -> Result<Vec<u8>, String> {
    run(
        config,
        &["shell", "-T", script],
        Duration::from_secs(45),
        true,
    )
}
pub(super) fn shell(config: &DeviceConfig, script: &str) -> Result<String, String> {
    String::from_utf8(shell_bytes(config, script)?)
        .map(|s| s.trim_end_matches(['\r', '\n']).to_string())
        .map_err(|_| "设备输出不是有效 UTF-8".into())
}
pub fn connect_device(config: &DeviceConfig) -> Result<DeviceInfo, String> {
    validate_config(config)?;
    if config.address.contains(':') {
        let out = run(
            config,
            &["connect", &config.address],
            Duration::from_secs(20),
            false,
        )?;
        let out = String::from_utf8_lossy(&out);
        if out.contains("failed") || out.contains("unable") {
            return Err(out.into());
        }
    }
    let state = adb(config, &["get-state"])?.trim().to_string();
    if state != "device" {
        return Err(format!("设备未就绪：{state}"));
    }
    let model = shell(config, "getprop ro.product.model")?;
    let android_version = shell(config, "getprop ro.build.version.release")?;
    let package = shell(
        config,
        &format!("dumpsys package {}", quote(&config.package_name)),
    )?;
    let player_version = package
        .lines()
        .find_map(|s| s.trim().strip_prefix("versionName="))
        .unwrap_or("未安装或无法读取")
        .to_string();
    let clock = shell(config, "date '+%Y-%m-%d %H:%M:%S %Z %z'")?;
    let root = logical_guard(config, &config.root, true)?;
    let space = shell(config, &format!("df -k {}", quote(&root)))?;
    Ok(DeviceInfo {
        serial: config.address.clone(),
        state,
        model,
        android_version,
        player_version,
        clock,
        space,
    })
}
