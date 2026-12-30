//! Fixed-component, user-0 operations. Always ask Android for the effective result.
use super::{
    clipped, installed_app, is_launcher_owner, parse_owner, query, read_owner, AdbRunner, AppKind,
    DeviceConfig, DeviceOwnerAttempt, Duration, Runner, LAUNCHER_ADMIN, LAUNCHER_PACKAGE,
};

const HOME: &str = "com.sagiadinos.garlic.launcher/.MainActivity";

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
