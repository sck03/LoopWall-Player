//! Fixed-package APK inspection, data-preserving installation and Device Owner setup.
//! Android Package Manager verifies APK signatures and update signing continuity.
use crate::model::DeviceConfig;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeSet,
    fs::{self, File, OpenOptions},
    io::{Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    time::Duration,
};
use uuid::Uuid;

pub const PLAYER_PACKAGE: &str = "com.sagiadinos.garlic.player";
pub const LAUNCHER_PACKAGE: &str = "com.sagiadinos.garlic.launcher";
pub const LAUNCHER_ADMIN: &str = "com.sagiadinos.garlic.launcher/.receiver.AdminReceiver";
const MAX_APK: u64 = 2 * 1024 * 1024 * 1024;
const MAX_MANIFEST: u64 = 4 * 1024 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum AppKind {
    Player,
    Launcher,
}
impl AppKind {
    fn parse(kind: &str) -> Result<Self, String> {
        match kind {
            "player" => Ok(Self::Player),
            "launcher" => Ok(Self::Launcher),
            _ => Err("应用类型只能是 player 或 launcher".into()),
        }
    }
    fn name(self) -> &'static str {
        match self {
            Self::Player => "player",
            Self::Launcher => "launcher",
        }
    }
    fn package(self) -> &'static str {
        match self {
            Self::Player => PLAYER_PACKAGE,
            Self::Launcher => LAUNCHER_PACKAGE,
        }
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApkInspection {
    pub path: String,
    pub app_kind: String,
    pub package_name: String,
    pub version_name: String,
    pub version_code: u64,
    pub min_sdk: u32,
    pub target_sdk: Option<u32>,
    pub abis: Vec<String>,
    pub size: u64,
    pub sha256: String,
    pub warnings: Vec<String>,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledApp {
    pub package_name: String,
    pub installed: bool,
    pub version_name: Option<String>,
    pub version_code: Option<u64>,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceOwnerStatus {
    pub component: Option<String>,
    pub is_launcher: bool,
    pub message: String,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceAppStatus {
    pub android_api: u32,
    pub android_version: String,
    pub abis: Vec<String>,
    pub player: InstalledApp,
    pub launcher: InstalledApp,
    pub device_owner: DeviceOwnerStatus,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceOwnerAttempt {
    pub success: bool,
    pub message: String,
    pub log: Vec<String>,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallResult {
    pub installed: bool,
    pub app_kind: String,
    pub package_name: String,
    pub version_name: String,
    pub version_code: u64,
    pub device_owner_attempted: bool,
    pub device_owner_success: bool,
    pub device_owner_message: String,
    pub log: Vec<String>,
}

trait Runner {
    fn run(&mut self, args: &[&str], timeout: Duration) -> Result<String, String>;
}
struct AdbRunner<'a>(&'a DeviceConfig);
impl Runner for AdbRunner<'_> {
    fn run(&mut self, args: &[&str], timeout: Duration) -> Result<String, String> {
        String::from_utf8(crate::device::run(self.0, args, timeout, true)?)
            .map(|text| text.trim().to_string())
            .map_err(|_| "ADB 输出不是有效 UTF-8".into())
    }
}
fn query(runner: &mut impl Runner, args: &[&str]) -> Result<String, String> {
    runner.run(args, Duration::from_secs(45))
}

pub fn get_app_status(config: &DeviceConfig) -> Result<DeviceAppStatus, String> {
    status_with(&mut AdbRunner(config))
}
fn device_platform(runner: &mut impl Runner) -> Result<(u32, String, Vec<String>), String> {
    let api = query(runner, &["shell", "getprop", "ro.build.version.sdk"])?
        .trim()
        .parse()
        .map_err(|_| "无法读取设备 Android API 版本".to_string())?;
    let version = query(runner, &["shell", "getprop", "ro.build.version.release"])?;
    let mut abi_text = query(runner, &["shell", "getprop", "ro.product.cpu.abilist"])?;
    if abi_text.trim().is_empty() {
        abi_text = query(runner, &["shell", "getprop", "ro.product.cpu.abi"])?;
    }
    let abis: Vec<String> = abi_text
        .trim()
        .split(',')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .collect();
    if abis.is_empty() {
        return Err("无法读取设备 CPU ABI，请检查 ADB 连接".into());
    }
    Ok((api, version, abis))
}
fn status_with(runner: &mut impl Runner) -> Result<DeviceAppStatus, String> {
    let (android_api, android_version, abis) = device_platform(runner)?;
    let player = installed_app(runner, AppKind::Player)?;
    let launcher = installed_app(runner, AppKind::Launcher)?;
    let device_owner = match read_owner(runner) {
        Ok(component) => DeviceOwnerStatus {
            is_launcher: component.as_deref().map(is_launcher_owner).unwrap_or(false),
            message: if component.is_some() {
                "已读取当前设备所有者"
            } else {
                "当前没有 Device Owner"
            }
            .into(),
            component,
        },
        Err(error) => DeviceOwnerStatus {
            component: None,
            is_launcher: false,
            message: format!("设备所有者状态未知：{error}"),
        },
    };
    Ok(DeviceAppStatus {
        android_api,
        android_version,
        abis,
        player,
        launcher,
        device_owner,
    })
}
fn installed_app(runner: &mut impl Runner, kind: AppKind) -> Result<InstalledApp, String> {
    Ok(parse_installed(
        kind.package(),
        &query(runner, &["shell", "dumpsys", "package", kind.package()])?,
    ))
}
fn parse_installed(package: &str, text: &str) -> InstalledApp {
    let version_name = text
        .lines()
        .find_map(|line| line.trim().strip_prefix("versionName="))
        .filter(|value| !value.is_empty() && *value != "null")
        .map(str::to_string);
    let version_code = text
        .lines()
        .find_map(|line| line.trim().strip_prefix("versionCode="))
        .and_then(|value| value.split_whitespace().next())
        .and_then(|value| value.parse().ok());
    InstalledApp {
        package_name: package.into(),
        installed: version_code.is_some(),
        version_name,
        version_code,
    }
}
fn read_owner(runner: &mut impl Runner) -> Result<Option<String>, String> {
    parse_owner(&query(runner, &["shell", "dumpsys", "device_policy"])?)
}
fn parse_owner(text: &str) -> Result<Option<String>, String> {
    let lines: Vec<_> = text.lines().collect();
    let component = regex::Regex::new(r"ComponentInfo\{([^}\s]+)\}").map_err(|e| e.to_string())?;
    for (index, line) in lines.iter().enumerate() {
        let trimmed = line.trim();
        let lower = trimmed.to_ascii_lowercase();
        if lower.starts_with("device owner:")
            || lower.starts_with("device owner (")
            || lower.starts_with("mdeviceowner=")
        {
            if lower.ends_with("null") || lower.ends_with("none") {
                return Ok(None);
            }
            for candidate in lines.iter().skip(index).take(12) {
                if candidate.trim().starts_with("Profile Owner") {
                    break;
                }
                if let Some(found) = component.captures(candidate) {
                    return Ok(Some(found[1].into()));
                }
            }
            return Err("设备报告了 Device Owner 字段，但组件格式无法识别".into());
        }
    }
    let lower = text.to_ascii_lowercase();
    if lower.contains("no device owner") {
        return Ok(None);
    }
    if lower.lines().any(|line| {
        let trimmed = line.trim();
        (trimmed.starts_with("device owner") || trimmed.starts_with("mdeviceowner"))
            && !trimmed.starts_with("device owner type")
    }) {
        return Err("设备提供了无法识别的 Device Owner 字段，未尝试更改管理关系".into());
    }
    if lower.contains("device policy manager state") {
        Ok(None)
    } else {
        Err("设备未提供可识别的 device_policy 状态".into())
    }
}
fn is_launcher_owner(component: &str) -> bool {
    let Some((package, class)) = component.split_once('/') else {
        return false;
    };
    package == LAUNCHER_PACKAGE
        && (class == ".receiver.AdminReceiver"
            || class == "com.sagiadinos.garlic.launcher.receiver.AdminReceiver")
}

pub fn attempt_device_owner(config: &DeviceConfig) -> Result<DeviceOwnerAttempt, String> {
    owner_attempt_with(&mut AdbRunner(config))
}
fn owner_attempt_with(runner: &mut impl Runner) -> Result<DeviceOwnerAttempt, String> {
    if !installed_app(runner, AppKind::Launcher)?.installed {
        return Ok(DeviceOwnerAttempt {
            success: false,
            message: "请先安装 LoopWall Launcher，再设置 Device Owner".into(),
            log: vec![],
        });
    }
    let owner = read_owner(runner)?;
    if let Some(owner) = owner {
        return Ok(DeviceOwnerAttempt {
            success: is_launcher_owner(&owner),
            message: if is_launcher_owner(&owner) {
                "LoopWall Launcher 已是 Device Owner".into()
            } else {
                format!("设备已有其他 Device Owner：{owner}；未更改现有管理关系")
            },
            log: vec![],
        });
    }
    let mut log = vec![format!("尝试设置 Device Owner：{LAUNCHER_ADMIN}（用户 0）")];
    let command = runner.run(
        &[
            "shell",
            "dpm",
            "set-device-owner",
            "--user",
            "0",
            LAUNCHER_ADMIN,
        ],
        Duration::from_secs(90),
    );
    match command {
        Err(error) => Ok(DeviceOwnerAttempt {
            success: false,
            message: explain_owner_error(&error),
            log: vec![log.remove(0), clipped(&error)],
        }),
        Ok(output) => {
            log.push(clipped(&output));
            match read_owner(runner) {
                Ok(Some(owner)) if is_launcher_owner(&owner) => Ok(DeviceOwnerAttempt {
                    success: true,
                    message: "LoopWall Launcher 已设为 Device Owner".into(),
                    log,
                }),
                Ok(_) => Ok(DeviceOwnerAttempt {
                    success: false,
                    message: explain_owner_error(&output),
                    log,
                }),
                Err(error) => {
                    log.push(clipped(&error));
                    Ok(DeviceOwnerAttempt {
                        success: false,
                        message: "设置命令已返回，但无法复核 Device Owner；请刷新状态确认".into(),
                        log,
                    })
                }
            }
        }
    }
}
fn clipped(text: &str) -> String {
    text.chars().take(16_384).collect()
}
fn explain_owner_error(error: &str) -> String {
    let lower = error.to_ascii_lowercase();
    let reason = if lower.contains("accounts") || lower.contains("account on") {
        "设备上已有账号，Android 不允许直接设置 Device Owner"
    } else if lower.contains("already")
        && (lower.contains("owner") || lower.contains("provisioned"))
    {
        "设备已有管理者或已完成配置，Android 拒绝设置 Device Owner"
    } else if lower.contains("not allowed")
        || lower.contains("setup")
        || lower.contains("provision")
    {
        "设备当前的配置状态不允许设置 Device Owner"
    } else if lower.contains("unknown admin") || lower.contains("bad component") {
        "设备未识别 Launcher 管理组件，请确认安装了配套 Launcher"
    } else if lower.contains("取消") || lower.contains("超时") || lower.contains("offline") {
        "设置过程被中断或设备离线，Device Owner 状态尚未确认"
    } else {
        "Android 未确认 Device Owner 设置成功"
    };
    format!(
        "{reason}。应用安装不受影响；未执行 root、清除账号或恢复出厂设置。详细信息：{}",
        clipped(error)
    )
}

pub fn inspect_apk(path: &str, app_kind: &str) -> Result<ApkInspection, String> {
    let kind = AppKind::parse(app_kind)?;
    inspect_file(Path::new(path), kind)
}
fn inspect_file(path: &Path, kind: AppKind) -> Result<ApkInspection, String> {
    let metadata = fs::symlink_metadata(path).map_err(|e| format!("无法读取 APK：{e}"))?;
    if !metadata.is_file() || metadata.file_type().is_symlink() {
        return Err("请选择普通 APK 文件，不支持目录或符号链接".into());
    }
    if metadata.len() == 0 || metadata.len() > MAX_APK {
        return Err("APK 大小无效或超过 2 GiB 限制".into());
    }
    let mut file = File::open(path).map_err(|e| e.to_string())?;
    let mut hash = Sha256::new();
    let mut buffer = [0u8; 131_072];
    let mut read_bytes = 0u64;
    loop {
        let size = file.read(&mut buffer).map_err(|e| e.to_string())?;
        if size == 0 {
            break;
        }
        read_bytes += size as u64;
        if read_bytes > MAX_APK {
            return Err("读取时 APK 超出大小限制".into());
        }
        hash.update(&buffer[..size]);
    }
    let mut archive = zip::ZipArchive::new(File::open(path).map_err(|e| e.to_string())?)
        .map_err(|e| format!("APK 不是有效 ZIP：{e}"))?;
    if archive.len() > 100_000 {
        return Err("APK 文件条目过多".into());
    }
    verify_central_directory(path, archive.central_directory_start(), archive.len())?;
    let mut manifests = 0usize;
    let mut abis = BTreeSet::new();
    for name in archive.file_names() {
        if name == "AndroidManifest.xml" {
            manifests += 1;
        }
        let parts: Vec<_> = name.split('/').collect();
        if parts.len() == 3
            && parts[0] == "lib"
            && parts[2].ends_with(".so")
            && !parts[1].is_empty()
        {
            abis.insert(parts[1].to_string());
        }
    }
    if manifests != 1 {
        return Err("APK 必须包含唯一 AndroidManifest.xml".into());
    }
    let manifest = {
        let entry = archive
            .by_name("AndroidManifest.xml")
            .map_err(|e| e.to_string())?;
        if entry.size() > MAX_MANIFEST {
            return Err("APK manifest 过大".into());
        }
        let mut bytes = Vec::new();
        entry
            .take(MAX_MANIFEST + 1)
            .read_to_end(&mut bytes)
            .map_err(|e| e.to_string())?;
        if bytes.len() as u64 > MAX_MANIFEST {
            return Err("解压后的 manifest 超过限制".into());
        }
        parse_manifest(&bytes)?
    };
    if manifest.package != kind.package() {
        return Err(format!(
            "APK 包名不匹配：期望 {}，实际 {}；已停止安装",
            kind.package(),
            manifest.package
        ));
    }
    if manifest.split {
        return Err("所选 APK 是拆分包，无法单独安装；请选择完整 APK".into());
    }
    let mut warnings = vec![
        "APK 签名有效性及更新签名一致性由设备 Android Package Manager 在安装时强制验证".into(),
    ];
    if manifest.version_name.starts_with('@') {
        warnings.push("versionName 使用资源引用；安装后读取实际版本名称".into());
    }
    if abis.is_empty() {
        warnings.push("未发现 native lib；该 APK 按通用架构检查".into());
    }
    Ok(ApkInspection {
        path: path
            .canonicalize()
            .map_err(|e| e.to_string())?
            .to_string_lossy()
            .into(),
        app_kind: kind.name().into(),
        package_name: manifest.package,
        version_name: manifest.version_name,
        version_code: manifest.version_code,
        min_sdk: manifest.min_sdk,
        target_sdk: manifest.target_sdk,
        abis: abis.into_iter().collect(),
        size: read_bytes,
        sha256: format!("{:x}", hash.finalize()),
        warnings,
    })
}

// zip's name map merges duplicate entries. Count the original central records
// so an ambiguous manifest (or any duplicate ZIP path) is rejected explicitly.
fn verify_central_directory(path: &Path, start: u64, unique_count: usize) -> Result<(), String> {
    let mut file = File::open(path).map_err(|e| e.to_string())?;
    let length = file.metadata().map_err(|e| e.to_string())?.len();
    file.seek(SeekFrom::Start(start))
        .map_err(|e| e.to_string())?;
    let mut count = 0usize;
    loop {
        let mut signature = [0u8; 4];
        file.read_exact(&mut signature)
            .map_err(|_| "APK ZIP 中央目录截断")?;
        match u32::from_le_bytes(signature) {
            0x0605_4b50 | 0x0606_4b50 => break,
            0x0201_4b50 => {}
            _ => return Err("APK ZIP 中央目录格式无效".into()),
        }
        count += 1;
        if count > 100_000 {
            return Err("APK 文件条目过多".into());
        }
        let mut header = [0u8; 42];
        file.read_exact(&mut header)
            .map_err(|_| "APK ZIP 条目截断")?;
        let variable =
            u16_at(&header, 24)? as u64 + u16_at(&header, 26)? as u64 + u16_at(&header, 28)? as u64;
        let next = file
            .stream_position()
            .map_err(|e| e.to_string())?
            .checked_add(variable)
            .ok_or("APK ZIP 偏移溢出")?;
        if next > length {
            return Err("APK ZIP 条目范围无效".into());
        }
        file.seek(SeekFrom::Start(next))
            .map_err(|e| e.to_string())?;
    }
    if count != unique_count {
        return Err("APK ZIP 包含重复文件名；无法安全确认唯一 manifest".into());
    }
    Ok(())
}

struct Snapshot {
    folder: PathBuf,
    path: PathBuf,
    guard: Option<File>,
}
impl Snapshot {
    fn create(source: &str) -> Result<Self, String> {
        let folder = std::env::temp_dir().join(format!("loopwall-apk-{}", Uuid::new_v4()));
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            fs::DirBuilder::new()
                .mode(0o700)
                .create(&folder)
                .map_err(|e| e.to_string())?;
        }
        #[cfg(not(unix))]
        fs::create_dir(&folder).map_err(|e| e.to_string())?;
        let path = folder.join("update.apk");
        let result = (|| -> Result<File, String> {
            let mut options = OpenOptions::new();
            options.create_new(true).read(true).write(true);
            #[cfg(windows)]
            {
                use std::os::windows::fs::OpenOptionsExt;
                options.share_mode(1);
            }
            let mut output = options.open(&path).map_err(|e| e.to_string())?;
            let input = File::open(source).map_err(|e| format!("无法打开 APK：{e}"))?;
            let copied = std::io::copy(&mut input.take(MAX_APK + 1), &mut output)
                .map_err(|e| e.to_string())?;
            if copied == 0 || copied > MAX_APK {
                return Err("APK 大小无效或超过 2 GiB".into());
            }
            output.flush().map_err(|e| e.to_string())?;
            Ok(output)
        })();
        match result {
            Ok(guard) => Ok(Self {
                folder,
                path,
                guard: Some(guard),
            }),
            Err(error) => {
                let _ = fs::remove_dir_all(&folder);
                Err(error)
            }
        }
    }
}
impl Drop for Snapshot {
    fn drop(&mut self) {
        // Windows denies changes to the snapshot during inspection/installation.
        // Release the handle before deleting the private temporary directory.
        drop(self.guard.take());
        let _ = fs::remove_dir_all(&self.folder);
    }
}

pub fn install_apk(
    config: &DeviceConfig,
    path: &str,
    app_kind: &str,
    attempt_owner: bool,
    expected_sha256: &str,
) -> Result<InstallResult, String> {
    let kind = AppKind::parse(app_kind)?;
    install_snapshot_with(
        &mut AdbRunner(config),
        path,
        kind,
        attempt_owner,
        expected_sha256,
    )
}
fn install_snapshot_with(
    runner: &mut impl Runner,
    path: &str,
    kind: AppKind,
    attempt_owner: bool,
    expected_sha256: &str,
) -> Result<InstallResult, String> {
    if expected_sha256.len() != 64 || !expected_sha256.bytes().all(|byte| byte.is_ascii_hexdigit())
    {
        return Err("安装前缺少有效的 APK SHA-256 摘要，请重新检查 APK".into());
    }
    let snapshot = Snapshot::create(path)?;
    let inspection = inspect_file(&snapshot.path, kind)?;
    if !inspection.sha256.eq_ignore_ascii_case(expected_sha256) {
        return Err(
            "APK 已在检查后发生变化，SHA-256 摘要不一致；未执行安装，请重新检查文件".into(),
        );
    }
    install_with(runner, &snapshot.path, &inspection, kind, attempt_owner)
}
fn install_with(
    runner: &mut impl Runner,
    path: &Path,
    apk: &ApkInspection,
    kind: AppKind,
    attempt_owner: bool,
) -> Result<InstallResult, String> {
    let (api, _, abis) = device_platform(runner)?;
    if api < apk.min_sdk {
        return Err(format!(
            "APK 最低要求 Android API {}，设备为 API {api}；未执行安装",
            apk.min_sdk
        ));
    }
    if !apk.abis.is_empty() && !apk.abis.iter().any(|abi| abis.contains(abi)) {
        return Err(format!(
            "APK 架构 {} 与设备 {} 不兼容；未执行安装",
            apk.abis.join(", "),
            abis.join(", ")
        ));
    }
    let path = path.to_str().ok_or("APK 临时路径不是有效 Unicode")?;
    let output = runner
        .run(&["install", "-r", path], Duration::from_secs(600))
        .map_err(|error| explain_install_error(&error))?;
    if output.contains("Failure [") || !output.lines().any(|line| line.trim() == "Success") {
        return Err(explain_install_error(&output));
    }
    let mut log = vec![
        format!(
            "已用 adb install -r 安装 {}；未卸载应用或清除数据",
            kind.package()
        ),
        clipped(&output),
    ];
    let installed = match installed_app(runner, kind) {
        Ok(app) if app.installed && app.version_code == Some(apk.version_code) => Some(app),
        Ok(_) => return Err("安装命令返回 Success，但设备版本与 APK 不一致；结果未确认，请刷新应用状态；未继续设置 Device Owner".into()),
        Err(error) => { log.push(format!("Android 已确认安装成功，随后版本读取失败：{error}")); None }
    };
    let owner_attempted = kind == AppKind::Launcher && attempt_owner;
    let owner = if owner_attempted {
        match owner_attempt_with(runner) {
            Ok(result) => result,
            Err(error) => DeviceOwnerAttempt {
                success: false,
                message: format!("应用已安装，但无法检查 Device Owner：{error}"),
                log: vec![],
            },
        }
    } else {
        DeviceOwnerAttempt {
            success: false,
            message: if kind == AppKind::Player {
                "播放器已安装；Device Owner 由 Launcher 承担"
            } else {
                "未尝试设置 Device Owner"
            }
            .into(),
            log: vec![],
        }
    };
    log.extend(owner.log);
    Ok(InstallResult {
        installed: true,
        app_kind: kind.name().into(),
        package_name: kind.package().into(),
        version_name: installed
            .and_then(|app| app.version_name)
            .unwrap_or_else(|| apk.version_name.clone()),
        version_code: apk.version_code,
        device_owner_attempted: owner_attempted,
        device_owner_success: owner.success,
        device_owner_message: owner.message,
        log,
    })
}
fn explain_install_error(error: &str) -> String {
    let reason = if error.contains("UPDATE_INCOMPATIBLE")
        || error.contains("INCONSISTENT_CERTIFICATES")
        || error.contains("CERTIFICATE_ENCODING")
    {
        "APK 与已安装应用的签名不一致；为保留数据，未卸载旧版本。请使用同一签名的更新包"
    } else if error.contains("VERSION_DOWNGRADE") {
        "Android 拒绝版本降级；未使用绕过降级的参数，请选择版本号更高的 APK"
    } else if error.contains("NO_MATCHING_ABIS") {
        "APK 与设备 CPU 架构不兼容"
    } else if error.contains("OLDER_SDK") {
        "设备 Android 版本低于 APK 最低要求"
    } else if error.contains("INSUFFICIENT_STORAGE") {
        "设备存储空间不足；请先检查空间"
    } else if error.contains("NO_CERTIFICATES") || error.contains("BAD_SIGNATURE") {
        "Android 拒绝未签名或签名无效的 APK"
    } else if error.contains("取消") || error.contains("超时") || error.contains("offline") {
        "ADB 安装被中断，设备可能仍在处理；安装状态未确认，请刷新状态后决定是否重试"
    } else {
        "Android 未确认安装成功；未卸载旧应用或清除应用数据"
    };
    format!("{reason}。详细信息：{}", clipped(error))
}

#[derive(Default, Debug)]
struct Manifest {
    package: String,
    version_name: String,
    version_code: u64,
    min_sdk: u32,
    target_sdk: Option<u32>,
    split: bool,
}
const ANDROID_NS: &str = "http://schemas.android.com/apk/res/android";
fn parse_manifest(bytes: &[u8]) -> Result<Manifest, String> {
    let text_start = bytes.strip_prefix(&[0xef, 0xbb, 0xbf]).unwrap_or(bytes);
    if text_start
        .iter()
        .copied()
        .skip_while(u8::is_ascii_whitespace)
        .next()
        == Some(b'<')
    {
        return parse_text_manifest(bytes);
    }
    parse_binary_manifest(bytes)
}
fn parse_text_manifest(bytes: &[u8]) -> Result<Manifest, String> {
    let text = std::str::from_utf8(bytes).map_err(|_| "manifest XML 不是 UTF-8")?;
    let doc = roxmltree::Document::parse(text).map_err(|e| format!("manifest XML 无效：{e}"))?;
    let root = doc.root_element();
    if root.tag_name().name() != "manifest" || root.tag_name().namespace().is_some() {
        return Err("APK manifest 根节点无效".into());
    }
    let package = root
        .attribute("package")
        .ok_or("APK manifest 缺少包名")?
        .to_string();
    let code = root
        .attribute((ANDROID_NS, "versionCode"))
        .ok_or("APK manifest 缺少 versionCode")?;
    let major = root
        .attribute((ANDROID_NS, "versionCodeMajor"))
        .map(parse_integer)
        .transpose()?
        .unwrap_or(0);
    let mut sdk_nodes = root.children().filter(|node| node.has_tag_name("uses-sdk"));
    let sdk = sdk_nodes.next();
    if sdk_nodes.next().is_some() {
        return Err("manifest 包含重复 uses-sdk".into());
    }
    let min_sdk = sdk
        .and_then(|node| node.attribute((ANDROID_NS, "minSdkVersion")))
        .map(parse_integer)
        .transpose()?
        .unwrap_or(1);
    let target_sdk = sdk
        .and_then(|node| node.attribute((ANDROID_NS, "targetSdkVersion")))
        .map(parse_integer)
        .transpose()?;
    Ok(Manifest {
        package,
        version_name: root
            .attribute((ANDROID_NS, "versionName"))
            .unwrap_or("")
            .into(),
        version_code: ((major as u64) << 32) | parse_integer(code)? as u64,
        min_sdk,
        target_sdk,
        split: root
            .attribute("split")
            .is_some_and(|value| !value.is_empty()),
    })
}
fn parse_integer(value: &str) -> Result<u32, String> {
    value
        .strip_prefix("0x")
        .map(|s| u32::from_str_radix(s, 16))
        .unwrap_or_else(|| value.parse())
        .map_err(|_| format!("manifest 数值字段无效：{value}"))
}
fn u16_at(bytes: &[u8], pos: usize) -> Result<u16, String> {
    let data = bytes
        .get(pos..pos.checked_add(2).ok_or("manifest 偏移溢出")?)
        .ok_or("manifest 数据截断")?;
    Ok(u16::from_le_bytes([data[0], data[1]]))
}
fn u32_at(bytes: &[u8], pos: usize) -> Result<u32, String> {
    let data = bytes
        .get(pos..pos.checked_add(4).ok_or("manifest 偏移溢出")?)
        .ok_or("manifest 数据截断")?;
    Ok(u32::from_le_bytes([data[0], data[1], data[2], data[3]]))
}
fn length8(bytes: &[u8], pos: &mut usize) -> Result<usize, String> {
    let first = *bytes.get(*pos).ok_or("manifest 字符串截断")?;
    *pos += 1;
    if first & 0x80 == 0 {
        Ok(first as usize)
    } else {
        let next = *bytes.get(*pos).ok_or("manifest 字符串截断")?;
        *pos += 1;
        Ok((((first & 0x7f) as usize) << 8) | next as usize)
    }
}
fn length16(bytes: &[u8], pos: &mut usize) -> Result<usize, String> {
    let first = u16_at(bytes, *pos)?;
    *pos += 2;
    if first & 0x8000 == 0 {
        Ok(first as usize)
    } else {
        let next = u16_at(bytes, *pos)?;
        *pos += 2;
        Ok((((first & 0x7fff) as usize) << 16) | next as usize)
    }
}
fn string_pool(chunk: &[u8], header: usize) -> Result<Vec<String>, String> {
    if header < 28 {
        return Err("manifest string pool header 无效".into());
    }
    let count = u32_at(chunk, 8)? as usize;
    let styles = u32_at(chunk, 12)? as usize;
    let utf8 = u32_at(chunk, 16)? & 0x100 != 0;
    let start = u32_at(chunk, 20)? as usize;
    let style_start = u32_at(chunk, 24)? as usize;
    if count > 100_000
        || start < header.saturating_add(count.saturating_add(styles).saturating_mul(4))
        || start > chunk.len()
    {
        return Err("manifest string pool 索引无效".into());
    }
    let end = if style_start == 0 {
        chunk.len()
    } else {
        style_start
    };
    let data = chunk
        .get(start..end)
        .ok_or("manifest string pool 范围无效")?;
    let mut result = Vec::with_capacity(count);
    let mut total = 0usize;
    for index in 0..count {
        let mut pos = u32_at(chunk, header + index * 4)? as usize;
        let value = if utf8 {
            let units = length8(data, &mut pos)?;
            let length = length8(data, &mut pos)?;
            let text = std::str::from_utf8(
                data.get(pos..pos + length)
                    .ok_or("manifest UTF-8 字符串截断")?,
            )
            .map_err(|_| "manifest UTF-8 无效")?;
            if data.get(pos + length) != Some(&0) || text.encode_utf16().count() != units {
                return Err("manifest UTF-8 长度无效".into());
            }
            text.to_string()
        } else {
            let length = length16(data, &mut pos)?;
            let raw = data
                .get(pos..pos + length * 2)
                .ok_or("manifest UTF-16 字符串截断")?;
            if u16_at(data, pos + length * 2)? != 0 {
                return Err("manifest UTF-16 缺少终止符".into());
            }
            let units: Vec<_> = raw
                .chunks_exact(2)
                .map(|pair| u16::from_le_bytes([pair[0], pair[1]]))
                .collect();
            String::from_utf16(&units).map_err(|_| "manifest UTF-16 无效")?
        };
        total = total.saturating_add(value.len());
        if total > 16 * 1024 * 1024 {
            return Err("manifest 字符串解码总量过大".into());
        }
        result.push(value);
    }
    Ok(result)
}
fn pool_string(pool: &[String], index: u32) -> Result<&str, String> {
    pool.get(index as usize)
        .map(String::as_str)
        .ok_or_else(|| "manifest 字符串索引越界".into())
}
struct Attribute {
    namespace: String,
    name: String,
    text: Option<String>,
    integer: Option<u32>,
}
const MAX_XML_CLONED_BYTES: usize = 16 * 1024 * 1024;
const MAX_XML_DEPTH: usize = 128;
const MAX_XML_ELEMENT_ATTRIBUTES: usize = 1024;
const MAX_XML_TOTAL_ATTRIBUTES: usize = 32_768;
const MAX_XML_ELEMENTS: usize = 32_768;

// String-pool entries can be referenced repeatedly. Charge every owned copy
// before allocation, including metadata copied out of the root attributes.
struct XmlCloneBudget(usize);
impl XmlCloneBudget {
    fn reserve(&mut self, bytes: usize) -> Result<(), String> {
        self.0 = self
            .0
            .checked_sub(bytes)
            .ok_or("manifest 元素和属性字符串复制总量超过限制")?;
        Ok(())
    }
    fn copy(&mut self, value: &str) -> Result<String, String> {
        self.reserve(value.len())?;
        Ok(value.to_owned())
    }
}
fn numeric_attr(attributes: &[Attribute], name: &str) -> Result<Option<u32>, String> {
    let Some(attr) = attributes
        .iter()
        .find(|a| a.namespace == ANDROID_NS && a.name == name)
    else {
        return Ok(None);
    };
    if let Some(value) = attr.integer {
        return Ok(Some(value));
    }
    attr.text
        .as_deref()
        .ok_or_else(|| format!("manifest {name} 必须为数值"))
        .and_then(parse_integer)
        .map(Some)
}
fn parse_binary_manifest(bytes: &[u8]) -> Result<Manifest, String> {
    parse_binary_manifest_with_budget(bytes, XmlCloneBudget(MAX_XML_CLONED_BYTES))
}
fn parse_binary_manifest_with_budget(
    bytes: &[u8],
    mut budget: XmlCloneBudget,
) -> Result<Manifest, String> {
    if u16_at(bytes, 0)? != 3 || u16_at(bytes, 2)? < 8 || u32_at(bytes, 4)? as usize != bytes.len()
    {
        return Err("APK manifest 不是有效 Android binary XML".into());
    }
    let mut pos = u16_at(bytes, 2)? as usize;
    let mut pool = None;
    let mut stack = Vec::<(String, String)>::new();
    let mut manifest = None;
    let mut seen_sdk = false;
    let mut total_attributes = 0usize;
    let mut elements = 0usize;
    while pos < bytes.len() {
        let kind = u16_at(bytes, pos)?;
        let header = u16_at(bytes, pos + 2)? as usize;
        let size = u32_at(bytes, pos + 4)? as usize;
        if header < 8 || size < header {
            return Err("manifest chunk 长度无效".into());
        }
        let chunk = bytes
            .get(pos..pos.checked_add(size).ok_or("manifest chunk 溢出")?)
            .ok_or("manifest chunk 截断")?;
        match kind {
            1 => {
                if pool.is_some() {
                    return Err("manifest 包含重复字符串池".into());
                }
                pool = Some(string_pool(chunk, header)?);
            }
            0x0102 => {
                if stack.len() >= MAX_XML_DEPTH {
                    return Err("manifest 元素嵌套过深".into());
                }
                elements += 1;
                if elements > MAX_XML_ELEMENTS {
                    return Err("manifest 元素条目过多".into());
                }
                let strings = pool.as_ref().ok_or("manifest 缺少字符串池")?;
                if header < 16 {
                    return Err("manifest element header 无效".into());
                }
                let ns = u32_at(chunk, header)?;
                let namespace = budget.copy(if ns == u32::MAX {
                    ""
                } else {
                    pool_string(strings, ns)?
                })?;
                let name = budget.copy(pool_string(strings, u32_at(chunk, header + 4)?)?)?;
                let start = header + u16_at(chunk, header + 8)? as usize;
                let attr_size = u16_at(chunk, header + 10)? as usize;
                let count = u16_at(chunk, header + 12)? as usize;
                total_attributes += count;
                if count > MAX_XML_ELEMENT_ATTRIBUTES || total_attributes > MAX_XML_TOTAL_ATTRIBUTES
                {
                    return Err("manifest 属性条目过多".into());
                }
                if attr_size < 20 || start < header + 20 || start + count * attr_size > chunk.len()
                {
                    return Err("manifest 属性范围无效".into());
                }
                let mut attributes = Vec::with_capacity(count);
                let mut keys = BTreeSet::new();
                for index in 0..count {
                    let offset = start + index * attr_size;
                    let ns = u32_at(chunk, offset)?;
                    let namespace_ref = if ns == u32::MAX {
                        ""
                    } else {
                        pool_string(strings, ns)?
                    };
                    let name_ref = pool_string(strings, u32_at(chunk, offset + 4)?)?;
                    if !keys.insert((namespace_ref, name_ref)) {
                        return Err("manifest 包含重复属性".into());
                    }
                    let namespace = budget.copy(namespace_ref)?;
                    let attr_name = budget.copy(name_ref)?;
                    let raw = u32_at(chunk, offset + 8)?;
                    if u16_at(chunk, offset + 12)? < 8 {
                        return Err("manifest typed value 无效".into());
                    }
                    let value_type = chunk[offset + 15];
                    let value = u32_at(chunk, offset + 16)?;
                    let text = if value_type == 3 {
                        Some(budget.copy(pool_string(strings, value)?)?)
                    } else if raw != u32::MAX {
                        Some(budget.copy(pool_string(strings, raw)?)?)
                    } else if value_type == 1 {
                        budget.reserve(11)?;
                        Some(format!("@0x{value:08x}"))
                    } else {
                        None
                    };
                    attributes.push(Attribute {
                        namespace,
                        name: attr_name,
                        text,
                        integer: if (0x10..=0x1f).contains(&value_type) {
                            Some(value)
                        } else {
                            None
                        },
                    });
                }
                if stack.is_empty() {
                    if manifest.is_some() || name != "manifest" || !namespace.is_empty() {
                        return Err("manifest 根节点无效或重复".into());
                    }
                    let package = attributes
                        .iter()
                        .find(|a| a.namespace.is_empty() && a.name == "package")
                        .and_then(|a| a.text.as_deref())
                        .ok_or("manifest 缺少包名")?;
                    let package = budget.copy(package)?;
                    let code = numeric_attr(&attributes, "versionCode")?
                        .ok_or("manifest 缺少 versionCode")?;
                    let major = numeric_attr(&attributes, "versionCodeMajor")?.unwrap_or(0);
                    manifest = Some(Manifest {
                        package,
                        version_name: budget.copy(
                            attributes
                                .iter()
                                .find(|a| a.namespace == ANDROID_NS && a.name == "versionName")
                                .and_then(|a| a.text.as_deref())
                                .unwrap_or_default(),
                        )?,
                        version_code: ((major as u64) << 32) | code as u64,
                        min_sdk: 1,
                        target_sdk: None,
                        split: attributes.iter().any(|a| {
                            a.namespace.is_empty()
                                && a.name == "split"
                                && a.text.as_deref().is_some_and(|s| !s.is_empty())
                        }),
                    });
                } else if stack.len() == 1 && name == "uses-sdk" && namespace.is_empty() {
                    if seen_sdk {
                        return Err("manifest 包含重复 uses-sdk".into());
                    }
                    seen_sdk = true;
                    let entry = manifest.as_mut().ok_or("manifest 根节点不存在")?;
                    entry.min_sdk = numeric_attr(&attributes, "minSdkVersion")?.unwrap_or(1);
                    entry.target_sdk = numeric_attr(&attributes, "targetSdkVersion")?;
                }
                stack.push((namespace, name));
            }
            0x0103 => {
                let strings = pool.as_ref().ok_or("manifest 缺少字符串池")?;
                if header < 16 {
                    return Err("manifest end element header 无效".into());
                }
                let ns = u32_at(chunk, header)?;
                let namespace = if ns == u32::MAX {
                    ""
                } else {
                    pool_string(strings, ns)?
                };
                let name = pool_string(strings, u32_at(chunk, header + 4)?)?;
                if stack
                    .pop()
                    .as_ref()
                    .map(|(ns, tag)| (ns.as_str(), tag.as_str()))
                    != Some((namespace, name))
                {
                    return Err("manifest 节点未正确闭合".into());
                }
            }
            _ => {}
        }
        pos += size;
    }
    if !stack.is_empty() {
        return Err("manifest 节点未闭合".into());
    }
    manifest.ok_or_else(|| "manifest 缺少根节点".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::VecDeque;

    #[derive(Default)]
    struct FakeAdb {
        calls: Vec<Vec<String>>,
        replies: VecDeque<Result<String, String>>,
    }
    impl FakeAdb {
        fn new(replies: &[&str]) -> Self {
            Self {
                calls: vec![],
                replies: replies.iter().map(|s| Ok((*s).into())).collect(),
            }
        }
        fn platform(abi: &str) -> Self {
            Self::new(&["28", "9", abi])
        }
        fn assert_safe(&self) {
            for args in &self.calls {
                assert!(!args.iter().any(|arg| [
                    "uninstall",
                    "root",
                    "-d",
                    "-t",
                    "remove-active-admin",
                    "wipe-data"
                ]
                .contains(&arg.as_str())));
            }
        }
    }
    impl Runner for FakeAdb {
        fn run(&mut self, args: &[&str], _: Duration) -> Result<String, String> {
            self.calls
                .push(args.iter().map(|arg| (*arg).into()).collect());
            self.replies
                .pop_front()
                .expect("Unexpected ADB command; no real ADB may run")
        }
    }
    struct Temp(PathBuf);
    impl Temp {
        fn new() -> Self {
            let path =
                std::env::temp_dir().join(format!("loopwall-maintenance-test-{}", Uuid::new_v4()));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
        fn apk(&self, name: &str, manifest: &[u8], abi: Option<&str>) -> PathBuf {
            let path = self.0.join(name);
            let mut writer = zip::ZipWriter::new(File::create(&path).unwrap());
            let options = zip::write::SimpleFileOptions::default();
            writer.start_file("AndroidManifest.xml", options).unwrap();
            writer.write_all(manifest).unwrap();
            if let Some(abi) = abi {
                writer
                    .start_file(format!("lib/{abi}/libplayer.so"), options)
                    .unwrap();
                writer.write_all(b"test native placeholder").unwrap();
            }
            writer.finish().unwrap();
            path
        }
    }
    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    fn text_manifest(package: &str) -> String {
        format!(
            r#"<?xml version="1.0"?><manifest xmlns:android="{ANDROID_NS}" package="{package}" android:versionCode="1082" android:versionName="2.0.0"><uses-sdk android:minSdkVersion="23" android:targetSdkVersion="35"/></manifest>"#
        )
    }
    fn apk_info(kind: AppKind) -> ApkInspection {
        ApkInspection {
            path: "fixture.apk".into(),
            app_kind: kind.name().into(),
            package_name: kind.package().into(),
            version_name: "2.0.0".into(),
            version_code: 1082,
            min_sdk: 23,
            target_sdk: Some(35),
            abis: vec!["arm64-v8a".into()],
            size: 100,
            sha256: "a".repeat(64),
            warnings: vec![],
        }
    }
    const INSTALLED: &str =
        "Packages:\n  versionCode=1082 minSdk=23 targetSdk=35\n  versionName=2.0.0\n";
    const NO_OWNER: &str =
        "Current Device Policy Manager state:\n  Enabled Device Admins (User 0):\n";
    fn owner(component: &str) -> String {
        format!("Current Device Policy Manager state:\n  Device Owner:\n    admin=ComponentInfo{{{component}}}\n    User ID: 0")
    }

    #[test]
    fn package_and_app_kind_are_fixed() {
        assert!(AppKind::parse("com.attacker.app").is_err());
        let temp = Temp::new();
        let apk = temp.apk(
            "wrong.apk",
            text_manifest("com.attacker.app").as_bytes(),
            None,
        );
        assert!(inspect_file(&apk, AppKind::Player)
            .unwrap_err()
            .contains("包名不匹配"));
    }
    #[test]
    fn apk_inspection_reads_metadata_abi_size_and_digest() {
        let temp = Temp::new();
        let path = temp.apk(
            "player.apk",
            text_manifest(PLAYER_PACKAGE).as_bytes(),
            Some("arm64-v8a"),
        );
        let result = inspect_file(&path, AppKind::Player).unwrap();
        assert_eq!(result.package_name, PLAYER_PACKAGE);
        assert_eq!(result.version_code, 1082);
        assert_eq!(result.version_name, "2.0.0");
        assert_eq!(result.min_sdk, 23);
        assert_eq!(result.target_sdk, Some(35));
        assert_eq!(result.abis, ["arm64-v8a"]);
        let bytes = fs::read(path).unwrap();
        assert_eq!(result.size, bytes.len() as u64);
        assert_eq!(result.sha256, format!("{:x}", Sha256::digest(&bytes)));
        assert!(result
            .warnings
            .iter()
            .any(|w| w.contains("Package Manager")));
    }
    #[test]
    fn duplicate_zip_names_are_rejected_before_manifest_selection() {
        let temp = Temp::new();
        let path = temp.0.join("duplicate.apk");
        let mut writer = zip::ZipWriter::new(File::create(&path).unwrap());
        for name in ["AndroidManifest.xml", "BndroidManifest.xml"] {
            writer
                .start_file(name, zip::write::SimpleFileOptions::default())
                .unwrap();
            writer
                .write_all(text_manifest(PLAYER_PACKAGE).as_bytes())
                .unwrap();
        }
        writer.finish().unwrap();
        let mut bytes = fs::read(&path).unwrap();
        for offset in 0..bytes.len() - 19 {
            if &bytes[offset..offset + 19] == b"BndroidManifest.xml" {
                bytes[offset] = b'A';
            }
        }
        fs::write(&path, bytes).unwrap();
        assert!(inspect_file(&path, AppKind::Player)
            .unwrap_err()
            .contains("重复文件名"));
    }
    #[test]
    fn split_apk_and_repeated_sdk_are_rejected() {
        let temp = Temp::new();
        let xml =
            text_manifest(PLAYER_PACKAGE).replace("package=", "split=\"config.arm64\" package=");
        let path = temp.apk("split.apk", xml.as_bytes(), None);
        assert!(inspect_file(&path, AppKind::Player)
            .unwrap_err()
            .contains("拆分包"));
        let xml = text_manifest(PLAYER_PACKAGE).replace("</manifest>", "<uses-sdk/></manifest>");
        assert!(parse_manifest(xml.as_bytes()).is_err());
    }
    #[test]
    fn whitespace_and_high_version_code_text_manifest_are_supported() {
        let xml = format!(
            "  \n{}",
            text_manifest(PLAYER_PACKAGE)
                .replace("<?xml version=\"1.0\"?>", "")
                .replace(
                    "android:versionCode=",
                    "android:versionCodeMajor=\"2\" android:versionCode="
                )
        );
        let parsed = parse_manifest(xml.as_bytes()).unwrap();
        assert_eq!(parsed.version_code, (2u64 << 32) | 1082);
    }
    #[test]
    fn installed_versions_and_owner_formats_are_parsed_conservatively() {
        assert_eq!(
            parse_installed(PLAYER_PACKAGE, INSTALLED).version_code,
            Some(1082)
        );
        assert!(!parse_installed(PLAYER_PACKAGE, "Unable to find package: player").installed);
        assert_eq!(parse_owner(NO_OWNER).unwrap(), None);
        assert_eq!(parse_owner("mDeviceOwner=null").unwrap(), None);
        assert_eq!(
            parse_owner(&owner(LAUNCHER_ADMIN)).unwrap().as_deref(),
            Some(LAUNCHER_ADMIN)
        );
        let alternate = owner(LAUNCHER_ADMIN).replace("Device Owner:", "Device Owner (User 0):");
        assert_eq!(
            parse_owner(&alternate).unwrap().as_deref(),
            Some(LAUNCHER_ADMIN)
        );
        assert!(parse_owner("Current Device Policy Manager state:\nDevice Owner UNKNOWN").is_err());
        assert!(parse_owner("Permission Denial: cannot dump").is_err());
    }
    #[test]
    fn sdk_and_abi_checks_precede_installation() {
        let mut info = apk_info(AppKind::Player);
        info.min_sdk = 29;
        let mut adb = FakeAdb::platform("arm64-v8a");
        assert!(install_with(
            &mut adb,
            Path::new("fixture.apk"),
            &info,
            AppKind::Player,
            true
        )
        .unwrap_err()
        .contains("最低要求"));
        assert_eq!(adb.calls.len(), 3);
        info.min_sdk = 23;
        let mut adb = FakeAdb::platform("armeabi-v7a");
        assert!(install_with(
            &mut adb,
            Path::new("fixture.apk"),
            &info,
            AppKind::Player,
            true
        )
        .unwrap_err()
        .contains("不兼容"));
        assert_eq!(adb.calls.len(), 3);
    }
    #[test]
    fn installation_uses_only_data_preserving_replace_and_reads_back_version() {
        let mut adb = FakeAdb::new(&[
            "28",
            "9",
            "arm64-v8a",
            "Performing Streamed Install\nSuccess",
            INSTALLED,
        ]);
        let result = install_with(
            &mut adb,
            Path::new("路径 with spaces.apk"),
            &apk_info(AppKind::Player),
            AppKind::Player,
            true,
        )
        .unwrap();
        assert!(result.installed);
        assert!(!result.device_owner_attempted);
        assert_eq!(adb.calls[3], ["install", "-r", "路径 with spaces.apk"]);
        assert_eq!(
            adb.calls[4],
            ["shell", "dumpsys", "package", PLAYER_PACKAGE]
        );
        adb.assert_safe();
    }
    #[test]
    fn signature_failure_never_uninstalls_or_attempts_owner() {
        let mut adb = FakeAdb::new(&[
            "28",
            "9",
            "arm64-v8a",
            "Failure [INSTALL_FAILED_UPDATE_INCOMPATIBLE: signatures do not match]",
        ]);
        let error = install_with(
            &mut adb,
            Path::new("update.apk"),
            &apk_info(AppKind::Launcher),
            AppKind::Launcher,
            true,
        )
        .unwrap_err();
        assert!(error.contains("签名不一致"));
        assert_eq!(adb.calls.len(), 4);
        adb.assert_safe();
    }
    #[test]
    fn canceled_install_is_unknown_and_never_attempts_owner() {
        let mut adb = FakeAdb::platform("arm64-v8a");
        adb.replies.push_back(Err("任务已取消".into()));
        let error = install_with(
            &mut adb,
            Path::new("update.apk"),
            &apk_info(AppKind::Launcher),
            AppKind::Launcher,
            true,
        )
        .unwrap_err();
        assert!(error.contains("状态未确认"));
        assert_eq!(adb.calls.len(), 4);
        adb.assert_safe();
    }
    #[test]
    fn install_success_and_owner_failure_are_independent() {
        let mut adb = FakeAdb::new(&[
            "28",
            "9",
            "arm64-v8a",
            "Success",
            INSTALLED,
            INSTALLED,
            NO_OWNER,
        ]);
        adb.replies.push_back(Err("Not allowed to set the device owner because there are already some accounts on the device".into()));
        let result = install_with(
            &mut adb,
            Path::new("update.apk"),
            &apk_info(AppKind::Launcher),
            AppKind::Launcher,
            true,
        )
        .unwrap();
        assert!(result.installed);
        assert!(result.device_owner_attempted);
        assert!(!result.device_owner_success);
        assert!(result.device_owner_message.contains("已有账号"));
        adb.assert_safe();
    }
    #[test]
    fn existing_or_unknown_owner_prevents_mutation() {
        let other = owner("example.admin/.Receiver");
        let mut adb = FakeAdb::new(&[INSTALLED, &other]);
        assert!(!owner_attempt_with(&mut adb).unwrap().success);
        assert_eq!(adb.calls.len(), 2);
        let mut adb = FakeAdb::new(&[INSTALLED, "unrecognized owner output"]);
        assert!(owner_attempt_with(&mut adb).is_err());
        assert_eq!(adb.calls.len(), 2);
        let own = owner(LAUNCHER_ADMIN);
        let mut adb = FakeAdb::new(&[INSTALLED, &own]);
        assert!(owner_attempt_with(&mut adb).unwrap().success);
        assert_eq!(adb.calls.len(), 2);
    }
    #[test]
    fn owner_command_uses_fixed_component_and_requires_observed_readback() {
        let own = owner(LAUNCHER_ADMIN);
        let mut adb = FakeAdb::new(&[INSTALLED, NO_OWNER, "Success: Device owner set", &own]);
        assert!(owner_attempt_with(&mut adb).unwrap().success);
        assert_eq!(
            adb.calls[2],
            [
                "shell",
                "dpm",
                "set-device-owner",
                "--user",
                "0",
                LAUNCHER_ADMIN
            ]
        );
        assert_eq!(adb.calls[3], ["shell", "dumpsys", "device_policy"]);
        adb.assert_safe();
        let mut adb = FakeAdb::new(&[INSTALLED, NO_OWNER, "Success", NO_OWNER]);
        assert!(!owner_attempt_with(&mut adb).unwrap().success);
    }
    #[test]
    fn expected_digest_rejects_replaced_file_before_any_adb_command() {
        let temp = Temp::new();
        let path = temp.apk("player.apk", text_manifest(PLAYER_PACKAGE).as_bytes(), None);
        let first = inspect_file(&path, AppKind::Player).unwrap();
        let xml = text_manifest(PLAYER_PACKAGE).replace("1082", "1083");
        let path = temp.apk("player.apk", xml.as_bytes(), None);
        let mut adb = FakeAdb::default();
        let error = install_snapshot_with(
            &mut adb,
            path.to_str().unwrap(),
            AppKind::Player,
            false,
            &first.sha256,
        )
        .unwrap_err();
        assert!(error.contains("摘要不一致"));
        assert!(adb.calls.is_empty());
        assert!(install_snapshot_with(
            &mut adb,
            path.to_str().unwrap(),
            AppKind::Player,
            false,
            "invalid"
        )
        .is_err());
        assert!(adb.calls.is_empty());
    }
    #[test]
    fn snapshot_install_matches_digest_and_cleanup_releases_windows_lock() {
        let temp = Temp::new();
        let path = temp.apk("player.apk", text_manifest(PLAYER_PACKAGE).as_bytes(), None);
        let inspection = inspect_file(&path, AppKind::Player).unwrap();
        let mut adb = FakeAdb::new(&["28", "9", "arm64-v8a", "Success", INSTALLED]);
        assert!(
            install_snapshot_with(
                &mut adb,
                path.to_str().unwrap(),
                AppKind::Player,
                false,
                &inspection.sha256.to_uppercase()
            )
            .unwrap()
            .installed
        );
        let installed_path = Path::new(&adb.calls[3][2]);
        assert_ne!(installed_path, path);
        assert!(!installed_path.exists());
        assert!(!installed_path.parent().unwrap().exists());
        assert!(path.exists());
        adb.assert_safe();
    }

    fn put16(bytes: &mut Vec<u8>, value: u16) {
        bytes.extend(value.to_le_bytes());
    }
    fn put32(bytes: &mut Vec<u8>, value: u32) {
        bytes.extend(value.to_le_bytes());
    }
    fn chunk(kind: u16, header: u16, body: Vec<u8>) -> Vec<u8> {
        let mut bytes = vec![];
        put16(&mut bytes, kind);
        put16(&mut bytes, header);
        put32(&mut bytes, (8 + body.len()) as u32);
        bytes.extend(body);
        bytes
    }
    fn fixture_pool(strings: &[&str], utf8: bool) -> Vec<u8> {
        let mut data = vec![];
        let mut offsets = vec![];
        for text in strings {
            offsets.push(data.len() as u32);
            if utf8 {
                assert!(text.len() < 128);
                data.push(text.encode_utf16().count() as u8);
                data.push(text.len() as u8);
                data.extend(text.as_bytes());
                data.push(0);
            } else {
                put16(&mut data, text.encode_utf16().count() as u16);
                for unit in text.encode_utf16() {
                    put16(&mut data, unit);
                }
                put16(&mut data, 0);
            }
        }
        while data.len() % 4 != 0 {
            data.push(0);
        }
        let mut body = vec![];
        put32(&mut body, strings.len() as u32);
        put32(&mut body, 0);
        put32(&mut body, if utf8 { 0x100 } else { 0 });
        put32(&mut body, (28 + strings.len() * 4) as u32);
        put32(&mut body, 0);
        for offset in offsets {
            put32(&mut body, offset);
        }
        body.extend(data);
        chunk(1, 28, body)
    }
    fn element(tag: u32, ns: u32, attrs: &[(u32, u32, u8, u32)], end: bool) -> Vec<u8> {
        let mut body = vec![];
        put32(&mut body, 1);
        put32(&mut body, u32::MAX);
        put32(&mut body, ns);
        put32(&mut body, tag);
        if !end {
            put16(&mut body, 20);
            put16(&mut body, 20);
            put16(&mut body, attrs.len() as u16);
            for _ in 0..3 {
                put16(&mut body, 0);
            }
            for &(namespace, name, typ, value) in attrs {
                put32(&mut body, namespace);
                put32(&mut body, name);
                put32(&mut body, u32::MAX);
                put16(&mut body, 8);
                body.push(0);
                body.push(typ);
                put32(&mut body, value);
            }
        }
        chunk(if end { 0x103 } else { 0x102 }, 16, body)
    }
    fn binary_manifest(utf8: bool, root_ns: u32) -> Vec<u8> {
        let strings = [
            "manifest",
            "package",
            PLAYER_PACKAGE,
            ANDROID_NS,
            "versionCode",
            "versionName",
            "2.0测试",
            "uses-sdk",
            "minSdkVersion",
            "targetSdkVersion",
            "versionCodeMajor",
        ];
        let mut body = fixture_pool(&strings, utf8);
        body.extend(element(
            0,
            root_ns,
            &[
                (u32::MAX, 1, 3, 2),
                (3, 4, 0x10, 1082),
                (3, 5, 3, 6),
                (3, 10, 0x10, 2),
            ],
            false,
        ));
        body.extend(element(
            7,
            u32::MAX,
            &[(3, 8, 0x10, 23), (3, 9, 0x10, 35)],
            false,
        ));
        body.extend(element(7, u32::MAX, &[], true));
        body.extend(element(0, root_ns, &[], true));
        chunk(3, 8, body)
    }
    #[test]
    fn binary_manifest_utf8_and_utf16_support_typed_attributes_and_major_code() {
        for utf8 in [true, false] {
            let bytes = binary_manifest(utf8, u32::MAX);
            let result = parse_manifest(&bytes).unwrap();
            assert_eq!(result.package, PLAYER_PACKAGE);
            assert_eq!(result.version_name, "2.0测试");
            assert_eq!(result.version_code, (2u64 << 32) | 1082);
            assert_eq!(result.min_sdk, 23);
            assert_eq!(result.target_sdk, Some(35));
        }
    }
    #[test]
    fn binary_manifest_rejects_namespaced_root_bad_pool_index_and_truncation() {
        assert!(parse_manifest(&binary_manifest(true, 3)).is_err());
        let mut bytes = binary_manifest(true, u32::MAX);
        bytes[36..40].copy_from_slice(&u32::MAX.to_le_bytes());
        assert!(parse_manifest(&bytes).is_err());
        let bytes = binary_manifest(false, u32::MAX);
        for length in 0..bytes.len() {
            assert!(
                parse_manifest(&bytes[..length]).is_err(),
                "accepted truncated bytes {length}"
            );
        }
    }

    #[test]
    fn repeated_pool_references_are_charged_before_owned_copies() {
        // Exercise the actual parser with a tiny budget: the malicious fixture
        // stays below 2 KiB and never allocates the production 16 MiB limit.
        let repeated = "x".repeat(96);
        let strings = [
            "manifest",
            "package",
            PLAYER_PACKAGE,
            ANDROID_NS,
            "versionCode",
            "child",
            "value",
            &repeated,
        ];
        for mode in [
            "element name",
            "element namespace",
            "attribute namespace",
            "attribute name",
            "attribute text",
        ] {
            let mut body = fixture_pool(&strings, true);
            body.extend(element(
                0,
                u32::MAX,
                &[(u32::MAX, 1, 3, 2), (3, 4, 0x10, 1082)],
                false,
            ));
            for _ in 0..8 {
                let tag = if mode == "element name" { 7 } else { 5 };
                let ns = if mode == "element namespace" {
                    7
                } else {
                    u32::MAX
                };
                let attrs = match mode {
                    "attribute namespace" => vec![(7, 6, 0x10, 1)],
                    "attribute name" => vec![(u32::MAX, 7, 0x10, 1)],
                    "attribute text" => vec![(u32::MAX, 6, 3, 7)],
                    _ => vec![],
                };
                body.extend(element(tag, ns, &attrs, false));
                body.extend(element(tag, ns, &[], true));
            }
            body.extend(element(0, u32::MAX, &[], true));
            let bytes = chunk(3, 8, body);
            assert!(bytes.len() < 2048);
            assert!(parse_binary_manifest(&bytes).is_ok(), "{mode}");
            let error = parse_binary_manifest_with_budget(&bytes, XmlCloneBudget(512)).unwrap_err();
            assert!(error.contains("字符串复制总量"), "{mode}: {error}");
        }
        let mut budget = XmlCloneBudget(3);
        assert!(budget.copy("four").is_err());
        assert_eq!(budget.0, 3);
        assert_eq!(budget.copy("one").unwrap(), "one");
        assert_eq!(budget.0, 0);
    }

    #[test]
    fn binary_manifest_limits_depth_and_attributes_before_reserving_collections() {
        let strings = [
            "manifest",
            "package",
            PLAYER_PACKAGE,
            ANDROID_NS,
            "versionCode",
            "child",
        ];
        let mut body = fixture_pool(&strings, true);
        body.extend(element(
            0,
            u32::MAX,
            &[(u32::MAX, 1, 3, 2), (3, 4, 0x10, 1082)],
            false,
        ));
        for _ in 0..MAX_XML_DEPTH {
            body.extend(element(5, u32::MAX, &[], false));
        }
        let error = parse_binary_manifest(&chunk(3, 8, body)).unwrap_err();
        assert!(error.contains("嵌套过深"));

        let mut body = fixture_pool(&strings, true);
        // Repeated attribute names would fail too, but the count must be
        // rejected first, before creating the attribute Vec or copying names.
        let attrs = vec![(u32::MAX, 1, 3, 2); MAX_XML_ELEMENT_ATTRIBUTES + 1];
        body.extend(element(0, u32::MAX, &attrs, false));
        let error = parse_binary_manifest(&chunk(3, 8, body)).unwrap_err();
        assert!(error.contains("属性条目过多"));
    }
}
