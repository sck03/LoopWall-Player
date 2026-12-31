//! Application-owned files stay beside the executable unless explicitly overridden.
use crate::model::DeviceConfig;
use serde::Serialize;
use std::{
    ffi::OsStr,
    fs::{self, OpenOptions},
    io::{self, Write},
    path::{Path, PathBuf},
};

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StoragePaths {
    pub data_dir: PathBuf,
    pub packages_dir: PathBuf,
    pub webview_dir: PathBuf,
    pub temp_dir: PathBuf,
    pub migrated_settings: bool,
}

impl StoragePaths {
    pub fn initialize(
        executable: &Path,
        override_dir: Option<&OsStr>,
        legacy_settings: Option<&Path>,
    ) -> Result<Self, String> {
        let data_dir = resolve_data_dir(executable, override_dir)?;
        let mut paths = Self {
            packages_dir: data_dir.join("packages"),
            webview_dir: data_dir.join("webview"),
            temp_dir: data_dir.join("temp"),
            data_dir,
            migrated_settings: false,
        };
        for directory in [
            &paths.data_dir,
            &paths.packages_dir,
            &paths.webview_dir,
            &paths.temp_dir,
            &paths.adb_dir(),
        ] {
            ensure_writable(directory)?;
        }
        if let Some(legacy) = legacy_settings {
            paths.migrated_settings = migrate_settings(legacy, &paths.settings_path())?;
        }
        Ok(paths)
    }

    pub fn settings_path(&self) -> PathBuf {
        self.data_dir.join("device.json")
    }

    pub fn adb_dir(&self) -> PathBuf {
        self.data_dir.join("adb")
    }

    fn process_environment(&self) -> [(&'static str, PathBuf); 3] {
        [
            ("ANDROID_ADB_LOG_PATH", self.adb_dir().join("adb.log")),
            ("TEMP", self.temp_dir.clone()),
            ("TMP", self.temp_dir.clone()),
        ]
    }

    /// A newly started ADB server inherits these paths. An existing shared
    /// server keeps its original environment; never stop it to relocate logs.
    /// Official Windows ADB uses CSIDL_PROFILE/.android for its primary key,
    /// so ANDROID_USER_HOME/ADB_VENDOR_KEYS cannot promise portable key storage.
    pub fn configure_process_environment(&self) {
        for (name, value) in self.process_environment() {
            std::env::set_var(name, value);
        }
    }

    /// WebView2's environment override takes precedence over Wry's API parameter.
    /// Set both to the same folder before any WebView is created. Inherited
    /// WEBVIEW2_USER_DATA_FOLDER is deliberately replaced; use our whole-root
    /// GARLIC_MANAGER_DATA_DIR override for isolated launches instead.
    pub fn configure_webview_environment(&self) {
        std::env::set_var("WEBVIEW2_USER_DATA_FOLDER", &self.webview_dir);
    }
}

pub fn resolve_data_dir(
    executable: &Path,
    override_dir: Option<&OsStr>,
) -> Result<PathBuf, String> {
    if let Some(value) = override_dir {
        let path = PathBuf::from(value);
        if !path.is_absolute() {
            return Err("GARLIC_MANAGER_DATA_DIR 必须是完整的绝对路径。请设置可写目录，或清除此环境变量后把程序移至可写目录。".into());
        }
        return Ok(path);
    }
    if !executable.is_absolute() {
        return Err("无法确定程序所在目录，请把程序移至可写目录后重新启动。".into());
    }
    executable
        .parent()
        .map(|parent| parent.join("data"))
        .ok_or_else(|| "无法确定程序所在目录，请把程序移至可写目录后重新启动。".into())
}

fn write_error(directory: &Path, error: io::Error) -> String {
    format!(
        "数据目录无法写入：{}\n\n请将整个 LoopWall Manager 程序文件夹移至可写目录（例如 D:\\LoopWall-Manager），或将 GARLIC_MANAGER_DATA_DIR 设置为可写的绝对路径。程序不会回退到系统盘。\n\n详细信息：{error}",
        directory.display()
    )
}

fn ensure_writable(directory: &Path) -> Result<(), String> {
    fs::create_dir_all(directory).map_err(|error| write_error(directory, error))?;
    let probe = directory.join(format!(".write-check-{}", uuid::Uuid::new_v4().simple()));
    let result = (|| -> io::Result<()> {
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&probe)?;
        file.write_all(b"LoopWall Manager portable data check")?;
        file.sync_all()?;
        drop(file);
        fs::remove_file(&probe)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&probe);
    }
    result.map_err(|error| write_error(directory, error))
}

