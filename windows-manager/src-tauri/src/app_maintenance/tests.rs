use super::manifest::ANDROID_NS;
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
        test_only: false,
        abis: vec!["arm64-v8a".into()],
        size: 100,
        sha256: "a".repeat(64),
        warnings: vec![],
    }
}
const INSTALLED: &str =
    "Packages:\n  versionCode=1082 minSdk=23 targetSdk=35\n  versionName=2.0.0\n";
const NO_OWNER: &str = "Current Device Policy Manager state:\n  Enabled Device Admins (User 0):\n";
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
#[ignore = "set LOOPWALL_ANDROID_ARTIFACT to an extracted signed Actions archive"]
fn inspect_signed_android_artifact_without_adb() {
    // Exercise the Manager's binary XML and ZIP readers on the actual delivery.
    // APK signatures are checked separately by the Android release tools.
    let root = std::path::PathBuf::from(std::env::var_os("LOOPWALL_ANDROID_ARTIFACT").unwrap());
    let pairing = fs::read_to_string(root.join("PAIRING.txt")).unwrap();
    let mut count = 0;
    for entry in fs::read_dir(&root).unwrap() {
        let path = entry.unwrap().path();
        if path.extension().is_none_or(|ext| ext != "apk") {
            continue;
        }
        let file = path.file_name().unwrap().to_str().unwrap();
        let launcher = file.starts_with("LoopWall-Launcher-");
        let kind = if launcher { "launcher" } else { "player" };
        let info = inspect_apk(path.to_str().unwrap(), kind).unwrap();
        assert!(!info.test_only);
        assert_eq!(info.min_sdk, 25);
        let abi = if launcher {
            assert!(info.abis.is_empty());
            "universal"
        } else {
            assert_eq!(info.abis.len(), 1);
            info.abis[0].as_str()
        };
        let version = info.version_name.strip_prefix('v').unwrap();
        let product = if launcher { "Launcher" } else { "Player" };
        assert_eq!(
            file,
            format!("LoopWall-{product}-{version}-{abi}-release.apk")
        );
        let expected = format!(
            "{file}  versionCode={}  SHA256={}",
            info.version_code, info.sha256
        );
        assert!(pairing.lines().any(|row| row == expected));
        println!("{expected}");
        count += 1;
    }
    assert!(count > 0);
    assert_eq!(
        count,
        pairing
            .lines()
            .filter(|row| row.contains(".apk  versionCode="))
            .count()
    );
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
    let xml = text_manifest(PLAYER_PACKAGE).replace("package=", "split=\"config.arm64\" package=");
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
        INSTALLED,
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
    assert_eq!(adb.calls.len(), 5);
    adb.assert_safe();
}
#[test]
fn canceled_install_is_unknown_and_never_attempts_owner() {
    let mut adb = FakeAdb::platform("arm64-v8a");
    adb.replies.push_back(Ok(INSTALLED.into()));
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
    assert_eq!(adb.calls.len(), 5);
    adb.assert_safe();
}
#[test]
fn install_success_and_owner_failure_are_independent() {
    let mut adb = FakeAdb::new(&[
        "28",
        "9",
        "arm64-v8a",
        INSTALLED,
        "Success",
        INSTALLED,
        INSTALLED,
        NO_OWNER,
    ]);
    adb.replies.push_back(Err(
        "Not allowed to set the device owner because there are already some accounts on the device"
            .into(),
    ));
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
fn ordinary_home_command_is_independent_of_owner_and_checks_effective_home() {
    let home = "com.sagiadinos.garlic.launcher/.MainActivity";
    let result = format!("priority=0\r\n{home}\r\n");
    let mut adb = FakeAdb::new(&[INSTALLED, NO_OWNER, "Success", &result]);
    assert!(launcher_policy::set_home_with(&mut adb).unwrap().success);
    assert_eq!(
        adb.calls[2],
        [
            "shell",
            "cmd",
            "package",
            "set-home-activity",
            "--user",
            "0",
            home
        ]
    );
    assert!(adb
        .calls
        .iter()
        .all(|call| !call.iter().any(|arg| arg == "dpm")));
    let mut adb = FakeAdb::new(&[INSTALLED, NO_OWNER, "Success", "android/.ResolverActivity"]);
    assert!(!launcher_policy::set_home_with(&mut adb).unwrap().success);
    let mut adb = FakeAdb::new(&[INSTALLED, &owner("other/.Admin")]);
    assert!(launcher_policy::set_home_with(&mut adb).is_err());
    assert_eq!(adb.calls.len(), 2);
}
#[test]
fn maintenance_only_sends_fixed_intents_without_changing_the_default() {
    use LauncherAction::*;
    let delivered =
        "Warning: Activity not started, intent has been delivered\r\nStatus: ok\r\nComplete";
    for (action, suffix) in [
        (Pause, "PAUSE"),
        (Resume, "RESUME"),
        (SystemHome, "SYSTEM_HOME"),
    ] {
        let mut replies = vec![INSTALLED, NO_OWNER];
        if action == Resume {
            replies.push(INSTALLED);
        }
        replies.push(delivered);
        let mut adb = FakeAdb::new(&replies);
        let reply = launcher_policy::control_with(&mut adb, action).unwrap();
        assert!(reply.success && reply.message.contains("请求"));
        let intent = format!("{LAUNCHER_PACKAGE}.{suffix}");
        assert_eq!(
            adb.calls.last().unwrap(),
            &[
                "shell",
                "am",
                "start",
                "-W",
                "--user",
                "0",
                "-n",
                "com.sagiadinos.garlic.launcher/.Maintenance",
                "-a",
                &intent,
            ]
        );
        assert!(adb.calls.iter().all(|call| !call
            .iter()
            .any(|arg| arg == "dpm" || arg == "set-home-activity")));
        adb.assert_safe();
    }
    assert!(serde_json::from_str::<LauncherAction>(r#""systemHome""#).is_ok());
    assert!(serde_json::from_str::<LauncherAction>(r#""other""#).is_err());
}

#[test]
fn maintenance_refuses_old_missing_managed_and_rejected_requests() {
    use LauncherAction::*;
    for old in ["", "versionCode=1003"] {
        let mut adb = FakeAdb::new(&[old]);
        assert!(launcher_policy::control_with(&mut adb, SystemHome)
            .unwrap_err()
            .contains("1004"));
    }
    for policy in [
        owner(LAUNCHER_ADMIN),
        owner("other/.Admin"),
        "unknown".into(),
    ] {
        let mut adb = FakeAdb::new(&[INSTALLED, &policy]);
        assert!(launcher_policy::control_with(&mut adb, Pause).is_err());
        assert_eq!(adb.calls.len(), 2);
    }
    let mut adb = FakeAdb::new(&[INSTALLED, NO_OWNER, ""]);
    assert!(launcher_policy::control_with(&mut adb, Resume)
        .unwrap_err()
        .contains("Player"));
    for fail in [
        "",
        "Error type 3",
        "Status: timeout",
        "Status: ok\nPermission Denial",
        "Error: stopped\nStatus: ok",
    ] {
        let mut adb = FakeAdb::new(&[INSTALLED, NO_OWNER, fail]);
        assert!(launcher_policy::control_with(&mut adb, SystemHome).is_err());
        adb.assert_safe();
    }
}

#[test]
fn home_settings_pauses_first_and_leaves_the_permanent_choice_to_android() {
    let mut adb = FakeAdb::new(&[
        INSTALLED,
        NO_OWNER,
        "Status: ok",
        "Error: no handler",
        "Status: ok",
    ]);
    let result = launcher_policy::control_with(&mut adb, LauncherAction::HomeSettings).unwrap();
    assert!(result.success && result.message.contains("选择"));
    assert_eq!(
        adb.calls[2].last().unwrap(),
        "com.sagiadinos.garlic.launcher.PAUSE"
    );
    assert_eq!(
        adb.calls[3].last().unwrap(),
        "android.settings.HOME_SETTINGS"
    );
    assert_eq!(adb.calls[4].last().unwrap(), "android.settings.SETTINGS");
    adb.assert_safe();
    let mut adb = FakeAdb::new(&[INSTALLED, NO_OWNER, "Error: denied"]);
    assert!(launcher_policy::control_with(&mut adb, LauncherAction::HomeSettings).is_err());
    assert_eq!(adb.calls.len(), 3);
}

#[test]
fn revoke_only_our_test_owner_then_check_admin_and_owner() {
    let test_app = format!("{INSTALLED} flags=[ TEST_ONLY ]");
    let policy = owner(LAUNCHER_ADMIN);
    let mut adb = FakeAdb::new(&[INSTALLED]);
    assert!(launcher_policy::remove_test_owner_with(&mut adb).is_err());
    let mut adb = FakeAdb::new(&[&test_app, &owner("another/.Admin")]);
    assert!(launcher_policy::remove_test_owner_with(&mut adb).is_err());
    adb.assert_safe();
    let mut adb = FakeAdb::new(&[&test_app, &policy, "Success", NO_OWNER]);
    assert!(
        launcher_policy::remove_test_owner_with(&mut adb)
            .unwrap()
            .success
    );
    assert_eq!(
        adb.calls[2],
        [
            "shell",
            "dpm",
            "remove-active-admin",
            "--user",
            "0",
            LAUNCHER_ADMIN
        ]
    );
    for text in [policy.clone(), format!("{NO_OWNER} {LAUNCHER_ADMIN}:")] {
        let mut adb = FakeAdb::new(&[&test_app, &policy, "Success", &text]);
        assert!(
            !launcher_policy::remove_test_owner_with(&mut adb)
                .unwrap()
                .success
        );
    }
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

#[test]
fn test_only_is_scoped_to_a_single_android_application_attribute() {
    for (tag, expected) in [
        ("<application android:testOnly=\"true\"/>", true),
        ("<application android:testOnly=\"false\"/>", false),
        ("<application testOnly=\"true\"/>", false),
        ("<other android:testOnly=\"true\"/>", false),
        (
            "<application><activity android:testOnly=\"true\"/></application>",
            false,
        ),
    ] {
        let xml =
            text_manifest(LAUNCHER_PACKAGE).replace("</manifest>", &format!("{tag}</manifest>"));
        assert_eq!(parse_manifest(xml.as_bytes()).unwrap().test_only, expected);
    }
    let invalid = text_manifest(LAUNCHER_PACKAGE).replace(
        "</manifest>",
        "<application/><application android:testOnly=\"true\"/></manifest>",
    );
    assert!(parse_manifest(invalid.as_bytes()).is_err());
}
#[test]
fn only_declared_test_packages_get_install_t_and_must_read_back_the_flag() {
    let test_app = format!("{INSTALLED}    pkgFlags=[ DEBUGGABLE TEST_ONLY ]");
    let mut info = apk_info(AppKind::Launcher);
    info.test_only = true;
    let mut adb = FakeAdb::new(&["28", "9", "arm64-v8a", "Success", &test_app]);
    install_with(
        &mut adb,
        Path::new("qa.apk"),
        &info,
        AppKind::Launcher,
        false,
    )
    .unwrap();
    assert_eq!(adb.calls[3], ["install", "-r", "-t", "qa.apk"]);
    let mut adb = FakeAdb::new(&["28", "9", "arm64-v8a", "Success", INSTALLED]);
    assert!(install_with(
        &mut adb,
        Path::new("qa.apk"),
        &info,
        AppKind::Launcher,
        true
    )
    .is_err());
    assert_eq!(adb.calls.len(), 5);
    info.test_only = false;
    let mut adb = FakeAdb::new(&["28", "9", "arm64-v8a", &test_app, &owner(LAUNCHER_ADMIN)]);
    assert!(install_with(
        &mut adb,
        Path::new("ordinary.apk"),
        &info,
        AppKind::Launcher,
        false
    )
    .unwrap_err()
    .contains("撤销"));
    assert!(adb.calls.iter().all(|args| args[0] != "install"));
}
