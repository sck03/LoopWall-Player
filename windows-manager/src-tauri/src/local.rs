use serde::Serialize;
use std::{
    fs,
    io::{Read, Write},
    path::{Component, Path, PathBuf},
};
use walkdir::WalkDir;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetInfo {
    pub name: String,
    pub kind: String,
    pub is_directory: bool,
    pub entry: String,
    pub source: String,
    pub bytes: u64,
    pub file_count: usize,
    pub warnings: Vec<String>,
}

/// Check local file/entry presence only, without scanning each package or touching URLs.
pub fn missing_sources(assets: &[crate::model::Asset]) -> Vec<String> {
    assets
        .iter()
        .filter(|asset| {
            let source = &asset.source;
            if source.is_empty() || source.starts_with("https://") || source.starts_with("http://")
            {
                return false;
            }
            let path = Path::new(source);
            if !asset.is_directory {
                return !path.is_file();
            }
            let entry = Path::new(&asset.entry);
            !path.is_dir()
                || entry
                    .components()
                    .any(|part| !matches!(part, Component::Normal(_)))
                || !path.join(entry).is_file()
        })
        .map(|a| a.id.clone())
        .collect()
}

pub fn read_text(path: &str) -> Result<String, String> {
    read_limited(path, 32, "文本文件")
}

