use super::{
    check_cancel, checked_path, exists, parent, quote, run, shell, task::CommitGuard, DeviceConfig,
};
use sha1::{Digest, Sha1};
use std::{
    fs::{self, File},
    io::Read,
    path::{Path, PathBuf},
    time::Duration,
};
use uuid::Uuid;
use walkdir::WalkDir;

#[derive(Debug)]
pub(crate) struct LocalFile {
    pub local: PathBuf,
    pub relative: String,
    pub size: u64,
}
pub(super) struct Manifest {
    pub directory: bool,
    pub files: Vec<LocalFile>,
    directories: Vec<String>,
}

pub(crate) fn local_files(local: &Path) -> Result<(bool, Vec<LocalFile>), String> {
    let manifest = scan(local)?;
    Ok((manifest.directory, manifest.files))
}

pub(super) fn scan(local: &Path) -> Result<Manifest, String> {
    let meta = fs::symlink_metadata(local)
        .map_err(|e| format!("无法读取本地源 {}：{e}", local.display()))?;
    if meta.file_type().is_symlink() {
        return Err("上传源不能是符号链接".into());
    }
    if meta.is_file() {
        return Ok(Manifest {
            directory: false,
            directories: Vec::new(),
            files: vec![LocalFile {
                local: local.into(),
                relative: String::new(),
                size: meta.len(),
            }],
        });
    }
    if !meta.is_dir() {
        return Err("仅支持普通文件或文件夹".into());
    }
    let mut files = Vec::new();
    let mut directories = Vec::new();
    for entry in WalkDir::new(local).min_depth(1).follow_links(false) {
        check_cancel()?;
        let entry = entry.map_err(|e| e.to_string())?;
        if entry.file_type().is_symlink() {
            return Err(format!(
                "网页包包含符号链接，已停止：{}",
                entry.path().display()
            ));
        }
        if entry.file_type().is_file() || entry.file_type().is_dir() {
            let relative = entry
                .path()
                .strip_prefix(local)
                .map_err(|e| e.to_string())?
                .to_str()
                .ok_or("文件名编码无效")?
                .replace('\\', "/");
            if relative.chars().any(|c| c.is_control()) {
                return Err("文件名不能包含控制字符".into());
            }
            if entry.file_type().is_dir() {
                directories.push(relative);
                continue;
            }
            files.push(LocalFile {
                local: entry.path().into(),
                relative,
                size: entry.metadata().map_err(|e| e.to_string())?.len(),
            });
        }
    }
    Ok(Manifest {
        directory: true,
        files,
        directories,
    })
}
fn local_hash(path: &Path) -> Result<String, String> {
    let mut file = File::open(path).map_err(|e| e.to_string())?;
    let mut hasher = Sha1::new();
    let mut buf = [0u8; 1024 * 128];
    loop {
        check_cancel()?;
        let n = file.read(&mut buf).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(format!("{:x}", hasher.finalize()))
}
// Bound the command line by encoded bytes. Arguments always pass through quote().
pub(super) fn batches(args: impl IntoIterator<Item = String>) -> Vec<String> {
    let mut batches = Vec::new();
    let mut batch = String::new();
    for arg in args {
        if !batch.is_empty() && batch.len() + arg.len() + 1 > 3000 {
            batches.push(std::mem::take(&mut batch));
        }
        batch.push(' ');
        batch.push_str(&arg);
    }
    if !batch.is_empty() {
        batches.push(batch);
    }
    batches
}

fn join(root: &str, relative: &str) -> String {
    if relative.is_empty() {
        root.to_owned()
    } else {
        format!("{root}/{relative}")
    }
}

fn fingerprints(
    config: &DeviceConfig,
    root: &str,
    files: &[LocalFile],
) -> Result<Vec<String>, String> {
    let mut values = Vec::with_capacity(files.len());
    for args in batches(files.iter().map(|f| quote(&join(root, &f.relative)))) {
        // Do not follow a link out of the selected root, including a link in a parent.
        let script = format!(
            r#"root=$(realpath {}) || exit 1
for p in{args}; do
    if [ -f "$p" ] && [ ! -L "$p" ]; then
        case "$(realpath "$p")" in
            "$root"/*) size=$(stat -c %s "$p") || exit 1
                sum=$(sha1sum < "$p") || exit 1
                printf '%s:%s\n' "$size" "${{sum%% *}}"
                continue ;;
        esac
    fi
    echo missing
done"#,
            quote(&config.root)
        );
        values.extend(shell(config, &script)?.lines().map(str::to_owned));
    }
    if values.len() != files.len() {
        return Err("设备未返回完整的文件校验结果".into());
    }
    Ok(values)
}

pub(super) struct UploadPlan {
    pub target: String,
    manifest: Manifest,
    fingerprints: Vec<String>,
    reusable: Vec<bool>,
    pub unchanged: bool,
    pub required_bytes: u64,
}

impl UploadPlan {
    pub fn reused_files(&self) -> usize {
        self.reusable.iter().filter(|v| **v).count()
    }
}

fn push_file(config: &DeviceConfig, local: &Path, remote: &str) -> Result<(), String> {
    let local = local.to_str().ok_or("本地路径不是有效 Unicode")?;
    run(
        config,
        &["push", local, remote],
        Duration::from_secs(1800),
        true,
    )?;
    Ok(())
}
#[derive(Debug)]
pub(super) struct Staged {
    pub(super) target: String,
    pub(super) stage: String,
    pub(super) backup: Option<String>,
    is_directory: bool,
}
// Files are copied for rollback. A directory backup is only a rename on the same volume.
fn backup_size(target: &str, kind: &str, is_directory: bool) -> Result<u64, String> {
    match kind {
        "missing" => Ok(0),
        "link" => Err(format!("不能直接覆盖符号链接：{target}")),
        "directory" if is_directory => Ok(0),
        size if !is_directory && size != "directory" => size
            .parse()
            .map_err(|_| format!("无法获取目标文件大小：{target}")),
        _ => Err(format!(
            "上传目标文件/目录类型不同，请使用其他名称：{target}"
        )),
    }
}

pub(super) fn prepare(
    config: &DeviceConfig,
    remote: &str,
    manifest: Manifest,
    incremental: bool,
) -> Result<UploadPlan, String> {
    let target = checked_path(config, remote, false)?;
    let is_dir = manifest.directory;
    let path = quote(&target);
    let kind = shell(config, &format!(
        "if [ -L {path} ]; then printf link; elif [ -d {path} ]; then printf directory; elif [ -f {path} ]; then stat -c %s {path}; elif [ -e {path} ]; then printf unsupported; else printf missing; fi"
    ))?;
    let backup_bytes = backup_size(&target, &kind, is_dir)?;
    let files = &manifest.files;
    let expected = files
        .iter()
        .map(|f| local_hash(&f.local).map(|hash| format!("{}:{hash}", f.size)))
        .collect::<Result<Vec<_>, _>>()?;
    let mut reusable = vec![false; files.len()];
    if incremental && kind != "missing" {
        let old = fingerprints(config, &target, files)?;
        for ((flag, prev), next) in reusable.iter_mut().zip(old).zip(&expected) {
            *flag = &prev == next;
        }
    }
    // A directory replacement still needs staging space for copies on the device.
    let mut unchanged = !files.is_empty() && reusable.iter().all(|v| *v);
    if unchanged && is_dir {
        // Check the exact tree including empty folders before skipping replacement.
        let count = shell(
            config,
            &format!("find {} -mindepth 1 | wc -l", quote(&target)),
        )?;
        unchanged = count.trim().parse::<usize>() == Ok(files.len() + manifest.directories.len());
        for args in batches(
            manifest
                .directories
                .iter()
                .map(|d| quote(&join(&target, d))),
        ) {
            if !shell(
                config,
                &format!(
                    r#"for p in{args}; do [ -d "$p" ] && [ ! -L "$p" ] || echo missing; done"#
                ),
            )?
            .is_empty()
            {
                unchanged = false;
                break;
            }
        }
    }
    let required_bytes = if unchanged {
        0
    } else {
        files
            .iter()
            .try_fold(backup_bytes, |total, f| total.checked_add(f.size))
            .ok_or("资源总大小溢出")?
    };
    Ok(UploadPlan {
        target,
        manifest,
        fingerprints: expected,
        reusable,
        unchanged,
        required_bytes,
    })
}

pub(super) fn stage_upload(
    config: &DeviceConfig,
    local: &Path,
    remote: &str,
) -> Result<Staged, String> {
    stage_plan(config, prepare(config, remote, scan(local)?, false)?)
}

pub(super) fn stage_plan(config: &DeviceConfig, plan: UploadPlan) -> Result<Staged, String> {
    let UploadPlan {
        target,
        manifest,
        fingerprints: expected,
        reusable,
        ..
    } = plan;
    let is_dir = manifest.directory;
    let stage = format!("{}/.gm-stage-{}", parent(&target), Uuid::new_v4().simple());
    checked_path(config, &stage, false)?;
    shell(
        config,
        &format!(
            "mkdir -p {} && [ ! -e {} ] && [ ! -L {} ]",
            quote(parent(&target)),
            quote(&stage),
            quote(&stage)
        ),
    )?;
    let result = (|| {
        if is_dir {
            shell(config, &format!("mkdir {}", quote(&stage)))?;
            for args in batches(manifest.directories.iter().map(|d| quote(&join(&stage, d)))) {
                shell(config, &format!("mkdir -p{args}"))?;
            }
        }
        let mut copies = Vec::new();
        for (file, reuse) in manifest.files.iter().zip(reusable) {
            let dest = join(&stage, &file.relative);
            if reuse {
                copies.push(format!(
                    "cp -- {} {} || exit 1;",
                    quote(&join(&target, &file.relative)),
                    quote(&dest)
                ));
            } else {
                push_file(config, &file.local, &dest)?;
            }
        }
        for script in batches(copies) {
            shell(config, &script)?;
        }
        let actual = fingerprints(config, &stage, &manifest.files)?;
        if let Some(index) = actual.iter().zip(expected).position(|(a, b)| *a != b) {
            return Err(format!(
                "文件大小或 SHA-1 校验失败：{}",
                join(&target, &manifest.files[index].relative)
            ));
        }
        Ok::<(), String>(())
    })();
    if let Err(e) = result {
        let _ = shell(config, &format!("rm -rf -- {}", quote(&stage)));
        return Err(e);
    }
    Ok(Staged {
        target,
        stage,
        backup: None,
        is_directory: is_dir,
    })
}
pub(super) fn commit_stage(config: &DeviceConfig, stage: &mut Staged) -> Result<(), String> {
    let _commit = CommitGuard::new();
    // Recheck immediately before a mutation, including symlink parents.
    checked_path(config, &stage.target, false)?;
    if exists(config, &stage.target)? {
        let backup = super::backups::name(&stage.target);
        // For regular files (especially the SMIL entry), copy the backup first
        // and atomically rename over the live file. The entry never disappears.
        let from = quote(&stage.target);
        let to = quote(&backup);
        let command = if stage.is_directory {
            format!("[ ! -L {from} ] && [ -d {from} ] && mv -- {from} {to}")
        } else {
            format!("[ ! -L {from} ] && [ -f {from} ] && (cp -p -- {from} {to} || {{ rm -f -- {to}; exit 1; }})")
        };
        shell(config, &command)?;
        stage.backup = Some(backup);
    }
    if let Err(e) = shell(
        config,
        &format!("mv -f -- {} {}", quote(&stage.stage), quote(&stage.target)),
    ) {
        if let Some(backup) = stage.backup.as_ref().filter(|_| stage.is_directory) {
            let _ = shell(
                config,
                &format!("mv -- {} {}", quote(backup), quote(&stage.target)),
            );
        }
        return Err(e);
    }
    Ok(())
}
pub(super) fn rollback_stage(config: &DeviceConfig, stage: &Staged) {
    let _commit = CommitGuard::new();
    if checked_path(config, &stage.target, false).is_err() {
        return;
    }
    if !stage.is_directory {
        if let Some(backup) = &stage.backup {
            let _ = shell(
                config,
                &format!("mv -f -- {} {}", quote(backup), quote(&stage.target)),
            );
            return;
        }
    }
    let _ = shell(config, &format!("rm -rf -- {}", quote(&stage.target)));
    if let Some(backup) = &stage.backup {
        let _ = shell(
            config,
            &format!("mv -- {} {}", quote(backup), quote(&stage.target)),
        );
    }
}
pub fn upload_path(config: &DeviceConfig, local: &str, remote: &str) -> Result<(), String> {
    let mut staged = stage_upload(config, Path::new(local), remote)?;
    if let Err(e) = check_cancel() {
        let _ = shell(config, &format!("rm -rf -- {}", quote(&staged.stage)));
        return Err(e);
    }
    if let Err(e) = commit_stage(config, &mut staged) {
        let _ = shell(config, &format!("rm -rf -- {}", quote(&staged.stage)));
        return Err(e);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn space_budget_includes_regular_backups_only() {
        assert_eq!(backup_size("/target", "1234", false), Ok(1234));
        assert_eq!(backup_size("/target", "missing", false), Ok(0));
        assert_eq!(backup_size("/target", "directory", true), Ok(0));
        assert!(backup_size("/target", "directory", false).is_err());
        assert!(backup_size("/target", "0", true).is_err());
        assert!(backup_size("/target", "link", false).is_err());
        assert!(backup_size("/target", "unsupported", false).is_err());
    }
}
