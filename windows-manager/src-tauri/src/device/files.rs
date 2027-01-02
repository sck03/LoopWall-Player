use super::{
    adb::shell_bytes, checked_path, contains_path, exists, file_name, quote, run, shell,
    DeviceConfig,
};
use serde::Serialize;
use std::{fs, path::Path, time::Duration};

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteEntry {
    pub name: String,
    pub path: String,
    pub is_directory: bool,
    pub size: u64,
    pub modified: String,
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
pub(super) fn parse_listing(data: &[u8]) -> Result<Vec<RemoteEntry>, String> {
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
