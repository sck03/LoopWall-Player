//! Compile a copy of the project for an immutable, per-upload device directory.
use super::{transport, vault::Access};
use crate::{device, model::Project, smil};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    fs::{self, File},
    io::{self, Read, Write},
    net::SocketAddr,
    path::{Path, PathBuf},
};
use uuid::Uuid;

const MAX_FILES: usize = 4096;
const MAX_SMIL: usize = 1024 * 1024;

#[derive(Debug, Serialize, Deserialize)]
pub(crate) struct Item {
    pub path: String,
    pub size: u64,
    pub sha256: String,
}

enum Source {
    Local(PathBuf),
    Document(Vec<u8>),
}

struct Package {
    id: String,
    name: String,
    items: Vec<Item>,
    sources: Vec<Source>,
    total: u64,
    warnings: Vec<String>,
}

pub(super) fn valid_path(path: &str) -> bool {
    path == "index.smil"
        || path.starts_with("media/")
            && path.encode_utf16().count() <= 768
            && !path.contains(['\\', ':'])
            && path.split('/').count() <= 32
            && path.split('/').all(|part| {
                !matches!(part, "" | "." | "..")
                    && part.len() <= 255
                    && !part.chars().any(char::is_control)
            })
}

fn copy_exact(
    mut source: impl Read,
    mut output: impl Write,
    size: u64,
    mut progress: impl FnMut(u64),
) -> Result<String, String> {
    let mut digest = Sha256::new();
    let mut buf = vec![0u8; 128 * 1024];
    let mut copied = 0;
    while copied < size {
        device::check_cancel()?;
        let block = (size - copied).min(buf.len() as u64) as usize;
        source
            .read_exact(&mut buf[..block])
            .map_err(transport::io_error)?;
        output
            .write_all(&buf[..block])
            .map_err(transport::io_error)?;
        digest.update(&buf[..block]);
        copied += block as u64;
        progress(copied);
    }
    Ok(transport::hex(&digest.finalize()))
}

fn local(path: &Path, size: u64) -> Result<File, String> {
    let input = File::open(path).map_err(|e| format!("无法打开素材 {}。{e}", path.display()))?;
    let meta = input.metadata().map_err(|e| e.to_string())?;
    if !meta.is_file() || meta.len() != size {
        return Err(format!("素材已变化，请重新投送 {}", path.display()));
    }
    Ok(input)
}

fn prepare(
    mut project: Project,
    root: &str,
    progress: &impl Fn(String),
) -> Result<Package, String> {
    if project.smil_mode != "generated" {
        return Err(
            "原文保留模式可能引用共享文件。请使用可视化工程并补齐本地素材，或使用原有 ADB 投放"
                .into(),
        );
    }
    let name = project.name.trim().to_owned();
    if !(1..=100).contains(&name.encode_utf16().count()) || name.chars().any(char::is_control) {
        return Err("请输入 1 至 100 字的节目名称".into());
    }
    if !root.starts_with('/') || root.contains(['\\', '\0']) || root.split('/').any(|s| s == "..") {
        return Err("播放器节目目录无效".into());
    }
    let id = Uuid::new_v4().simple().to_string();
    let prefix = format!("{root}/{id}");
    let used: HashSet<_> = project
        .regions
        .iter()
        .flat_map(|r| &r.items)
        .map(|i| &i.asset_id)
        .collect();
    if used.is_empty() {
        return Err("请先将素材加入分区播放列表".into());
    }
    project.assets.retain(|asset| used.contains(&asset.id));
    let mut sources = Vec::new();
    let mut items = Vec::new();
    let mut paths = HashSet::new();
    let mut total = 0_u64;
    for (i, asset) in project.assets.iter_mut().enumerate() {
        device::check_cancel()?;
        if asset.source.starts_with("http://") || asset.source.starts_with("https://") {
            continue;
        }
        let src = Path::new(&asset.source);
        if !src.is_absolute() {
            return Err(format!(
                "请为“{}”选择本机素材源。只含设备路径的节目无法打包",
                asset.name
            ));
        }
        let (directory, files) = device::local_files(src)?;
        if files.is_empty() || directory != asset.is_directory {
            return Err(format!("素材“{}”为空或类型已变化", asset.name));
        }
        if items.len() + files.len() >= MAX_FILES {
            return Err("每份节目最多 4095 个素材文件和 1 个 SMIL".into());
        }
        let entry = if directory {
            let entry = asset.entry.replace('\\', "/");
            if !files.iter().any(|file| file.relative == entry) {
                return Err(format!("网页目录“{}”缺少入口 {}", asset.name, entry));
            }
            entry
        } else {
            src.file_name()
                .and_then(|s| s.to_str())
                .ok_or("素材文件名无效")?
                .to_owned()
        };
        let base = format!("media/{:04}", i + 1);
        asset.device_path = format!("{prefix}/{base}/{entry}");
        progress(format!("正在检查素材 {} · {}", i + 1, asset.name));
        for file in files {
            let relative = if directory { &file.relative } else { &entry };
            let path = format!("{base}/{relative}");
            if !valid_path(&path) || !paths.insert(path.to_lowercase()) {
                return Err(format!("素材路径过长、重复或无效 {path}"));
            }
            total = total.checked_add(file.size).ok_or("节目过大")?;
            items.push(Item {
                path,
                size: file.size,
                sha256: String::new(),
            });
            sources.push(Source::Local(file.local));
        }
    }
    let smil::CompileResult { xml, warnings } = smil::compile_project(&project)?;
    for message in &warnings {
        progress(format!("编排提示 · {message}"));
    }
    smil::validate_xml(&xml)?;
    if xml.len() > MAX_SMIL {
        return Err("节目 SMIL 超过 1 MiB，请减少播放项".into());
    }
    let bytes = xml.into_bytes();
    let size = bytes.len() as u64;
    total = total.checked_add(size).ok_or("节目过大")?;
    items.push(Item {
        path: "index.smil".into(),
        size,
        sha256: transport::hex(&Sha256::digest(&bytes)),
    });
    sources.push(Source::Document(bytes));
    Ok(Package {
        id,
        name,
        items,
        sources,
        total,
        warnings,
    })
}

