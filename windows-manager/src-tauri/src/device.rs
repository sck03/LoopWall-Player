//! ADB transport and transactional publishing. No operation is run through cmd.exe.
use crate::model::{DeviceConfig, Project};
use serde::Serialize;
use sha1::{Digest, Sha1};
use std::{
    collections::{BTreeMap, HashSet},
    fs::{self, File},
    io::Read,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        Mutex,
    },
    thread,
    time::{Duration, Instant},
};
use uuid::Uuid;
use walkdir::WalkDir;

static TASK_LOCK: Mutex<()> = Mutex::new(());
static TASK_ACTIVE: AtomicBool = AtomicBool::new(false);
static CANCEL_REQUESTED: AtomicBool = AtomicBool::new(false);
static COMMIT_DEPTH: AtomicUsize = AtomicUsize::new(0);

/// Tauri wraps each top-level device command here. Internal helper calls do not
/// acquire the mutex again, so a publication cannot interleave with file edits.
pub fn with_task<T>(task: impl FnOnce() -> Result<T, String>) -> Result<T, String> {
    let _lock = TASK_LOCK
        .lock()
        .map_err(|_| "设备任务锁不可用，请重新启动程序")?;
    CANCEL_REQUESTED.store(false, Ordering::SeqCst);
    TASK_ACTIVE.store(true, Ordering::SeqCst);
    struct Active;
    impl Drop for Active {
        fn drop(&mut self) {
            TASK_ACTIVE.store(false, Ordering::SeqCst);
            CANCEL_REQUESTED.store(false, Ordering::SeqCst);
        }
    }
    let _active = Active;
    task()
}
pub fn cancel_current() -> Result<(), String> {
    if TASK_ACTIVE.load(Ordering::SeqCst) {
        CANCEL_REQUESTED.store(true, Ordering::SeqCst);
    }
    Ok(())
}
fn take_cancel() -> bool {
    COMMIT_DEPTH.load(Ordering::SeqCst) == 0 && CANCEL_REQUESTED.swap(false, Ordering::SeqCst)
}
pub(crate) fn check_cancel() -> Result<(), String> {
    if take_cancel() {
        Err("设备任务已取消；未完成的暂存会清理，可重新执行".into())
    } else {
        Ok(())
    }
}
struct CommitGuard;
impl CommitGuard {
    fn new() -> Self {
        COMMIT_DEPTH.fetch_add(1, Ordering::SeqCst);
        Self
    }
}
impl Drop for CommitGuard {
    fn drop(&mut self) {
        COMMIT_DEPTH.fetch_sub(1, Ordering::SeqCst);
    }
}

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
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteEntry {
    pub name: String,
    pub path: String,
    pub is_directory: bool,
    pub size: u64,
    pub modified: String,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeployResult {
    pub log: Vec<String>,
    pub smil_path: String,
}

/// Shell quoting is for Android's POSIX sh, never the Windows shell.
fn quote(text: &str) -> String {
    format!("'{}'", text.replace('\'', "'\"'\"'"))
}
pub fn normalize_remote(path: &str) -> Result<String, String> {
    if !path.starts_with('/') || path.chars().any(|c| c.is_control() || c == '\\') {
        return Err("设备路径必须是无控制字符的绝对 POSIX 路径".into());
    }
    let mut parts = Vec::new();
    for part in path.split('/') {
        match part {
            "" | "." => {}
            ".." => return Err("设备路径禁止包含 ..".into()),
            s => parts.push(s),
        }
    }
    Ok(format!("/{}", parts.join("/")))
}
fn contains_path(root: &str, path: &str) -> bool {
    path == root || (path.starts_with(root) && path.as_bytes().get(root.len()) == Some(&b'/'))
}
fn parent(path: &str) -> &str {
    path.rsplit_once('/')
        .map(|p| if p.0.is_empty() { "/" } else { p.0 })
        .unwrap_or("/")
}
fn file_name(path: &str) -> &str {
    path.rsplit('/').next().unwrap_or("")
}
fn root_path(config: &DeviceConfig) -> Result<String, String> {
    let root = normalize_remote(&config.root)?;
    if root == "/" {
        return Err("请选择具体存储目录，不能以 / 为管理根目录".into());
    }
    Ok(root)
}
fn logical_guard(config: &DeviceConfig, path: &str, allow_root: bool) -> Result<String, String> {
    let root = root_path(config)?;
    let path = normalize_remote(path)?;
    if !contains_path(&root, &path) || (!allow_root && root == path) {
        return Err(format!(
            "操作超出管理范围或目标是受保护的根目录：{path}；范围：{root}"
        ));
    }
    Ok(path)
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
fn shell_bytes(config: &DeviceConfig, script: &str) -> Result<Vec<u8>, String> {
    run(
        config,
        &["shell", "-T", script],
        Duration::from_secs(45),
        true,
    )
}
fn shell(config: &DeviceConfig, script: &str) -> Result<String, String> {
    String::from_utf8(shell_bytes(config, script)?)
        .map(|s| s.trim_end_matches(['\r', '\n']).to_string())
        .map_err(|_| "设备输出不是有效 UTF-8".into())
}

/// Both logical and real paths must stay in the selected root. Existing parent
/// resolution also protects uploads into non-existent paths through symlinks.
fn checked_path(config: &DeviceConfig, path: &str, allow_root: bool) -> Result<String, String> {
    let path = logical_guard(config, path, allow_root)?;
    let root = root_path(config)?;
    let root_real = shell(config, &format!("realpath {}", quote(&root)))?;
    if !root_real.starts_with('/') || root_real.contains('\n') {
        return Err("无法解析管理根目录，请确认目录存在且设备支持 realpath".into());
    }
    let script = format!("p={}; while [ ! -e \"$p\" ] && [ ! -L \"$p\" ]; do p=${{p%/*}}; [ -n \"$p\" ] || p=/; [ \"$p\" != / ] || break; done; realpath \"$p\"", quote(&path));
    let resolved = shell(config, &script)?;
    if !contains_path(&root_real, &resolved) {
        return Err(format!(
            "路径经符号链接解析后超出根目录：{path} → {resolved}"
        ));
    }
    Ok(path)
}
fn exists(config: &DeviceConfig, path: &str) -> Result<bool, String> {
    Ok(shell(
        config,
        &format!(
            "if [ -e {} ] || [ -L {} ]; then printf yes; else printf no; fi",
            quote(path),
            quote(path)
        ),
    )? == "yes")
}
fn stat_size(config: &DeviceConfig, path: &str) -> Result<u64, String> {
    shell(config, &format!("stat -c %s {}", quote(path)))?
        .parse()
        .map_err(|_| format!("无法读取文件大小：{path}"))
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
pub fn list_directory(config: &DeviceConfig, path: &str) -> Result<Vec<RemoteEntry>, String> {
    let path = checked_path(config, path, true)?;
    let prefix = if path.ends_with('/') {
        quote(&path)
    } else {
        format!("{}/", quote(&path))
    };
    let script = format!("[ -d {} ] || exit 1; for p in {}* {}.[!.]* {}..?*; do if [ -e \"$p\" ] || [ -L \"$p\" ]; then printf '%s\\000' \"$p\"; stat -c '%F|%s|%Y' \"$p\" || exit 1; fi; done", quote(&path), prefix, prefix, prefix);
    let data = shell_bytes(config, &script)?;
    let mut entries = parse_listing(&data)?;
    entries.sort_by(|a, b| {
        b.is_directory
            .cmp(&a.is_directory)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Ok(entries)
}
fn parse_listing(data: &[u8]) -> Result<Vec<RemoteEntry>, String> {
    let mut entries = Vec::new();
    let mut pos = 0;
    while pos < data.len() {
        let end = data[pos..]
            .iter()
            .position(|b| *b == 0)
            .ok_or("设备文件列表缺少分隔符")?
            + pos;
        let path = std::str::from_utf8(&data[pos..end])
            .map_err(|_| "文件名不是 UTF-8")?
            .to_string();
        pos = end + 1;
        let end = data[pos..]
            .iter()
            .position(|b| *b == b'\n')
            .map(|x| x + pos)
            .unwrap_or(data.len());
        let stat = std::str::from_utf8(&data[pos..end])
            .map_err(|_| "stat 输出编码错误")?
            .trim_end_matches('\r');
        let parts: Vec<_> = stat.split('|').collect();
        if parts.len() != 3 {
            return Err(format!("无法解析设备文件信息：{stat}"));
        }
        let size = parts[1].parse().map_err(|_| "无法解析文件大小")?;
        let modified = parts[2]
            .parse::<i64>()
            .ok()
            .and_then(|s| chrono::DateTime::from_timestamp(s, 0))
            .map(|dt| dt.to_rfc3339())
            .unwrap_or_else(|| parts[2].to_string());
        entries.push(RemoteEntry {
            name: file_name(&path).to_string(),
            path,
            is_directory: parts[0] == "directory",
            size,
            modified,
        });
        pos = end + usize::from(end < data.len());
    }
    Ok(entries)
}
pub fn directory_usage(config: &DeviceConfig, path: &str) -> Result<String, String> {
    let path = checked_path(config, path, true)?;
    shell(
        config,
        &format!("du -sk {} && df -k {}", quote(&path), quote(&path)),
    )
}
pub fn create_directory(config: &DeviceConfig, path: &str) -> Result<(), String> {
    let path = checked_path(config, path, true)?;
    shell(config, &format!("mkdir -p {}", quote(&path)))?;
    Ok(())
}
pub fn delete_remote(config: &DeviceConfig, path: &str) -> Result<(), String> {
    let path = checked_path(config, path, false)?;
    shell(config, &format!("rm -rf -- {}", quote(&path)))?;
    Ok(())
}
pub fn move_remote(config: &DeviceConfig, from: &str, to: &str) -> Result<(), String> {
    let from = checked_path(config, from, false)?;
    let to = checked_path(config, to, false)?;
    if from == to {
        return Ok(());
    }
    if contains_path(&from, &to) || contains_path(&to, &from) {
        return Err("不能把目录移入自身，也不能用子路径覆盖父目录".into());
    }
    if !exists(config, &from)? {
        return Err(format!("源路径不存在：{from}"));
    }
    if exists(config, &to)? {
        return Err(format!("目标已存在，请先重命名或删除目标：{to}"));
    }
    shell(config, &format!("mv -- {} {}", quote(&from), quote(&to)))?;
    Ok(())
}

#[derive(Debug)]
pub(crate) struct LocalFile {
    pub local: PathBuf,
    pub relative: String,
    pub size: u64,
}
pub(crate) fn local_files(local: &Path) -> Result<(bool, Vec<LocalFile>), String> {
    let meta = fs::symlink_metadata(local)
        .map_err(|e| format!("无法读取本地源 {}：{e}", local.display()))?;
    if meta.file_type().is_symlink() {
        return Err("上传源不能是符号链接".into());
    }
    if meta.is_file() {
        return Ok((
            false,
            vec![LocalFile {
                local: local.into(),
                relative: String::new(),
                size: meta.len(),
            }],
        ));
    }
    if !meta.is_dir() {
        return Err("仅支持普通文件或文件夹".into());
    }
    let mut files = Vec::new();
    for entry in WalkDir::new(local).follow_links(false) {
        let entry = entry.map_err(|e| e.to_string())?;
        if entry.file_type().is_symlink() {
            return Err(format!(
                "网页包包含符号链接，已停止：{}",
                entry.path().display()
            ));
        }
        if entry.file_type().is_file() {
            let relative = entry
                .path()
                .strip_prefix(local)
                .map_err(|e| e.to_string())?
                .to_str()
                .ok_or("文件名编码无效")?
                .replace('\\', "/");
            if relative.chars().any(|c| c.is_control()) {
                return Err("文件名不能包含控制字符".into());
            }
            files.push(LocalFile {
                local: entry.path().into(),
                relative,
                size: entry.metadata().map_err(|e| e.to_string())?.len(),
            });
        }
    }
    Ok((true, files))
}
fn local_hash(path: &Path) -> Result<String, String> {
    let mut file = File::open(path).map_err(|e| e.to_string())?;
    let mut hasher = Sha1::new();
    let mut buf = [0u8; 1024 * 128];
    loop {
        check_cancel()?;
        let n = file.read(&mut buf).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(format!("{:x}", hasher.finalize()))
}
fn verify_file(config: &DeviceConfig, file: &LocalFile, remote: &str) -> Result<(), String> {
    let size = stat_size(config, remote)?;
    if size != file.size {
        return Err(format!(
            "上传大小不符：{remote}（本地 {}，设备 {size}）",
            file.size
        ));
    }
    let actual = shell(config, &format!("sha1sum {}", quote(remote)))?
        .split_whitespace()
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    if actual != local_hash(&file.local)? {
        return Err(format!("上传完整性校验失败：{remote}"));
    }
    Ok(())
}
fn push_file(config: &DeviceConfig, local: &Path, remote: &str) -> Result<(), String> {
    let local = local.to_str().ok_or("本地路径不是有效 Unicode")?;
    run(
        config,
        &["push", local, remote],
        Duration::from_secs(1800),
        true,
    )?;
    Ok(())
}
#[derive(Debug)]
struct Staged {
    target: String,
    stage: String,
    backup: Option<String>,
    is_directory: bool,
}
fn stage_upload(config: &DeviceConfig, local: &Path, remote: &str) -> Result<Staged, String> {
    let target = checked_path(config, remote, false)?;
    let (is_dir, files) = local_files(local)?;
    let kind = shell(config, &format!("if [ -L {} ]; then printf link; elif [ -d {} ]; then printf directory; elif [ -e {} ]; then printf file; else printf missing; fi", quote(&target), quote(&target), quote(&target)))?;
    if kind == "link" {
        return Err(format!("不能直接覆盖符号链接：{target}"));
    }
    if (is_dir && kind == "file") || (!is_dir && kind == "directory") {
        return Err(format!(
            "上传目标文件/目录类型不同，请使用其他名称：{target}"
        ));
    }
    let stage = format!("{}/.gm-stage-{}", parent(&target), Uuid::new_v4().simple());
    checked_path(config, &stage, false)?;
    shell(config, &format!("mkdir -p {}", quote(parent(&target))))?;
    if is_dir {
        shell(config, &format!("mkdir -p {}", quote(&stage)))?;
    }
    let result = (|| {
        // Empty directories are retained, and links are never traversed.
        if is_dir {
            for e in WalkDir::new(local).follow_links(false) {
                let e = e.map_err(|e| e.to_string())?;
                if e.file_type().is_dir() {
                    let rel = e
                        .path()
                        .strip_prefix(local)
                        .map_err(|e| e.to_string())?
                        .to_string_lossy()
                        .replace('\\', "/");
                    let target_dir = format!("{stage}/{rel}");
                    normalize_remote(&target_dir)?;
                    shell(config, &format!("mkdir -p {}", quote(&target_dir)))?;
                }
            }
        }
        for file in &files {
            let dest = if is_dir {
                format!("{stage}/{}", file.relative)
            } else {
                stage.clone()
            };
            push_file(config, &file.local, &dest)?;
            verify_file(config, file, &dest)?;
        }
        Ok::<(), String>(())
    })();
    if let Err(e) = result {
        let _ = shell(config, &format!("rm -rf -- {}", quote(&stage)));
        return Err(e);
    }
    Ok(Staged {
        target,
        stage,
        backup: None,
        is_directory: is_dir,
    })
}
fn commit_stage(config: &DeviceConfig, stage: &mut Staged) -> Result<(), String> {
    let _commit = CommitGuard::new();
    // Recheck immediately before a mutation, including symlink parents.
    checked_path(config, &stage.target, false)?;
    if exists(config, &stage.target)? {
        let backup = format!("{}.gm-backup-{}", stage.target, Uuid::new_v4().simple());
        // For regular files (especially the SMIL entry), copy the backup first
        // and atomically rename over the live file. The entry never disappears.
        let command = if stage.is_directory {
            "mv --"
        } else {
            "cp -p --"
        };
        shell(
            config,
            &format!("{command} {} {}", quote(&stage.target), quote(&backup)),
        )?;
        stage.backup = Some(backup);
    }
    if let Err(e) = shell(
        config,
        &format!("mv -f -- {} {}", quote(&stage.stage), quote(&stage.target)),
    ) {
        if let Some(backup) = stage.backup.as_ref().filter(|_| stage.is_directory) {
            let _ = shell(
                config,
                &format!("mv -- {} {}", quote(backup), quote(&stage.target)),
            );
        }
        return Err(e);
    }
    Ok(())
}
fn rollback_stage(config: &DeviceConfig, stage: &Staged) {
    let _commit = CommitGuard::new();
    if checked_path(config, &stage.target, false).is_err() {
        return;
    }
    if !stage.is_directory {
        if let Some(backup) = &stage.backup {
            let _ = shell(
                config,
                &format!("mv -f -- {} {}", quote(backup), quote(&stage.target)),
            );
            return;
        }
    }
    let _ = shell(config, &format!("rm -rf -- {}", quote(&stage.target)));
    if let Some(backup) = &stage.backup {
        let _ = shell(
            config,
            &format!("mv -- {} {}", quote(backup), quote(&stage.target)),
        );
    }
}
pub fn upload_path(config: &DeviceConfig, local: &str, remote: &str) -> Result<(), String> {
    let mut staged = stage_upload(config, Path::new(local), remote)?;
    if let Err(e) = check_cancel() {
        let _ = shell(config, &format!("rm -rf -- {}", quote(&staged.stage)));
        return Err(e);
    }
    if let Err(e) = commit_stage(config, &mut staged) {
        let _ = shell(config, &format!("rm -rf -- {}", quote(&staged.stage)));
        return Err(e);
    }
    Ok(())
}
pub fn download_path(config: &DeviceConfig, remote: &str, local: &str) -> Result<(), String> {
    let remote = checked_path(config, remote, true)?;
    let links = shell(config, &format!("find {} -type l", quote(&remote)))?;
    if !links.is_empty() {
        return Err("下载目录含符号链接，请逐项处理，避免读取管理范围以外的内容".into());
    }
    let dest = Path::new(local);
    if let Some(parent) = dest.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
    }
    run(
        config,
        &["pull", &remote, local],
        Duration::from_secs(1800),
        true,
    )?;
    Ok(())
}

fn directory_target(device_path: &str, entry: &str) -> Result<String, String> {
    let entry = entry.replace('\\', "/");
    if entry.is_empty()
        || entry.starts_with('/')
        || entry.split('/').any(|p| p == ".." || p.is_empty())
    {
        return Err("网页包入口必须是包内相对文件路径".into());
    }
    let suffix = format!("/{entry}");
    device_path
        .strip_suffix(&suffix)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .ok_or_else(|| format!("设备入口 {device_path} 必须以 /{entry} 结尾"))
}
fn known_file_scheme(src: &str) -> Option<&str> {
    src.strip_prefix("file://").or_else(|| {
        if src.starts_with('/') {
            Some(src)
        } else {
            None
        }
    })
}
fn remote_references(xml: &str, smil: &str) -> Result<Vec<String>, String> {
    let doc = roxmltree::Document::parse(xml).map_err(|e| e.to_string())?;
    let mut paths = HashSet::new();
    for node in doc.descendants().filter(|n| n.is_element()) {
        if let Some(src) = node.attribute("src") {
            if src.starts_with("http://")
                || src.starts_with("https://")
                || src.starts_with("ftp://")
                || src.starts_with("data:")
            {
                continue;
            }
            if src.contains('{') || src.contains('}') {
                return Err(
                    "SMIL 包含动态资源占位符，请先解析后再自动投放；原文仍可单独导出".into(),
                );
            }
            let path = if let Some(p) = known_file_scheme(src) {
                p.to_string()
            } else if src.contains(':') || src.contains('\\') {
                return Err(format!("SMIL 包含不支持的设备资源地址：{src}"));
            } else {
                format!("{}/{src}", parent(smil))
            };
            paths.insert(normalize_remote(&path)?);
        }
    }
    Ok(paths.into_iter().collect())
}
fn available_bytes(df: &str) -> Option<u64> {
    let cols: Vec<_> = df.lines().last()?.split_whitespace().collect();
    if cols.len() < 5 {
        return None;
    }
    cols[cols.len() - 3].parse::<u64>().ok()?.checked_mul(1024)
}

pub fn deploy_project(
    config: &DeviceConfig,
    project: &Project,
    xml: &str,
    apply: bool,
    temp_dir: &Path,
) -> Result<DeployResult, String> {
    crate::smil::validate_xml(xml)?;
    // Prepare locally before touching the device, so a full/read-only data
    // directory cannot strand resources that were already staged remotely.
    let temporary_smil = crate::storage::TemporarySmil::create(temp_dir, xml)?;
    let smil_path = checked_path(config, &config.smil_path, false)?;
    let mut log = vec![format!(
        "目标入口：{smil_path}；先上传并校验全部资源，最后更新 SMIL"
    )];
    let references = remote_references(xml, &smil_path)?;
    let mut uploads = BTreeMap::<String, PathBuf>::new();
    let mut required_bytes = xml.len() as u64;
    for asset in &project.assets {
        if asset.source.starts_with("http://")
            || asset.source.starts_with("https://")
            || asset.device_path.starts_with("http://")
            || asset.device_path.starts_with("https://")
        {
            continue;
        }
        let device_path = logical_guard(config, &asset.device_path, false)?;
        // Imported device-only references have no local copy. Do not mistake them
        // for Windows files, and never reconstruct missing resources.
        if asset.source.is_empty()
            || asset.source == asset.device_path
            || asset.source.starts_with("file:///")
        {
            continue;
        }
        let source = PathBuf::from(&asset.source);
        let target = if asset.is_directory {
            directory_target(&device_path, &asset.entry)?
        } else {
            device_path
        };
        logical_guard(config, &target, false)?;
        if contains_path(&target, &smil_path) || target == smil_path {
            return Err("资源目标与 SMIL 入口冲突，请选择独立素材路径".into());
        }
        if let Some(existing) = uploads.get(&target) {
            if existing != &source {
                return Err(format!("多个本地源对应同一设备目标：{target}"));
            }
            continue;
        }
        let (_, files) = local_files(&source)?;
        required_bytes = required_bytes
            .checked_add(files.iter().map(|f| f.size).sum::<u64>())
            .ok_or("资源总大小溢出")?;
        uploads.insert(target, source);
    }
    let targets: Vec<_> = uploads.keys().collect();
    for (i, a) in targets.iter().enumerate() {
        for b in targets.iter().skip(i + 1) {
            if contains_path(a, b) || contains_path(b, a) {
                return Err(format!("资源目录目标相互覆盖：{a} 与 {b}"));
            }
        }
    }
    let df = shell(config, &format!("df -k {}", quote(&config.root)))?;
    if let Some(free) = available_bytes(&df) {
        if required_bytes > free {
            return Err(format!(
                "存储空间不足：暂存需要 {required_bytes} 字节，可用 {free} 字节；播放入口未修改"
            ));
        }
    }
    let mut staged = Vec::<Staged>::new();
    let staging_result = (|| {
        for (target, source) in &uploads {
            log.push(format!("上传并逐文件校验：{} → {target}", source.display()));
            staged.push(stage_upload(config, source, target)?);
        }
        // Every static SMIL reference must exist, either in the staged resources
        // or already on the selected device. Missing references stop before commit.
        for reference in &references {
            let mut resolved = reference.clone();
            for s in &staged {
                if contains_path(&s.target, reference) {
                    resolved = format!("{}{}", s.stage, &reference[s.target.len()..]);
                    break;
                }
            }
            checked_path(config, &resolved, false)?;
            let regular_file = shell(
                config,
                &format!(
                    "if [ -f {} ]; then printf yes; else printf no; fi",
                    quote(&resolved)
                ),
            )? == "yes";
            if !regular_file {
                return Err(format!("资源缺失：{reference}；未更新播放入口"));
            }
        }
        Ok::<(), String>(())
    })();
    if let Err(e) = staging_result {
        for s in &staged {
            let _ = shell(config, &format!("rm -rf -- {}", quote(&s.stage)));
        }
        return Err(e);
    }
    let smil_stage = stage_upload(config, temporary_smil.path(), &smil_path);
    drop(temporary_smil);
    let mut smil_stage = match smil_stage {
        Ok(s) => s,
        Err(e) => {
            for s in &staged {
                let _ = shell(config, &format!("rm -rf -- {}", quote(&s.stage)));
            }
            return Err(e);
        }
    };
    if let Err(e) = check_cancel() {
        for s in staged.iter().chain(std::iter::once(&smil_stage)) {
            let _ = shell(config, &format!("rm -rf -- {}", quote(&s.stage)));
        }
        return Err(e);
    }
    // A cancellation during the short multi-resource commit waits until all
    // renames (or rollback) finish. No cancellation can strand a moved backup.
    let commit_guard = CommitGuard::new();
    let mut committed = 0usize;
    let result = (|| {
        for s in &mut staged {
            commit_stage(config, s)?;
            committed += 1;
            if let Some(backup) = &s.backup {
                log.push(format!("已保留被覆盖资源备份：{backup}"));
            }
        }
        commit_stage(config, &mut smil_stage)?;
        Ok::<(), String>(())
    })();
    if let Err(e) = result {
        for s in staged.iter().take(committed).rev() {
            rollback_stage(config, s);
        }
        for s in &staged {
            let _ = shell(config, &format!("rm -rf -- {}", quote(&s.stage)));
        }
        let _ = shell(config, &format!("rm -rf -- {}", quote(&smil_stage.stage)));
        return Err(format!(
            "发布提交失败，已尝试恢复被替换的资源；入口未主动切换：{e}"
        ));
    }
    drop(commit_guard);
    let cancelled_after_commit = take_cancel();
    if let Some(backup) = &smil_stage.backup {
        log.push(format!("旧 SMIL 备份：{backup}"));
    }
    log.push("资源与 SMIL 已全部上传并通过大小及 SHA-1 完整性校验".into());
    if cancelled_after_commit {
        log.push("取消请求发生在提交阶段；文件已安全提交，已跳过播放器入口切换".into());
    } else if apply {
        match apply_player(config, &smil_path) {
            Ok(()) => log.push("已向 LoopWall Player 发送持久化播放入口切换请求".into()),
            Err(e) => {
                return Err(format!(
                    "文件已发布到 {smil_path}，应用入口失败，可再次点击应用：{e}"
                ))
            }
        }
    } else {
        log.push("仅上传完成，尚未请求播放器切换入口".into());
    }
    Ok(DeployResult { log, smil_path })
}

/// Player 2.x Android exposes the launcher's index broadcast without requiring
/// the official Launcher. JNI calls changePlayerSettings, saving index_uri.
pub fn apply_player(config: &DeviceConfig, smil_path: &str) -> Result<(), String> {
    let smil = checked_path(config, smil_path, false)?;
    if !exists(config, &smil)? {
        return Err(format!("播放入口不存在：{smil}"));
    }
    let activity = if config.activity.trim().is_empty() {
        format!("{}/.java.GarlicActivity", config.package_name)
    } else if config.activity.contains('/') {
        config.activity.clone()
    } else {
        format!("{}/{}", config.package_name, config.activity)
    };
    if activity.chars().any(|c| c.is_control()) {
        return Err("Activity 设置无效".into());
    }
    let start = shell(config, &format!("am start -W -n {}", quote(&activity)))?;
    if start.contains("Error:") || start.contains("Exception") {
        return Err(start);
    }
    // Receivers are registered at Activity creation, while the native core starts
    // on another thread. Give a cold start time before requesting a new index.
    thread::sleep(Duration::from_secs(3));
    let action = format!("{}.java.SmilIndexReceiver", config.package_name);
    let script = format!(
        "am broadcast --include-stopped-packages -a {} -p {} --es smil_index_path {}",
        quote(&action),
        quote(&config.package_name),
        quote(&smil)
    );
    let output = shell(config, &script)?;
    if !output.contains("Broadcast completed") {
        return Err(format!("播放器未接受广播：{output}"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn paths_do_not_escape() {
        assert!(normalize_remote("/sdcard/a/../b").is_err());
        assert!(normalize_remote("C:\\temp").is_err());
        assert!(normalize_remote("/sdcard/a\nb").is_err());
        assert_eq!(
            normalize_remote("/sdcard//目录/./a b's.mp4").unwrap(),
            "/sdcard/目录/a b's.mp4"
        );
        assert!(!contains_path("/sdcard/root", "/sdcard/root-other/a"));
    }
    #[test]
    fn shell_quote_handles_apostrophe() {
        assert_eq!(quote("a'b;$(x)"), "'a'\"'\"'b;$(x)'");
    }
    #[test]
    fn listing_keeps_unusual_names() {
        let rows = parse_listing("/sdcard/素材/画面 '1'.png\0regular file|123|1797418168\n/sdcard/素材/网页\0directory|4096|1797418168\n".as_bytes()).unwrap();
        assert_eq!(rows[0].name, "画面 '1'.png");
        assert_eq!(rows[0].size, 123);
        assert!(rows[1].is_directory);
    }
    #[test]
    fn package_directory_target_preserves_nested_entry() {
        assert_eq!(
            directory_target("/sdcard/Bridge/site/index.html", "site/index.html").unwrap(),
            "/sdcard/Bridge"
        );
        assert!(directory_target("/sdcard/Bridge/not.html", "index.html").is_err());
        assert!(directory_target("/sdcard/Bridge/index.html", "../index.html").is_err());
    }
    #[test]
    fn remote_refs_resolve_relative_sources_and_entities() {
        let paths = remote_references("<smil><body><img src=\"图片 &amp; 1.png\"/><ref src=\"https://example.org\"/></body></smil>", "/sdcard/demo/index.smil").unwrap();
        assert_eq!(paths, vec!["/sdcard/demo/图片 & 1.png"]);
    }
    #[test]
    fn available_space_reads_android_df() {
        assert_eq!(available_bytes("Filesystem 1K-blocks Used Available Use% Mounted on\n/dev/fuse 10000 3000 7000 30% /storage/emulated"), Some(7_168_000));
    }

    #[test]
    fn cancellation_is_consumed_and_commit_defers_it() {
        with_task(|| {
            cancel_current()?;
            {
                let _commit = CommitGuard::new();
                assert!(!take_cancel());
            }
            assert!(check_cancel().is_err());
            assert!(check_cancel().is_ok());
            Ok(())
        })
        .unwrap();
        assert!(!TASK_ACTIVE.load(Ordering::SeqCst));
    }

    /// Opt-in integration test. Uses a unique child directory and never applies
    /// an index or changes the running player's configuration.
    #[test]
    #[ignore = "requires the explicitly configured ADB device"]
    fn adb_roundtrip_in_isolated_directory() {
        let mut base = DeviceConfig::default();
        if let Ok(path) = std::env::var("GARLIC_TEST_ADB") {
            base.adb_path = path;
        }
        if let Ok(address) = std::env::var("GARLIC_TEST_DEVICE") {
            base.address = address;
        }
        if let Ok(root) = std::env::var("GARLIC_TEST_ROOT") {
            base.root = root;
        }
        let name = format!(".gm-integration-{}", Uuid::new_v4().simple());
        let remote = format!("{}/{name}", base.root.trim_end_matches('/'));
        let local = std::env::temp_dir().join(&name);
        fs::create_dir_all(&local).unwrap();
        create_directory(&base, &remote).unwrap();
        let mut config = base.clone();
        config.root = remote.clone();
        config.smil_path = format!("{remote}/index.smil");
        let result = (|| -> Result<(), String> {
            let src = local.join("素材 '1'.txt");
            fs::write(&src, "资源上传完整性 Ω 中文").map_err(|e| e.to_string())?;
            let target = format!("{remote}/素材 '1'.txt");
            upload_path(&config, src.to_str().unwrap(), &target)?;
            let entries = list_directory(&config, &remote)?;
            if !entries
                .iter()
                .any(|e| e.name == "素材 '1'.txt" && e.size == fs::metadata(&src).unwrap().len())
            {
                return Err("上传后的列表不匹配".into());
            }
            let downloaded = local.join("downloaded.txt");
            download_path(&config, &target, downloaded.to_str().unwrap())?;
            if fs::read(&src).unwrap() != fs::read(&downloaded).unwrap() {
                return Err("拉回数据不一致".into());
            }
            let moved = format!("{remote}/moved.txt");
            move_remote(&config, &target, &moved)?;
            fs::write(&src, "replacement preserves backup").map_err(|e| e.to_string())?;
            upload_path(&config, src.to_str().unwrap(), &moved)?;
            if !list_directory(&config, &remote)?
                .iter()
                .any(|e| e.name.starts_with("moved.txt.gm-backup-"))
            {
                return Err("覆盖未保留原文件备份".into());
            }
            if delete_remote(&config, &remote).is_ok() {
                return Err("根目录保护失效".into());
            }
            if delete_remote(&config, &base.root).is_ok() {
                return Err("范围保护失效".into());
            }
            delete_remote(&config, &moved)?;
            let package = local.join("package");
            fs::create_dir_all(package.join("web")).map_err(|e| e.to_string())?;
            fs::write(
                package.join("web/index.html"),
                "<!doctype html><html><body>Garlic integration</body></html>",
            )
            .map_err(|e| e.to_string())?;
            fs::write(package.join("web/data.txt"), "relative dependency")
                .map_err(|e| e.to_string())?;
            let entry = format!("{remote}/package/web/index.html");
            let mut project = Project::default();
            project.assets = vec![crate::model::Asset {
                id: "web".into(),
                name: "test package".into(),
                kind: "web".into(),
                source: package.to_string_lossy().into(),
                entry: "web/index.html".into(),
                device_path: entry.clone(),
                is_directory: true,
            }];
            let xml = format!("<smil><head><layout><root-layout width=\"1080\" height=\"1920\"/><region id=\"screen\" width=\"100%\" height=\"100%\"/></layout></head><body><ref src=\"{entry}\" type=\"text/html\" region=\"screen\" dur=\"10s\"/></body></smil>");
            let deployed =
                deploy_project(&config, &project, &xml, false, &local.join("manager-temp"))?;
            if deployed.smil_path != config.smil_path || !exists(&config, &config.smil_path)? {
                return Err("投放未提交入口".into());
            }
            let before = shell(&config, &format!("sha1sum {}", quote(&config.smil_path)))?;
            let invalid = xml.replace(&entry, &format!("{remote}/missing.html"));
            if deploy_project(
                &config,
                &project,
                &invalid,
                false,
                &local.join("manager-temp"),
            )
            .is_ok()
            {
                return Err("缺失资源校验失效".into());
            }
            let after = shell(&config, &format!("sha1sum {}", quote(&config.smil_path)))?;
            if before != after {
                return Err("失败投放修改了播放入口".into());
            }
            // Verify replacement of both directory and SMIL keeps old backups.
            deploy_project(&config, &project, &xml, false, &local.join("manager-temp"))?;
            if !list_directory(&config, &remote)?
                .iter()
                .any(|e| e.name.starts_with("index.smil.gm-backup-"))
            {
                return Err("SMIL覆盖未保留备份".into());
            }
            // A cancellation stops a running ADB child within the polling window.
            with_task(|| {
                let cancel_thread = thread::spawn(|| {
                    thread::sleep(Duration::from_millis(150));
                    cancel_current().unwrap();
                });
                let started = Instant::now();
                let cancelled = shell(&config, "sleep 10");
                cancel_thread.join().unwrap();
                if cancelled.is_ok() || started.elapsed() > Duration::from_secs(4) {
                    return Err("运行中任务取消未及时结束".into());
                }
                // Flag was consumed, cleanup/read commands remain usable.
                if shell(&config, "printf recovered")? != "recovered" {
                    return Err("取消后的任务状态未恢复".into());
                }
                Ok(())
            })?;
            Ok(())
        })();
        let cleanup = delete_remote(&base, &remote);
        let _ = fs::remove_dir_all(&local);
        result.unwrap();
        cleanup.unwrap();
    }
}
