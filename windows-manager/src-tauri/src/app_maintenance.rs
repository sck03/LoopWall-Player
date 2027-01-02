//! Fixed-package APK inspection, data-preserving installation and Device Owner setup.
//! Android Package Manager verifies APK signatures and update signing continuity.
use crate::model::DeviceConfig;
mod launcher_policy;
mod manifest;
#[cfg(test)]
mod tests;
pub use launcher_policy::{control_launcher, remove_test_owner, set_launcher_home, LauncherAction};
use manifest::parse_manifest;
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
    pub test_only: bool,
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
    pub test_only: bool,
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
    pub home_activity: Option<String>,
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
        home_activity: launcher_policy::read_home(runner).ok(),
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
        test_only: text.lines().any(|line| {
            let line = line.trim();
            (line.starts_with("pkgFlags=[") || line.starts_with("flags=["))
                && line
                    .split([' ', '[', ']', '\t'])
                    .any(|flag| flag == "TEST_ONLY")
        }),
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
    if manifest.test_only {
        warnings.push(
            "此 APK 声明了 testOnly，将使用 adb install -r -t。测试完成后请撤销临时管理权限。"
                .into(),
        );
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
        test_only: manifest.test_only,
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
        // The fixed header contains consecutive lengths for the name, extra
        // data and comment. Their widths are independent of the XML format.
        let variable: u64 = header[24..30]
            .as_chunks::<2>()
            .0
            .iter()
            .map(|pair| u64::from(u16::from_le_bytes(*pair)))
            .sum();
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
    if kind == AppKind::Launcher
        && !apk.test_only
        && installed_app(runner, kind)?.test_only
        && read_owner(runner)?
            .as_deref()
            .is_some_and(is_launcher_owner)
    {
        return Err(
            "请先撤销测试版 Launcher 的设备所有者权限，再安装普通版，以免丢失撤销途径。".into(),
        );
    }
    let path = path.to_str().ok_or("APK 临时路径不是有效 Unicode")?;
    let mut args = vec!["install", "-r"];
    if apk.test_only {
        args.push("-t");
    }
    args.push(path);
    let output = runner
        .run(&args, Duration::from_secs(600))
        .map_err(|error| explain_install_error(&error))?;
    if output.contains("Failure [") || !output.lines().any(|line| line.trim() == "Success") {
        return Err(explain_install_error(&output));
    }
    let mut log = vec![
        format!(
            "已用 adb install -r{} 安装 {}；未卸载应用或清除数据",
            if apk.test_only { " -t" } else { "" },
            kind.package()
        ),
        clipped(&output),
    ];
    let installed = match installed_app(runner, kind) {
        Ok(app) if app.installed && app.version_code == Some(apk.version_code)
            && app.test_only == apk.test_only => Some(app),
        Ok(_) => return Err("安装命令返回 Success，但设备版本或 testOnly 标记与 APK 不一致。请刷新应用状态。未继续设置 Device Owner。".into()),
        Err(error) => { log.push(format!("Android 已确认安装成功，随后版本读取失败：{error}")); None }
    };
    let owner_attempted = kind == AppKind::Launcher && attempt_owner && installed.is_some();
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
            } else if attempt_owner && installed.is_none() {
                "无法回读安装信息，已跳过设备所有者授权。"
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
