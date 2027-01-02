//! Only paths produced by commit_stage are eligible. Never automatically prune on publish.
use super::{
    adb::shell_bytes, checked_path, contains_path, exists, file_name, logical_guard, quote, shell,
    DeviceConfig,
};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Backup {
    path: String,
    original: String,
    bytes: u64,
    created_at: i64,
    legacy: bool,
    protected: bool,
}

pub(super) fn name(target: &str) -> String {
    format!(
        "{target}.gm-backup-{}-{}",
        chrono::Utc::now().timestamp_millis(),
        Uuid::new_v4().simple()
    )
}

fn parse(path: &str) -> Option<(&str, Option<i64>)> {
    let (target, suffix) = path.rsplit_once(".gm-backup-")?;
    if file_name(target).is_empty()
        || target.contains(".gm-backup-")
        || target.contains("/.gm-stage-")
    {
        return None;
    }
    let (created, id) = match suffix.split_once('-') {
        Some((time, id)) if time.len() == 13 && time.bytes().all(|c| c.is_ascii_digit()) => {
            (Some(time.parse().ok()?), id)
        }
        Some(_) => return None,
        None => (None, suffix),
    };
    let uuid = Uuid::parse_str(id).ok()?;
    (uuid.get_version_num() == 4
        && uuid.get_variant() == uuid::Variant::RFC4122
        && id == uuid.simple().to_string())
    .then_some((target, created))
}

pub fn list_backups(config: &DeviceConfig) -> Result<Vec<Backup>, String> {
    let root = checked_path(config, &config.root, true)?;
    let output = shell_bytes(
        config,
        &format!("find {} -name '*.gm-backup-*' -prune -print0", quote(&root)),
    )?;
    let mut backups = Vec::new();
    let entry = super::normalize_remote(&config.smil_path).ok();
    for item in output.split(|b| *b == 0).filter(|b| !b.is_empty()) {
        let Ok(path) = std::str::from_utf8(item) else {
            continue;
        };
        let Some((original, timestamp)) = parse(path) else {
            continue;
        };
        if logical_guard(config, original, false).is_err()
            || logical_guard(config, path, false).is_err()
        {
            continue;
        }
        let info = shell(
            config,
            &format!(
                r#"p={}; if [ ! -L "$p" ] && [ -e "$p" ]; then stat -c %Y "$p" && du -sk "$p"; fi"#,
                quote(path)
            ),
        )?;
        let mut values = info.split_whitespace();
        let Some(seconds) = values.next().and_then(|v| v.parse::<i64>().ok()) else {
            continue;
        };
        let bytes = values
            .next()
            .and_then(|v| v.parse::<u64>().ok())
            .and_then(|v| v.checked_mul(1024))
            .ok_or("备份大小无效")?;
        let protected = entry.as_ref().is_some_and(|p| contains_path(path, p))
            || checked_path(config, original, false).is_err()
            || !exists(config, original)?;
        backups.push(Backup {
            path: path.into(),
            original: original.into(),
            bytes,
            protected,
            created_at: timestamp.unwrap_or_else(|| seconds.saturating_mul(1000)),
            legacy: timestamp.is_none(),
        });
    }
    backups.sort_by(|a, b| {
        b.created_at
            .cmp(&a.created_at)
            .then_with(|| a.path.cmp(&b.path))
    });
    Ok(backups)
}

fn candidates(backups: &[Backup], keep: usize) -> HashSet<&str> {
    let mut counts = HashMap::new();
    let mut eligible = HashSet::new();
    for backup in backups {
        let count = counts.entry(&backup.original).or_insert(0);
        *count += 1;
        if *count > keep && !backup.protected {
            eligible.insert(backup.path.as_str());
        }
    }
    eligible
}

pub fn remove_backups(
    config: &DeviceConfig,
    paths: &[String],
    keep: &usize,
) -> Result<usize, String> {
    if paths.is_empty() || *keep == 0 {
        return Err("请选择旧备份，并为每个原文件至少保留一份".into());
    }
    let fresh = list_backups(config)?;
    let eligible = candidates(&fresh, *keep);
    let selected: HashSet<_> = paths.iter().map(String::as_str).collect();
    if !selected.is_subset(&eligible) {
        return Err("备份列表已发生变化或含需保留的项目，请刷新后重新选择".into());
    }
    for path in &selected {
        let (target, _) = parse(path).ok_or("备份名称无效")?;
        checked_path(config, path, false)?;
        checked_path(config, target, false)?;
        shell(
            config,
            &format!(
                "p={}; [ -e {} ] && [ ! -L \"$p\" ] && rm -rf -- \"$p\"",
                quote(path),
                quote(target)
            ),
        )?;
    }
    Ok(selected.len())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_generated_names_with_original_files_are_eligible() {
        let target = "/root/画面.jpg";
        let path = name(target);
        assert_eq!(parse(&path).unwrap().0, target);
        assert!(
            parse(&format!("{target}.gm-backup-{}", Uuid::new_v4().simple()))
                .unwrap()
                .1
                .is_none()
        );
        for invalid in [
            "a.gm-backup-test",
            "a.gm-backup-00000000000000000000000000000000",
            &format!("{path}/file"),
            &name(&path),
        ] {
            assert!(parse(invalid).is_none());
        }
    }
    #[test]
    fn retention_is_per_target_and_protected_copies_survive() {
        let backup = |original: &str, path: &str, protected| Backup {
            path: path.into(),
            original: original.into(),
            bytes: 100,
            created_at: 0,
            protected,
            legacy: false,
        };
        let files = [
            backup("a", "new", false),
            backup("b", "only", false),
            backup("a", "old", false),
            backup("b", "restore", true),
        ];
        assert_eq!(candidates(&files, 1), HashSet::from(["old"]));
        assert!(candidates(&files, 2).is_empty());
    }
}
