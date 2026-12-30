//! Fixed user-0 operations. Check effective policy after changing the default HOME.
use super::{
    clipped, installed_app, is_launcher_owner, parse_owner, query, read_owner, AdbRunner, AppKind,
    DeviceConfig, DeviceOwnerAttempt, Duration, Runner, LAUNCHER_ADMIN, LAUNCHER_PACKAGE,
};

const HOME: &str = "com.sagiadinos.garlic.launcher/.MainActivity";
const MAINTENANCE: &str = "com.sagiadinos.garlic.launcher/.Maintenance";

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum LauncherAction {
    Pause,
    Resume,
    SystemHome,
    HomeSettings,
}

pub fn control_launcher(
    config: &DeviceConfig,
    action: LauncherAction,
) -> Result<DeviceOwnerAttempt, String> {
    control_with(&mut AdbRunner(config), action)
}

// am start can return exit code 0 even when it reports an error. A delivered
// singleTask intent may also print "Warning: Activity not started" with Status: ok.
fn start_and_wait(runner: &mut impl Runner, intent: &[&str]) -> Result<String, String> {
    let mut args = vec!["shell", "am", "start", "-W", "--user", "0"];
    args.extend_from_slice(intent);
    let output = query(runner, &args)?;
    let lower = output.to_ascii_lowercase();
    if !lower.lines().any(|line| line.trim() == "status: ok")
        || [
            "error:",
            "error type",
            "exception",
            "permission denial",
            "status: timeout",
        ]
        .iter()
        .any(|word| lower.contains(word))
    {
        return Err(format!(
            "Android 未确认启动请求，请检查前台画面、启动器版本及 ADB 权限。{}",
            clipped(&output)
        ));
    }
    Ok(clipped(&output))
}

pub(super) fn control_with(
    runner: &mut impl Runner,
    action: LauncherAction,
) -> Result<DeviceOwnerAttempt, String> {
    use LauncherAction::*;
    let launcher = installed_app(runner, AppKind::Launcher)?;
    if launcher.version_code.unwrap_or(0) < 1004 {
        return Err("此操作需要 LoopWall Launcher 1004 或更新版本，请先保留数据升级。".into());
    }
    if read_owner(runner)?.is_some() {
        return Err("设备已有所有者，普通桌面维护不可用。请按管理策略操作。".into());
    }
    if action == Resume && !installed_app(runner, AppKind::Player)?.installed {
        return Err("请先安装 LoopWall Player，再恢复播放。".into());
    }
    let intent = match action {
        Pause | HomeSettings => "com.sagiadinos.garlic.launcher.PAUSE",
        Resume => "com.sagiadinos.garlic.launcher.RESUME",
        SystemHome => "com.sagiadinos.garlic.launcher.SYSTEM_HOME",
    };
    let mut log = vec![start_and_wait(runner, &["-n", MAINTENANCE, "-a", intent])?];
    let message = match action {
        Pause => "已发送暂停自动播放请求。请在设备上确认维护页面，重启时仍按默认桌面启动。",
        Resume => "已发送恢复播放请求，请在设备上确认节目是否正常播放。",
        SystemHome => "已请求临时进入系统桌面，默认桌面不变。若设备列出多个桌面，请在屏幕上选择。可用“恢复播放”返回。",
        HomeSettings => {
            // Let the system present installed HOME apps. Never guess a vendor
            // component or grant policy permissions to change the user's choice.
            let settings = start_and_wait(runner, &["-a", "android.settings.HOME_SETTINGS"])
                .or_else(|_| start_and_wait(runner, &["-a", "android.settings.SETTINGS"]))
                .map_err(|err| format!("已发送暂停请求，无法打开系统设置。请在设备上选择默认桌面或恢复播放。{err}"))?;
            log.push(settings);
            "已请求打开系统设置。请在设备的默认应用中选择原厂桌面，再点击“检测设备”确认。选择前默认桌面不变。"
        }
    };
    Ok(DeviceOwnerAttempt {
        success: true,
        message: message.into(),
        log,
    })
}

pub(super) fn read_home(runner: &mut impl Runner) -> Result<String, String> {
    let output = query(
        runner,
        &[
            "shell",
            "cmd",
            "package",
            "resolve-activity",
            "--brief",
            "--user",
            "0",
            "-a",
            "android.intent.action.MAIN",
            "-c",
            "android.intent.category.HOME",
        ],
    )?;
    let component = output
        .lines()
        .map(str::trim)
        .find(|line| {
            line.split_once('/').is_some_and(|(package, activity)| {
                !package.is_empty()
                    && !activity.is_empty()
                    && !activity.contains('/')
                    && !line.chars().any(char::is_whitespace)
            })
        })
        .ok_or("固件未返回默认桌面组件")?;
    Ok(component.into())
}

fn is_home(component: &str) -> bool {
    component == HOME
        || component == "com.sagiadinos.garlic.launcher/com.sagiadinos.garlic.launcher.MainActivity"
}

pub fn set_launcher_home(config: &DeviceConfig) -> Result<DeviceOwnerAttempt, String> {
    set_home_with(&mut AdbRunner(config))
}

pub(super) fn set_home_with(runner: &mut impl Runner) -> Result<DeviceOwnerAttempt, String> {
    if !installed_app(runner, AppKind::Launcher)?.installed {
        return Err("请先安装 LoopWall Launcher".into());
    }
    if read_owner(runner)?.is_some() {
        return Err("设备已有所有者，请先核对管理策略。普通桌面操作不会修改管理关系。".into());
    }
    let output = runner.run(
        &[
            "shell",
            "cmd",
            "package",
            "set-home-activity",
            "--user",
            "0",
            HOME,
        ],
        Duration::from_secs(30),
    )?;
    let actual = read_home(runner)?;
    let success = is_home(&actual);
    Ok(DeviceOwnerAttempt {
        success,
        message: if success {
            "已回读确认 LoopWall 为普通默认桌面。未申请设备所有者权限。".into()
        } else {
            "系统没有切换默认桌面。请在启动器中打开“选择默认桌面”，按系统提示确认。".into()
        },
        log: vec![clipped(&output), format!("当前桌面为 {actual}")],
    })
}

pub fn remove_test_owner(config: &DeviceConfig) -> Result<DeviceOwnerAttempt, String> {
    remove_test_owner_with(&mut AdbRunner(config))
}

pub(super) fn remove_test_owner_with(
    runner: &mut impl Runner,
) -> Result<DeviceOwnerAttempt, String> {
    let launcher = installed_app(runner, AppKind::Launcher)?;
    if !launcher.installed
        || !launcher.test_only
        || !read_owner(runner)?
            .as_deref()
            .is_some_and(is_launcher_owner)
    {
        return Err("只能撤销已确认属于 LoopWall 测试版 Launcher 的设备所有者权限。".into());
    }
    let output = runner.run(
        &[
            "shell",
            "dpm",
            "remove-active-admin",
            "--user",
            "0",
            LAUNCHER_ADMIN,
        ],
        Duration::from_secs(90),
    )?;
    let after = query(runner, &["shell", "dumpsys", "device_policy"])?;
    let success = parse_owner(&after)?.is_none()
        && !after
            .lines()
            .any(|line| line.contains(LAUNCHER_PACKAGE) && line.contains("AdminReceiver"));
    Ok(DeviceOwnerAttempt {
        success,
        message: if success {
            "已确认撤销 LoopWall 测试管理权限。请核对普通默认桌面。".into()
        } else {
            "仍检测到管理关系，请重新检测设备并保留测试包。".into()
        },
        log: vec![clipped(&output)],
    })
}
