mod app_catalog;
mod app_maintenance;
mod device;
mod local;
mod model;
mod preview;
mod programs;
mod project_io;
mod smil;
mod storage;

use model::{DeviceConfig, Project};
use tauri::Manager;

async fn background<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn compile_smil(project: Project) -> Result<smil::CompileResult, String> {
    background(move || smil::compile_project(&project)).await
}
#[tauri::command]
async fn import_smil(xml: String) -> Result<Project, String> {
    background(move || smil::import_smil(&xml)).await
}
#[tauri::command]
async fn validate_smil(xml: String) -> Result<bool, String> {
    background(move || smil::validate_xml(&xml).map(|_| true)).await
}
#[tauri::command]
async fn read_text(path: String) -> Result<String, String> {
    background(move || local::read_text(&path)).await
}
#[tauri::command]
async fn write_text(path: String, content: String) -> Result<(), String> {
    background(move || local::write_text(&path, &content)).await
}
#[tauri::command]
async fn save_project(path: String, project: Project) -> Result<(), String> {
    background(move || project_io::save(&path, project)).await
}
#[tauri::command]
async fn load_project(path: String) -> Result<Project, String> {
    background(move || project_io::load(&path)).await
}
#[tauri::command]
async fn missing_sources(assets: Vec<model::Asset>) -> Result<Vec<String>, String> {
    background(move || Ok(local::missing_sources(&assets))).await
}
#[tauri::command]
async fn inspect_asset(path: String, entry: Option<String>) -> Result<local::AssetInfo, String> {
    tauri::async_runtime::spawn_blocking(move || local::inspect_asset(&path, entry.as_deref()))
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
async fn extract_zip(
    state: tauri::State<'_, storage::StoragePaths>,
    path: String,
) -> Result<local::AssetInfo, String> {
    let base = state.packages_dir.clone();
    tauri::async_runtime::spawn_blocking(move || local::extract_zip(&path, &base))
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
fn preview_url(
    state: tauri::State<'_, preview::PreviewServer>,
    path: String,
    entry: Option<String>,
) -> Result<String, String> {
    state.register(&path, entry.as_deref())
}
#[tauri::command]
fn open_external(url: String) -> Result<(), String> {
    if !(url.starts_with("https://") || url.starts_with("http://"))
        || url.chars().any(|c| c.is_control())
    {
        return Err("仅允许 HTTP/HTTPS 地址".into());
    }
    std::process::Command::new("explorer.exe")
        .arg(&url)
        .spawn()
        .map_err(|e| format!("无法打开浏览器：{e}"))?;
    Ok(())
}
#[tauri::command]
fn get_settings(state: tauri::State<'_, storage::StoragePaths>) -> Result<DeviceConfig, String> {
    let path = state.settings_path();
    if !path.exists() {
        return Ok(DeviceConfig::default());
    }
    serde_json::from_str(&local::read_text(&path.to_string_lossy())?).map_err(|e| e.to_string())
}
#[tauri::command]
fn save_settings(
    state: tauri::State<'_, storage::StoragePaths>,
    config: DeviceConfig,
) -> Result<(), String> {
    local::write_text(
        &state.settings_path().to_string_lossy(),
        &serde_json::to_string_pretty(&config).map_err(|e| e.to_string())?,
    )
}
#[tauri::command]
fn get_storage_info(state: tauri::State<'_, storage::StoragePaths>) -> storage::StoragePaths {
    state.inner().clone()
}

macro_rules! blocking_command {
    ($name:ident($($arg:ident:$ty:ty),*) -> $ret:ty) => {
        #[tauri::command]
        async fn $name($($arg:$ty),*) -> Result<$ret,String> {
            tauri::async_runtime::spawn_blocking(move||device::with_task(||device::$name($(&$arg),*))).await.map_err(|e|e.to_string())?
        }
    }
}
blocking_command!(connect_device(config: DeviceConfig) -> device::DeviceInfo);
blocking_command!(list_directory(config: DeviceConfig, path: String) -> Vec<device::RemoteEntry>);
blocking_command!(list_backups(config: DeviceConfig) -> Vec<device::Backup>);
blocking_command!(remove_backups(config: DeviceConfig, paths: Vec<String>, keep: usize) -> usize);
blocking_command!(directory_usage(config: DeviceConfig, path: String) -> String);
blocking_command!(create_directory(config: DeviceConfig, path: String) -> ());
blocking_command!(move_remote(config: DeviceConfig, from: String, to: String) -> ());
blocking_command!(delete_remote(config: DeviceConfig, path: String) -> ());
blocking_command!(upload_path(config: DeviceConfig, local: String, remote: String) -> ());
blocking_command!(download_path(config: DeviceConfig, remote: String, local: String) -> ());
blocking_command!(apply_player(config: DeviceConfig, smil_path: String) -> String);

#[tauri::command]
async fn list_android_releases(
    include_prerelease: bool,
) -> Result<Vec<app_catalog::CatalogRelease>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        device::with_task(|| app_catalog::list_android_releases(include_prerelease))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn download_android_asset(
    state: tauri::State<'_, storage::StoragePaths>,
    release_id: u64,
    asset_id: u64,
) -> Result<app_catalog::DownloadedApk, String> {
    let data_dir = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        device::with_task(|| app_catalog::download_android_asset(&data_dir, release_id, asset_id))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn inspect_apk(
    path: String,
    app_kind: String,
) -> Result<app_maintenance::ApkInspection, String> {
    tauri::async_runtime::spawn_blocking(move || app_maintenance::inspect_apk(&path, &app_kind))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn get_app_status(config: DeviceConfig) -> Result<app_maintenance::DeviceAppStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        device::with_task(|| app_maintenance::get_app_status(&config))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn install_apk(
    config: DeviceConfig,
    path: String,
    app_kind: String,
    attempt_device_owner: bool,
    expected_sha256: String,
) -> Result<app_maintenance::InstallResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        device::with_task(|| {
            app_maintenance::install_apk(
                &config,
                &path,
                &app_kind,
                attempt_device_owner,
                &expected_sha256,
            )
        })
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn attempt_device_owner(
    config: DeviceConfig,
) -> Result<app_maintenance::DeviceOwnerAttempt, String> {
    tauri::async_runtime::spawn_blocking(move || {
        device::with_task(|| app_maintenance::attempt_device_owner(&config))
    })
    .await
    .map_err(|error| error.to_string())?
}
#[tauri::command]
async fn set_launcher_home(
    config: DeviceConfig,
) -> Result<app_maintenance::DeviceOwnerAttempt, String> {
    tauri::async_runtime::spawn_blocking(move || {
        device::with_task(|| app_maintenance::set_launcher_home(&config))
    })
    .await
    .map_err(|error| error.to_string())?
}
#[tauri::command]
async fn control_launcher(
    config: DeviceConfig,
    action: app_maintenance::LauncherAction,
) -> Result<app_maintenance::DeviceOwnerAttempt, String> {
    tauri::async_runtime::spawn_blocking(move || {
        device::with_task(|| app_maintenance::control_launcher(&config, action))
    })
    .await
    .map_err(|error| error.to_string())?
}
#[tauri::command]
async fn remove_test_owner(
    config: DeviceConfig,
) -> Result<app_maintenance::DeviceOwnerAttempt, String> {
    tauri::async_runtime::spawn_blocking(move || {
        device::with_task(|| app_maintenance::remove_test_owner(&config))
    })
    .await
    .map_err(|error| error.to_string())?
}
#[tauri::command]
async fn manage_programs(
    app: tauri::AppHandle,
    address: String,
    action: programs::Action,
) -> Result<serde_json::Value, String> {
    use tauri::Emitter;
    let root = app
        .state::<storage::StoragePaths>()
        .data_dir
        .join("players");
    tauri::async_runtime::spawn_blocking(move || {
        // The read-only preview has its own bound and never consumes a device task's cancel flag.
        if matches!(action, programs::Action::Preview { .. }) {
            return programs::manage(&root, &address, action, |_| {});
        }
        device::with_task(|| {
            programs::manage(&root, &address, action, |message| {
                let _ = app.emit("task-progress", serde_json::json!({"message":message}));
            })
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn cancel_task() -> Result<(), String> {
    device::cancel_current()
}
#[tauri::command]
async fn deploy_project(
    app: tauri::AppHandle,
    config: DeviceConfig,
    project: Project,
    xml: String,
    apply: bool,
    include_unused: Option<bool>,
) -> Result<device::DeployResult, String> {
    use tauri::Emitter;
    let _ = app.emit(
        "task-progress",
        serde_json::json!({"message":"开始检查资源与设备目录…"}),
    );
    let temp_dir = app.state::<storage::StoragePaths>().temp_dir.clone();
    let reporter = app.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        device::with_task(|| {
            device::deploy_project(
                &config,
                &project,
                &xml,
                apply,
                &temp_dir,
                include_unused.unwrap_or(false),
                |message| {
                    let _ = reporter.emit("task-progress", serde_json::json!({"message":message}));
                },
            )
        })
    })
    .await
    .map_err(|e| e.to_string())?;
    let message = match &result {
        Err(_) => "投放失败，请查看错误并重试",
        Ok(receipt) if receipt.application_error.is_some() => "上传完成，请检查播放器并重试应用",
        Ok(_) => "投放任务完成",
    };
    let _ = app.emit("task-progress", serde_json::json!({"message":message}));
    result
}

pub fn run() {
    let startup = (|| -> Result<_, String> {
        let executable =
            std::env::current_exe().map_err(|error| format!("无法确定程序所在目录：{error}"))?;
        let override_dir = std::env::var_os("GARLIC_MANAGER_DATA_DIR");
        let legacy = std::env::var_os("LOCALAPPDATA")
            .map(std::path::PathBuf::from)
            .map(|directory| directory.join("local.garlic.manager/device.json"));
        let paths = storage::StoragePaths::initialize(
            &executable,
            override_dir.as_deref(),
            legacy.as_deref(),
        )?;
        paths.configure_webview_environment();
        paths.configure_process_environment();
        if let Some(directory) = executable.parent() {
            let fixed = directory.join("webview2");
            if fixed.join("msedgewebview2.exe").is_file() {
                std::env::set_var("WEBVIEW2_BROWSER_EXECUTABLE_FOLDER", fixed);
            } else {
                // The slim package uses the system Evergreen Runtime. Do not
                // inherit a stale Fixed Runtime override from another launch.
                std::env::remove_var("WEBVIEW2_BROWSER_EXECUTABLE_FOLDER");
                #[cfg(windows)]
                tauri::webview_version().map_err(|error| format!(
                    "未检测到可用的 Microsoft Edge WebView2 运行时。\n\n此精简包需要系统已安装 WebView2。请从微软官方网站安装 Evergreen Runtime，或改用包含 webview2 文件夹的完整便携包。\n\n官方下载：https://developer.microsoft.com/microsoft-edge/webview2/\n\n详细信息：{error}"
                ))?;
            }
        }
        Ok(paths)
    })();
    let paths = match startup {
        Ok(paths) => paths,
        Err(error) => {
            storage::show_startup_error(&error);
            return;
        }
    };
    // Window config's dataDirectory is resolved relative to LocalAppData by
    // Tauri. Build windows ourselves to supply the supported absolute-path API.
    let mut context = tauri::generate_context!();
    let windows = std::mem::take(&mut context.config_mut().app.windows);
    let webview_dir = paths.webview_dir.clone();
    let result = tauri::Builder::default()
        .manage(paths)
        .plugin(tauri_plugin_dialog::init())
        .setup(move |app| {
            app.manage(preview::PreviewServer::start().map_err(std::io::Error::other)?);
            for config in windows.iter().filter(|config| config.create) {
                tauri::WebviewWindowBuilder::from_config(app, config)?
                    .data_directory(webview_dir.clone())
                    .build()?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            compile_smil,
            import_smil,
            validate_smil,
            read_text,
            write_text,
            save_project,
            load_project,
            inspect_asset,
            missing_sources,
            extract_zip,
            preview_url,
            open_external,
            get_settings,
            save_settings,
            get_storage_info,
            list_android_releases,
            download_android_asset,
            inspect_apk,
            get_app_status,
            install_apk,
            attempt_device_owner,
            set_launcher_home,
            control_launcher,
            remove_test_owner,
            connect_device,
            list_directory,
            directory_usage,
            list_backups,
            remove_backups,
            create_directory,
            move_remote,
            delete_remote,
            upload_path,
            download_path,
            deploy_project,
            manage_programs,
            apply_player,
            cancel_task
        ])
        .run(context);
    if let Err(error) = result {
        storage::show_startup_error(&format!("无法启动应用：{error}\n\n如错误涉及 WebView2，请检查随包 webview2 文件夹是否完整，或安装微软 WebView2 Evergreen Runtime 后重试。"));
    }
}