/// Resolve the same file set, device paths and SMIL as an upload, without
/// opening a connection or reading every byte of the user's media twice.
pub(super) fn check(
    project: Project,
    root: &str,
    progress: &impl Fn(String),
) -> Result<Value, String> {
    let plan = prepare(project, root, progress)?;
    Ok(json!({"count":plan.items.len(),"bytes":plan.total,"warnings":plan.warnings}))
}

pub fn upload(
    address: SocketAddr,
    access: &Access,
    project: Project,
    progress: &impl Fn(String),
) -> Result<Value, String> {
    let list = transport::request(address, access, json!({"op":"list"}))?;
    let root = list["library"]["root"]
        .as_str()
        .ok_or("未找到设备节目目录")?;
    let mut package = prepare(project, root, progress)?;
    for (item, source) in package.items.iter_mut().zip(&package.sources) {
        if let Source::Local(path) = source {
            device::check_cancel()?;
            progress(format!("正在校验 · {}", item.path));
            item.sha256 = copy_exact(local(path, item.size)?, io::sink(), item.size, |_| {})?;
        }
    }
    let request =
        json!({"op":"upload", "name": package.name, "id":package.id, "files":package.items});
    let (mut channel, ready) = transport::begin(address, access, request)?;
    if ready["ready"] != true {
        return Err("播放器未准备好接收节目".into());
    }
    let mut sent = 0u64;
    let mut last = 0;
    for (item, source) in package.items.iter().zip(package.sources) {
        device::check_cancel()?;
        let mut update = |n| {
            let percent = (sent + n) as f64 * 100.0 / package.total as f64;
            if percent as u32 > last {
                last = percent as u32;
                progress(format!("传输节目 {last}% · {}", item.path));
            }
        };
        let actual = match source {
            Source::Document(bytes) => {
                copy_exact(&bytes[..], &mut channel, item.size, &mut update)?
            }
            Source::Local(path) => copy_exact(
                local(&path, item.size)?,
                &mut channel,
                item.size,
                &mut update,
            )?,
        };
        if actual != item.sha256 {
            return Err("投送期间素材发生变化，请检查源文件并重试".into());
        }
        sent += item.size;
    }
    channel.flush().map_err(transport::io_error)?;
    progress("正在等待播放器校验并保存节目".into());
    let mut reply = transport::receive(&mut channel)?;
    reply["uploaded"] = json!(package.id);
    reply["warnings"] = json!(package.warnings);
    Ok(reply)
}

pub fn download(
    address: SocketAddr,
    access: &Access,
    id: String,
    item: Item,
    destination: PathBuf,
    progress: &impl Fn(String),
) -> Result<Value, String> {
    if !destination.is_absolute() || !valid_path(&item.path) || !transport::valid_hex(&item.sha256)
    {
        return Err("下载路径或文件校验信息无效".into());
    }
    if destination.try_exists().map_err(|e| e.to_string())? {
        return Err("目标已存在，请选择新文件名，避免覆盖现有文件".into());
    }
    let (channel, reply) = transport::begin(
        address,
        access,
        json!({"op":"fetch","id":id,"path":item.path}),
    )?;
    if reply["size"].as_u64() != Some(item.size) {
        return Err("文件大小已改变，请刷新清单".into());
    }
    let temp = destination.with_file_name(format!("{}.part", Uuid::new_v4()));
    let mut output = File::create_new(&temp).map_err(|e| format!("无法保存文件。{e}"))?;
    let result = (|| {
        let mut last = 0;
        let actual = copy_exact(channel, &mut output, item.size, |done| {
            let pct = (done as f64 * 100.0 / item.size as f64) as u32;
            if pct > last {
                progress(format!("下载 {pct}% · {}", item.path));
                last = pct;
            }
        })?;
        if actual != item.sha256 {
            return Err("下载校验不通过，已停止保存".into());
        }
        output.sync_all().map_err(|e| e.to_string())?;
        drop(output);
        // persist without replacing a file created by another program during the transfer
        #[cfg(windows)]
        {
            use std::os::windows::ffi::OsStrExt;
            use windows_sys::Win32::Storage::FileSystem::MoveFileW;
            let wide = |path: &Path| {
                path.as_os_str()
                    .encode_wide()
                    .chain(Some(0))
                    .collect::<Vec<_>>()
            };
            let (from, to) = (wide(&temp), wide(&destination));
            // SAFETY: both buffers are NUL-terminated and live through this synchronous call.
            if unsafe { MoveFileW(from.as_ptr(), to.as_ptr()) } == 0 {
                return Err(format!("无法保存文件。{}", io::Error::last_os_error()));
            }
        }
        #[cfg(not(windows))]
        fs::hard_link(&temp, &destination).map_err(|e| e.to_string())?;
        Ok(json!({"ok":true,"size":item.size}))
    })();
    let _ = fs::remove_file(&temp);
    result
}