/// Copy only a valid configuration, never browser data or package directories.
/// Existing destination settings and every legacy file remain untouched.
fn migrate_settings(legacy: &Path, destination: &Path) -> Result<bool, String> {
    if destination.exists() || legacy == destination {
        return Ok(false);
    }
    let Ok(metadata) = fs::metadata(legacy) else {
        return Ok(false);
    };
    if !metadata.is_file() || metadata.len() > 1024 * 1024 {
        return Ok(false);
    }
    let Ok(text) = fs::read_to_string(legacy) else {
        return Ok(false);
    };
    let text = text.trim_start_matches('\u{feff}');
    let Ok(value) = serde_json::from_str::<serde_json::Value>(text) else {
        return Ok(false);
    };
    let Some(object) = value.as_object() else {
        return Ok(false);
    };
    // DeviceConfig allows defaults, but an unrelated JSON object is not an old
    // manager settings file. Only migrate objects containing a known field.
    if ![
        "adbPath",
        "address",
        "root",
        "smilPath",
        "packageName",
        "activity",
    ]
    .iter()
    .any(|key| object.contains_key(*key))
    {
        return Ok(false);
    }
    let Ok(config) = serde_json::from_value::<DeviceConfig>(value) else {
        return Ok(false);
    };
    let encoded = serde_json::to_vec_pretty(&config).map_err(|error| error.to_string())?;
    let mut file = match OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(destination)
    {
        Ok(file) => file,
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => return Ok(false),
        Err(error) => return Err(write_error(destination, error)),
    };
    let result = file.write_all(&encoded).and_then(|_| file.sync_all());
    drop(file);
    if let Err(error) = result {
        let _ = fs::remove_file(destination);
        return Err(write_error(destination, error));
    }
    Ok(true)
}

/// The publishing SMIL is created in managed data/temp and removed on every
/// normal return path, including errors and cancellation. A process crash can
/// leave a small file here; no system temporary directory is used.
pub struct TemporarySmil(PathBuf);

impl TemporarySmil {
    pub fn create(directory: &Path, xml: &str) -> Result<Self, String> {
        fs::create_dir_all(directory).map_err(|error| write_error(directory, error))?;
        let path = directory.join(format!(
            "garlic-publish-{}.smil",
            uuid::Uuid::new_v4().simple()
        ));
        let mut output = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
            .map_err(|error| write_error(directory, error))?;
        let file = Self(path);
        let result = output
            .write_all(xml.as_bytes())
            .and_then(|_| output.sync_all());
        drop(output);
        result.map_err(|error| write_error(directory, error))?;
        Ok(file)
    }

