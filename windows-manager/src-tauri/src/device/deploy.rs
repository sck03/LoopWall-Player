use super::{
    check_cancel, checked_path, contains_path, exists, logical_guard, normalize_remote, parent,
    quote, shell,
    task::{take_cancel, CommitGuard},
    transfer::{self, commit_stage, rollback_stage, Staged},
    DeviceConfig,
};
use crate::model::Project;
use serde::Serialize;
use std::{
    collections::{BTreeMap, HashSet},
    path::{Path, PathBuf},
    thread,
    time::Duration,
};

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeployResult {
    pub log: Vec<String>,
    pub smil_path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub application_error: Option<String>,
}
pub(super) fn directory_target(device_path: &str, entry: &str) -> Result<String, String> {
    let entry = entry.replace('\\', "/");
    if entry.is_empty()
        || entry.starts_with('/')
        || entry.split('/').any(|p| p == ".." || p.is_empty())
    {
        return Err("网页包入口必须是包内相对文件路径".into());
    }
    let suffix = format!("/{entry}");
    device_path
        .strip_suffix(&suffix)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .ok_or_else(|| format!("设备入口 {device_path} 必须以 /{entry} 结尾"))
}
fn known_file_scheme(src: &str) -> Option<&str> {
    src.strip_prefix("file://").or_else(|| {
        if src.starts_with('/') {
            Some(src)
        } else {
            None
        }
    })
}
pub(super) fn remote_references(xml: &str, smil: &str) -> Result<Vec<String>, String> {
    let doc = roxmltree::Document::parse(xml).map_err(|e| e.to_string())?;
    let mut paths = HashSet::new();
    for node in doc.descendants().filter(|n| n.is_element()) {
        if let Some(src) = node.attribute("src") {
            if src.starts_with("http://")
                || src.starts_with("https://")
                || src.starts_with("ftp://")
                || src.starts_with("data:")
            {
                continue;
            }
            if src.contains('{') || src.contains('}') {
                return Err(
                    "SMIL 包含动态资源占位符，请先解析后再自动投放；原文仍可单独导出".into(),
                );
            }
            let path = if let Some(p) = known_file_scheme(src) {
                p.to_string()
            } else if src.contains(':') || src.contains('\\') {
                return Err(format!("SMIL 包含不支持的设备资源地址：{src}"));
            } else {
                format!("{}/{src}", parent(smil))
            };
            paths.insert(normalize_remote(&path)?);
        }
    }
    Ok(paths.into_iter().collect())
}
pub(super) fn available_bytes(df: &str) -> Option<u64> {
    let cols: Vec<_> = df.lines().last()?.split_whitespace().collect();
    if cols.len() < 5 {
        return None;
    }
    cols[cols.len() - 3].parse::<u64>().ok()?.checked_mul(1024)
}

fn upload_targets(
    config: &DeviceConfig,
    project: &Project,
    smil_path: &str,
    references: &HashSet<String>,
    include_unused: bool,
) -> Result<BTreeMap<String, (PathBuf, bool)>, String> {
    let mut uploads = BTreeMap::<String, (PathBuf, bool)>::new();
    for asset in &project.assets {
        if asset.source.is_empty()
            || asset.source == asset.device_path
            || asset.source.starts_with("file:///")
            || ["http://", "https://"]
                .iter()
                .any(|p| asset.source.starts_with(p) || asset.device_path.starts_with(p))
        {
            continue;
        }
        if !include_unused
            && !normalize_remote(&asset.device_path).is_ok_and(|path| references.contains(&path))
        {
            continue;
        }
        let device_path = logical_guard(config, &asset.device_path, false)?;
        let target = if asset.is_directory {
            directory_target(&device_path, &asset.entry)?
        } else {
            device_path
        };
        logical_guard(config, &target, false)?;
        if contains_path(&target, smil_path) || contains_path(smil_path, &target) {
            return Err("资源目标与 SMIL 入口冲突，请选择独立素材路径".into());
        }
        let source = (PathBuf::from(&asset.source), asset.is_directory);
        if let Some(existing) = uploads.get(&target) {
            if existing != &source {
                return Err(format!("多个本地源对应同一设备目标：{target}"));
            }
        } else {
            uploads.insert(target, source);
        }
    }
    for path in uploads.keys() {
        for (pos, _) in path.match_indices('/').skip(1) {
            let ancestor = &path[..pos];
            if uploads.contains_key(ancestor) {
                return Err(format!("资源目录目标相互覆盖：{ancestor} 与 {path}"));
            }
        }
    }
    Ok(uploads)
}