pub fn read_limited(path: &str, mib: u64, label: &str) -> Result<String, String> {
    let limit = mib * 1024 * 1024;
    let file = fs::File::open(path).map_err(|e| format!("无法读取 {path}：{e}"))?;
    let size = file.metadata().map_err(|e| e.to_string())?.len();
    let too_large = || format!("{label}超过 {mib} MiB 限制");
    if size > limit {
        return Err(too_large());
    }
    let mut s = String::with_capacity(size as usize);
    file.take(limit + 1)
        .read_to_string(&mut s)
        .map_err(|e| format!("文件必须为 UTF-8 文本：{e}"))?;
    if s.len() as u64 > limit {
        return Err(too_large());
    }
    if s.starts_with('\u{feff}') {
        s.remove(0);
    }
    Ok(s)
}
pub fn write_text(path: &str, content: &str) -> Result<(), String> {
    let path = Path::new(path);
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
    }
    let temp = path.with_file_name(format!(
        ".{}.{}.tmp",
        path.file_name().unwrap_or_default().to_string_lossy(),
        uuid::Uuid::new_v4()
    ));
    let result = (|| {
        let mut f = fs::File::create(&temp).map_err(|e| e.to_string())?;
        f.write_all(content.as_bytes())
            .and_then(|_| f.sync_all())
            .map_err(|e| e.to_string())?;
        drop(f);
        #[cfg(windows)]
        if path.exists() {
            // ReplaceFileW atomically replaces an existing project without a delete window.
            use std::os::windows::ffi::OsStrExt;
            #[link(name = "kernel32")]
            extern "system" {
                fn ReplaceFileW(
                    replaced: *const u16,
                    replacement: *const u16,
                    backup: *const u16,
                    flags: u32,
                    exclude: *mut std::ffi::c_void,
                    reserved: *mut std::ffi::c_void,
                ) -> i32;
            }
            let a: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
            let b: Vec<u16> = temp.as_os_str().encode_wide().chain(Some(0)).collect();
            if unsafe {
                ReplaceFileW(
                    a.as_ptr(),
                    b.as_ptr(),
                    std::ptr::null(),
                    0,
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                )
            } == 0
            {
                return Err(std::io::Error::last_os_error().to_string());
            }
            return Ok(());
        }
        fs::rename(&temp, path).map_err(|e| e.to_string())
    })();
    if result.is_err() {
        let _ = fs::remove_file(temp);
    }
    result
}
pub fn safe_relative(value: &str) -> Result<PathBuf, String> {
    let replaced = value.replace('\\', "/");
    let path = Path::new(&replaced);
    if path.as_os_str().is_empty()
        || path
            .components()
            .any(|p| !matches!(p, Component::Normal(_)))
        || replaced.contains(':')
        || replaced.chars().any(|c| c.is_control())
    {
        return Err("入口必须为目录内的相对文件路径".into());
    }
    Ok(path.to_path_buf())
}
pub fn inspect_asset(path: &str, entry: Option<&str>) -> Result<AssetInfo, String> {
    let source = fs::canonicalize(path).map_err(|e| format!("素材不存在：{e}"))?;
    let is_directory = source.is_dir();
    let mut bytes = 0u64;
    let mut file_count = 0;
    let mut html = Vec::new();
    let mut warnings = Vec::new();
    if is_directory {
        for item in WalkDir::new(&source).follow_links(false) {
            let item = item.map_err(|e| e.to_string())?;
            if item.file_type().is_symlink() {
                return Err(format!(
                    "资源包包含符号链接，先转换为实际文件：{}",
                    item.path().display()
                ));
            }
            if item.file_type().is_file() {
                file_count += 1;
                bytes = bytes
                    .checked_add(item.metadata().map_err(|e| e.to_string())?.len())
                    .ok_or("资源大小溢出")?;
                if file_count > 50000 {
                    return Err("资源目录超过 50000 个文件".into());
                }
                if matches!(
                    item.path()
                        .extension()
                        .and_then(|s| s.to_str())
                        .unwrap_or("")
                        .to_lowercase()
                        .as_str(),
                    "html" | "htm"
                ) {
                    html.push(item.path().strip_prefix(&source).unwrap().to_path_buf());
                }
            }
        }
    } else {
        bytes = fs::metadata(&source).map_err(|e| e.to_string())?.len();
        file_count = 1;
    }
    let entry = if is_directory {
        if let Some(e) = entry.filter(|s| !s.trim().is_empty()) {
            safe_relative(e)?
        } else if source.join("index.html").is_file() {
            PathBuf::from("index.html")
        } else if source.join("index.htm").is_file() {
            PathBuf::from("index.htm")
        } else {
            html.sort_by_key(|p| {
                (
                    p.components().count(),
                    !p.file_name()
                        .unwrap_or_default()
                        .to_string_lossy()
                        .eq_ignore_ascii_case("index.html"),
                    p.clone(),
                )
            });
            html.first().cloned().ok_or("网页目录中没有 HTML 入口")?
        }
    } else {
        PathBuf::new()
    };
    let media = if is_directory {
        source.join(&entry)
    } else {
        source.clone()
    };
    if !media.is_file() {
        return Err(format!("入口不存在：{}", media.display()));
    }
    if !fs::canonicalize(&media)
        .map_err(|e| e.to_string())?
        .starts_with(&source)
        && is_directory
    {
        return Err("入口超出资源目录".into());
    }
    let ext = media
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_lowercase();
    let kind = match ext.as_str() {
        "html" | "htm" => "web",
        "mp4" | "m4v" | "webm" | "mov" | "mkv" | "avi" | "ts" => {
            warnings.push("视频预览与设备解码受编码支持限制，MP4 推荐 H.264/AAC。".into());
            "video"
        }
        "png" | "jpg" | "jpeg" | "gif" | "svg" | "webp" | "bmp" | "avif" => "image",
        _ => {
            return Err(format!(
                "不支持的素材类型 .{ext}，请选择图片、视频、HTML 或网页目录"
            ))
        }
    };
    if kind == "web" {
        warnings
            .push("网页动态请求和远程依赖请在目标设备离线复核；预览不具备文件或 ADB 权限。".into());
        if let Ok(text) = fs::read_to_string(&media) {
            let re = regex::Regex::new(r#"(?i)(?:src|href)\s*=\s*["']([^"'#?]+)"#).unwrap();
            let base = media.parent().unwrap();
            let mut missing = Vec::new();
            for c in re.captures_iter(&text) {
                let p = &c[1];
                if p.contains(':') || p.starts_with('/') || p.starts_with("data:") {
                    continue;
                }
                let decoded = percent_encoding::percent_decode_str(p).decode_utf8_lossy();
                if !base.join(decoded.as_ref()).exists() && missing.len() < 8 {
                    missing.push(p.to_string());
                }
            }
            if !missing.is_empty() {
                warnings.push(format!("入口静态依赖缺失：{}", missing.join("、")));
            }
        }
    }
    Ok(AssetInfo {
        name: source
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .to_string(),
        kind: kind.into(),
        is_directory,
        entry: entry.to_string_lossy().replace('\\', "/"),
        source: source
            .to_string_lossy()
            .trim_start_matches("\\\\?\\")
            .to_string(),
        bytes,
        file_count,
        warnings,
    })
}
pub fn extract_zip(path: &str, base: &Path) -> Result<AssetInfo, String> {
    fs::create_dir_all(base).map_err(|e| e.to_string())?;
    let destination = base.join(uuid::Uuid::new_v4().to_string());
    fs::create_dir(&destination).map_err(|e| e.to_string())?;
    let result = (|| {
        let file = fs::File::open(path).map_err(|e| e.to_string())?;
        let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("ZIP 无法打开：{e}"))?;
        if archive.len() > 50000 {
            return Err("ZIP 超过 50000 个条目".into());
        }
        let mut total = 0u64;
        for i in 0..archive.len() {
            let mut item = archive.by_index(i).map_err(|e| e.to_string())?;
            let relative = item
                .enclosed_name()
                .ok_or("ZIP 含目录越界路径")?
                .to_path_buf();
            if relative
                .components()
                .any(|c| !matches!(c, Component::Normal(_)))
                || relative.to_string_lossy().contains(':')
            {
                return Err("ZIP 含不安全路径".into());
            }
            let mode = item.unix_mode().unwrap_or(0);
            if mode & 0o170000 == 0o120000 {
                return Err("ZIP 不允许符号链接".into());
            }
            total = total.checked_add(item.size()).ok_or("ZIP 大小溢出")?;
            if total > 8 * 1024 * 1024 * 1024 {
                return Err("ZIP 解压超过 8 GiB，请改用目录导入".into());
            }
            let target = destination.join(relative);
            if item.is_dir() {
                fs::create_dir_all(&target).map_err(|e| e.to_string())?;
            } else {
                fs::create_dir_all(target.parent().unwrap()).map_err(|e| e.to_string())?;
                let mut out = fs::OpenOptions::new()
                    .create_new(true)
                    .write(true)
                    .open(&target)
                    .map_err(|e| format!("ZIP 重复文件或路径不兼容：{e}"))?;
                let expected = item.size();
                let copied = std::io::copy(&mut item.by_ref().take(expected + 1), &mut out)
                    .map_err(|e| e.to_string())?;
                if copied != expected {
                    return Err("ZIP 大小或校验不匹配".into());
                }
            }
        }
        inspect_asset(&destination.to_string_lossy(), None)
    })();
    // The only recursive removal target is this newly generated child of canonical app packages.
    if result.is_err() && destination.parent() == Some(base) {
        let _ = fs::remove_dir_all(&destination);
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn traversal_rejected() {
        for s in ["../x", "/etc/x", "C:/a", "a/../../x", "x\\..\\z", ""] {
            assert!(safe_relative(s).is_err(), "{s}");
        }
        assert!(safe_relative("网页/assets/index.html").is_ok());
    }
    #[test]
    fn atomic_save_and_bom() {
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&dir).unwrap();
        let p = dir.join("工程.json");
        write_text(p.to_str().unwrap(), "\u{feff}first").unwrap();
        assert_eq!(read_text(p.to_str().unwrap()).unwrap(), "first");
        write_text(p.to_str().unwrap(), "second").unwrap();
        assert_eq!(read_text(p.to_str().unwrap()).unwrap(), "second");
        fs::remove_file(p).unwrap();
        fs::remove_dir(dir).unwrap();
    }
    #[test]
    fn zip_slip_rejected() {
        use zip::write::SimpleFileOptions;
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&dir).unwrap();
        let z = dir.join("bad.zip");
        {
            let mut w = zip::ZipWriter::new(fs::File::create(&z).unwrap());
            w.start_file("../escape.html", SimpleFileOptions::default())
                .unwrap();
            w.write_all(b"bad").unwrap();
            w.finish().unwrap();
        }
        assert!(extract_zip(z.to_str().unwrap(), &dir.join("out")).is_err());
        assert!(!dir.join("escape.html").exists());
        fs::remove_file(z).unwrap();
        fs::remove_dir(dir.join("out")).unwrap();
        fs::remove_dir(dir).unwrap();
    }
}