    pub fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for TemporarySmil {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

/// Shown before Tauri/WebView initialization, including in the Windows GUI build
/// where stderr is not visible. No extra runtime or framework is required.
pub fn show_startup_error(message: &str) {
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        #[link(name = "user32")]
        extern "system" {
            fn MessageBoxW(
                window: *mut std::ffi::c_void,
                text: *const u16,
                caption: *const u16,
                kind: u32,
            ) -> i32;
        }
        let text: Vec<u16> = OsStr::new(message).encode_wide().chain(Some(0)).collect();
        let caption: Vec<u16> = OsStr::new("LoopWall Manager 无法启动")
            .encode_wide()
            .chain(Some(0))
            .collect();
        unsafe {
            MessageBoxW(std::ptr::null_mut(), text.as_ptr(), caption.as_ptr(), 0x10);
        }
    }
    #[cfg(not(windows))]
    eprintln!("LoopWall Manager 无法启动：{message}");
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TestDirectory(PathBuf);
    impl TestDirectory {
        fn new() -> Self {
            let directory =
                std::env::temp_dir().join(format!("garlic-storage-test-{}", uuid::Uuid::new_v4()));
            fs::create_dir(&directory).unwrap();
            Self(directory)
        }
        fn initialize(&self, legacy: Option<&Path>) -> StoragePaths {
            StoragePaths::initialize(&self.0.join("app/loopwall-manager.exe"), None, legacy)
                .unwrap()
        }
    }
    impl Drop for TestDirectory {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn default_is_beside_executable_with_all_managed_directories() {
        let test = TestDirectory::new();
        let paths = test.initialize(None);
        assert_eq!(paths.data_dir, test.0.join("app/data"));
        for path in [&paths.packages_dir, &paths.webview_dir, &paths.temp_dir] {
            assert!(path.is_dir());
            assert!(path.starts_with(&paths.data_dir));
            assert_eq!(fs::read_dir(path).unwrap().count(), 0);
        }
        assert_eq!(paths.settings_path(), paths.data_dir.join("device.json"));
        assert!(!paths.migrated_settings);
    }

    #[test]
    fn absolute_override_is_used_for_every_directory() {
        let test = TestDirectory::new();
        let root = test.0.join("独立数据");
        let paths = StoragePaths::initialize(&test.0.join("app.exe"), Some(root.as_os_str()), None)
            .unwrap();
        assert_eq!(paths.data_dir, root);
        assert_eq!(paths.webview_dir, root.join("webview"));
        assert!(!test.0.join("data").exists());
    }

    #[test]
    fn relative_and_empty_overrides_are_rejected() {
        let test = TestDirectory::new();
        for value in ["", "data", "../profile"] {
            let error =
                StoragePaths::initialize(&test.0.join("app.exe"), Some(OsStr::new(value)), None)
                    .unwrap_err();
            assert!(error.contains("绝对路径"));
        }
        assert!(resolve_data_dir(Path::new("app.exe"), None).is_err());
    }

    #[test]
    fn unusable_root_fails_with_visible_actionable_message_and_no_fallback() {
        let test = TestDirectory::new();
        let blocked = test.0.join("blocked");
        fs::write(&blocked, "a file cannot be a data directory").unwrap();
        let error =
            StoragePaths::initialize(&test.0.join("app.exe"), Some(blocked.as_os_str()), None)
                .unwrap_err();
        assert!(error.contains("请将整个 LoopWall Manager"));
        assert!(error.contains("不会回退到系统盘"));
        assert!(!test.0.join("data").exists());
        assert_eq!(
            fs::read_to_string(blocked).unwrap(),
            "a file cannot be a data directory"
        );
    }

    #[test]
    fn unusable_webview_child_stops_before_browser_startup() {
        let test = TestDirectory::new();
        let root = test.0.join("profile");
        fs::create_dir(&root).unwrap();
        fs::write(root.join("webview"), "occupied").unwrap();
        let error = StoragePaths::initialize(&test.0.join("app.exe"), Some(root.as_os_str()), None)
            .unwrap_err();
        assert!(error.contains("webview"));
        assert_eq!(
            fs::read_to_string(root.join("webview")).unwrap(),
            "occupied"
        );
    }

    #[test]
    fn migration_copies_settings_but_leaves_legacy_packages_and_profile() {
        let test = TestDirectory::new();
        let old = test.0.join("legacy");
        fs::create_dir_all(old.join("packages/site")).unwrap();
        fs::write(
            old.join("packages/site/index.html"),
            "keep old absolute references",
        )
        .unwrap();
        fs::create_dir(old.join("EBWebView")).unwrap();
        fs::write(
            old.join("EBWebView/consent"),
            "must not migrate browser consent",
        )
        .unwrap();
        let settings = old.join("device.json");
        let original = "\u{feff}{\"address\":\"192.0.2.2:5555\",\"root\":\"/sdcard/素材\"}";
        fs::write(&settings, original).unwrap();
        let paths = test.initialize(Some(&settings));
        assert!(paths.migrated_settings);
        let config: DeviceConfig =
            serde_json::from_slice(&fs::read(paths.settings_path()).unwrap()).unwrap();
        assert_eq!(config.address, "192.0.2.2:5555");
        assert_eq!(config.root, "/sdcard/素材");
        assert_eq!(fs::read_to_string(settings).unwrap(), original);
        assert!(old.join("packages/site/index.html").exists());
        assert!(old.join("EBWebView/consent").exists());
        assert_eq!(fs::read_dir(paths.packages_dir).unwrap().count(), 0);
        assert_eq!(fs::read_dir(paths.webview_dir).unwrap().count(), 0);
    }

    #[test]
    fn migration_never_overwrites_existing_settings() {
        let test = TestDirectory::new();
        let paths = test.initialize(None);
        fs::write(paths.settings_path(), "{\"address\":\"existing\"}").unwrap();
        let old = test.0.join("old.json");
        fs::write(&old, "{\"address\":\"legacy\"}").unwrap();
        let again = test.initialize(Some(&old));
        assert!(!again.migrated_settings);
        assert_eq!(
            fs::read_to_string(again.settings_path()).unwrap(),
            "{\"address\":\"existing\"}"
        );
    }

    #[test]
    fn invalid_or_unrelated_legacy_settings_are_not_copied() {
        let test = TestDirectory::new();
        let old = test.0.join("old.json");
        for value in [
            "not json",
            "[]",
            "{}",
            "{\"unrelated\":true}",
            "{\"address\":42}",
        ] {
            fs::write(&old, value).unwrap();
            let paths = test.initialize(Some(&old));
            assert!(!paths.migrated_settings, "{value}");
            assert!(!paths.settings_path().exists());
        }
    }

    #[test]
    fn storage_info_exposes_only_the_expected_camel_case_fields() {
        let test = TestDirectory::new();
        let value = serde_json::to_value(test.initialize(None)).unwrap();
        let object = value.as_object().unwrap();
        assert_eq!(object.len(), 5);
        for name in [
            "dataDir",
            "packagesDir",
            "webviewDir",
            "tempDir",
            "migratedSettings",
        ] {
            assert!(object.contains_key(name));
        }
    }

    #[test]
    fn inherited_webview_profile_is_overridden_by_managed_root() {
        // This is the only test modifying this process environment variable.
        let previous = std::env::var_os("WEBVIEW2_USER_DATA_FOLDER");
        let test = TestDirectory::new();
        let paths = test.initialize(None);
        std::env::set_var(
            "WEBVIEW2_USER_DATA_FOLDER",
            test.0.join("unrelated-profile"),
        );
        paths.configure_webview_environment();
        let actual = std::env::var_os("WEBVIEW2_USER_DATA_FOLDER");
        match previous {
            Some(value) => std::env::set_var("WEBVIEW2_USER_DATA_FOLDER", value),
            None => std::env::remove_var("WEBVIEW2_USER_DATA_FOLDER"),
        }
        assert_eq!(actual.as_deref(), Some(paths.webview_dir.as_os_str()));
    }

    #[test]
    fn publishing_temp_smil_is_local_and_removed_on_success_and_error() {
        let test = TestDirectory::new();
        let paths = test.initialize(None);
        let temporary_path;
        {
            let file = TemporarySmil::create(&paths.temp_dir, "<smil/>").unwrap();
            temporary_path = file.path().to_path_buf();
            assert_eq!(temporary_path.parent(), Some(paths.temp_dir.as_path()));
            assert_eq!(fs::read_to_string(&temporary_path).unwrap(), "<smil/>");
        }
        assert!(!temporary_path.exists());
        let result = (|| -> Result<(), String> {
            let _file = TemporarySmil::create(&paths.temp_dir, "<smil/>")?;
            Err("simulated upload failure".into())
        })();
        assert!(result.is_err());
        assert_eq!(fs::read_dir(paths.temp_dir).unwrap().count(), 0);
    }

    #[test]
    fn publishing_temp_smil_never_falls_back_when_directory_is_unusable() {
        let test = TestDirectory::new();
        let blocked = test.0.join("blocked");
        fs::write(&blocked, "keep").unwrap();
        assert!(TemporarySmil::create(&blocked, "<smil/>").is_err());
        assert_eq!(fs::read_to_string(blocked).unwrap(), "keep");
    }

    #[test]
    fn adb_log_and_child_process_temporary_paths_are_inside_managed_data() {
        let test = TestDirectory::new();
        let paths = test.initialize(None);
        assert!(paths.adb_dir().is_dir());
        let environment = paths.process_environment();
        assert_eq!(
            environment[0],
            ("ANDROID_ADB_LOG_PATH", paths.data_dir.join("adb/adb.log"))
        );
        assert_eq!(environment[1], ("TEMP", paths.temp_dir.clone()));
        assert_eq!(environment[2], ("TMP", paths.temp_dir.clone()));
        assert!(environment
            .iter()
            .all(|(_, path)| path.starts_with(&paths.data_dir)));
    }
}