fn check_existing(config: &DeviceConfig, references: &HashSet<String>) -> Result<(), String> {
    for reference in references {
        logical_guard(config, reference, false)?;
    }
    for args in transfer::batches(references.iter().map(|r| quote(r))) {
        let script = format!(
            r#"root=$(realpath {}) || exit 1
for p in{args}; do
    if [ -f "$p" ]; then
        case "$(realpath "$p")" in "$root"/*) continue ;; esac
    fi
    echo "$p"
done"#,
            quote(&config.root)
        );
        let missing = shell(config, &script)?;
        if !missing.is_empty() {
            return Err(format!(
                "资源缺失或不在管理目录内：{missing}，未更新播放入口"
            ));
        }
    }
    Ok(())
}

pub fn deploy_project(
    config: &DeviceConfig,
    project: &Project,
    xml: &str,
    apply: bool,
    temp_dir: &Path,
    include_unused: bool,
    progress: impl Fn(String),
) -> Result<DeployResult, String> {
    crate::smil::validate_xml(xml)?;
    // Prepare locally before touching the device, so a full/read-only data
    // directory cannot strand resources that were already staged remotely.
    let temporary_smil = crate::storage::TemporarySmil::create(temp_dir, xml)?;
    let smil_path = logical_guard(config, &config.smil_path, false)?;
    let mut log = vec![format!(
        "目标入口：{smil_path}；先上传并校验全部资源，最后更新 SMIL"
    )];
    let mut references: HashSet<_> = remote_references(xml, &smil_path)?.into_iter().collect();
    let uploads = upload_targets(config, project, &smil_path, &references, include_unused)?;
    let mut plans = Vec::new();
    let smil_plan = transfer::prepare(
        config,
        &smil_path,
        transfer::scan(temporary_smil.path())?,
        false,
    )?;
    let mut required_bytes = smil_plan.required_bytes;
    for (i, (target, (source, directory))) in uploads.iter().enumerate() {
        progress(format!("检查素材 {}/{} · {target}", i + 1, uploads.len()));
        let manifest = transfer::scan(source)?;
        if manifest.directory != *directory {
            return Err(format!("本地素材类型已变化：{}", source.display()));
        }
        for file in &manifest.files {
            if *directory {
                references.remove(&format!("{target}/{}", file.relative));
            } else {
                references.remove(target);
            }
        }
        let plan = transfer::prepare(config, target, manifest, true)?;
        required_bytes = required_bytes
            .checked_add(plan.required_bytes)
            .ok_or("资源总大小溢出")?;
        if plan.reused_files() > 0 {
            log.push(format!(
                "大小和 SHA-1 一致，复用 {} 个文件 · {target}",
                plan.reused_files()
            ));
        }
        if !plan.unchanged {
            plans.push(plan);
        }
    }
    // An old file inside a directory we will replace must not satisfy a missing reference.
    for path in &references {
        if path == &smil_path
            || uploads.contains_key(path)
            || path
                .match_indices('/')
                .skip(1)
                .any(|(pos, _)| uploads.contains_key(&path[..pos]))
        {
            return Err(format!("资源缺失或与入口冲突：{path}，未更新播放入口"));
        }
    }
    check_existing(config, &references)?;
    let df = shell(config, &format!("df -k {}", quote(&config.root)))?;
    if let Some(free) = available_bytes(&df) {
        if required_bytes > free {
            return Err(format!(
                "存储空间不足：暂存及备份至少需要 {required_bytes} 字节，可用 {free} 字节；播放入口未修改"
            ));
        }
    }
    let count = plans.len();
    let mut staged = Vec::<Staged>::with_capacity(count + 1);
    let cleanup = |items: &[Staged]| {
        let _guard = CommitGuard::new();
        for item in items {
            let _ = shell(config, &format!("rm -rf -- {}", quote(&item.stage)));
        }
    };
    for (i, plan) in plans
        .into_iter()
        .chain(std::iter::once(smil_plan))
        .enumerate()
    {
        if i == count {
            progress("正在校验入口文件".into());
        } else {
            let message = format!("暂存并校验 {}/{} · {}", i + 1, count, plan.target);
            progress(message.clone());
            log.push(message);
        }
        match transfer::stage_plan(config, plan) {
            Ok(item) => staged.push(item),
            Err(error) => {
                cleanup(&staged);
                return Err(error);
            }
        }
    }
    drop(temporary_smil);
    if let Err(error) = check_cancel() {
        cleanup(&staged);
        return Err(error);
    }
    // A cancellation during the short multi-resource commit waits until all
    // renames (or rollback) finish. No cancellation can strand a moved backup.
    let commit_guard = CommitGuard::new();
    for i in 0..staged.len() {
        if let Err(error) = commit_stage(config, &mut staged[i]) {
            for item in staged[..i].iter().rev() {
                rollback_stage(config, item);
            }
            cleanup(&staged[i..]);
            return Err(format!(
                "发布提交失败，已尝试恢复被替换的资源，请核实设备上的入口与备份：{error}"
            ));
        }
        if let Some(backup) = &staged[i].backup {
            log.push(format!("已保留备份：{backup}"));
        }
    }
    drop(commit_guard);
    let cancelled_after_commit = take_cancel();
    log.push("资源与 SMIL 已全部上传并通过大小及 SHA-1 完整性校验".into());
    let mut application_error = None;
    if cancelled_after_commit && apply {
        log.push("取消请求发生在提交阶段；文件已安全提交，已跳过播放器入口切换".into());
    } else if apply {
        match apply_player(config, &smil_path) {
            Ok(status) => log.push(status),
            Err(e) => {
                application_error = Some(format!(
                    "文件已上传，应用入口失败，可再次点击“应用已上传的入口”：{e}"
                ));
            }
        }
    } else {
        log.push("仅上传完成，尚未请求播放器切换入口".into());
    }
    Ok(DeployResult {
        log,
        smil_path,
        application_error,
    })
}

fn receipt(output: &str) -> Result<Option<String>, String> {
    let code = output
        .lines()
        .find_map(|line| line.split_once("Broadcast completed: result="))
        .and_then(|(_, rest)| rest.split([',', ' ']).next())
        .and_then(|n| n.trim().parse::<i32>().ok());
    match code {
        Some(210) => Ok(Some(
            "播放器已回读并确认入口，首帧请在设备画面中核实".into(),
        )),
        Some(211) => Ok(None),
        Some(212) => Err("播放器未接受入口或入口已被新请求替换，请检查设备状态".into()),
        Some(_) => Ok(Some(
            "已发送切换广播，未收到入口回读，旧版播放器需在设备上确认".into(),
        )),
        None => Err(format!("未收到完整的广播结果：{output}")),
    }
}

pub fn apply_player(config: &DeviceConfig, smil_path: &str) -> Result<String, String> {
    let smil = checked_path(config, smil_path, false)?;
    if !exists(config, &smil)? {
        return Err(format!("播放入口不存在：{smil}"));
    }
    let activity = if config.activity.trim().is_empty() {
        format!("{}/.java.GarlicActivity", config.package_name)
    } else if config.activity.contains('/') {
        config.activity.clone()
    } else {
        format!("{}/{}", config.package_name, config.activity)
    };
    if activity.chars().any(|c| c.is_control()) {
        return Err("Activity 设置无效".into());
    }
    let start = shell(config, &format!("am start -W -n {}", quote(&activity)))?;
    if start.contains("Error:") || start.contains("Exception") {
        return Err(start);
    }
    let action = format!("{}.java.SmilIndexReceiver", config.package_name);
    // Android's ordered broadcast reports entry readback separately from first-frame playback.
    let send = |key: &str| {
        let script = format!(
            "am broadcast --include-stopped-packages -a {} -p {} --es {key} {}",
            quote(&action),
            quote(&config.package_name),
            quote(&smil)
        );
        receipt(&shell(config, &script)?)
    };
    if let Some(status) = send("smil_index_path")? {
        return Ok(status);
    }
    for delay in [200, 400, 800, 1200, 1600, 2000] {
        for _ in 0..delay / 100 {
            check_cancel()?;
            thread::sleep(Duration::from_millis(100));
        }
        if let Some(status) = send("loopwall_check_index")? {
            return Ok(status);
        }
    }
    Ok("播放器仍在启动，入口请求已排队，请稍后检查设备权限和画面".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn distinguish_queue_ack_rejection_and_legacy() {
        let read = |n| receipt(&format!("Broadcast completed: result={n}"));
        assert!(read(210).unwrap().unwrap().contains("回读并确认"));
        assert!(read(211).unwrap().is_none());
        assert!(read(212).is_err());
        assert!(read(0).unwrap().unwrap().contains("旧版"));
        assert!(receipt("Exception").is_err());
    }

    #[test]
    fn only_referenced_assets_are_required_unless_opted_in() {
        let config = DeviceConfig::default();
        let path = format!("{}/folder/index.html", config.root);
        let project = Project {
            assets: vec![
                crate::model::Asset {
                    source: "web".into(),
                    device_path: path.clone(),
                    entry: "index.html".into(),
                    is_directory: true,
                    ..Default::default()
                },
                crate::model::Asset {
                    source: "missing".into(),
                    device_path: format!("{}/unused", config.root),
                    ..Default::default()
                },
            ],
            ..Default::default()
        };
        let refs = HashSet::from([path]);
        let targets = upload_targets(&config, &project, &config.smil_path, &refs, false).unwrap();
        assert_eq!(targets.len(), 1);
        assert!(targets.contains_key(&format!("{}/folder", config.root)));
        assert_eq!(
            upload_targets(&config, &project, &config.smil_path, &refs, true)
                .unwrap()
                .len(),
            2
        );
    }
}
