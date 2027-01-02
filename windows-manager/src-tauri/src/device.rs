//! ADB transport and transactional publishing. No operation is run through cmd.exe.
mod adb;
mod backups;
mod deploy;
mod files;
mod task;
#[cfg(test)]
mod tests;
mod transfer;

use crate::model::DeviceConfig;
use adb::shell;
pub(crate) use adb::{adb_path, run};
pub use adb::{connect_device, DeviceInfo};
pub use backups::{list_backups, remove_backups, Backup};
pub use deploy::{apply_player, deploy_project, DeployResult};
pub use files::{
    create_directory, delete_remote, directory_usage, download_path, list_directory, move_remote,
    RemoteEntry,
};
pub(crate) use task::check_cancel;
pub use task::{cancel_current, with_task};
pub(crate) use transfer::local_files;
pub use transfer::upload_path;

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
