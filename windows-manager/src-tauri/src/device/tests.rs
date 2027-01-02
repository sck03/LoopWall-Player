use super::*;
use super::{
    deploy::{available_bytes, directory_target, remote_references},
    files::parse_listing,
};
use crate::model::Project;
use std::{
    fs, thread,
    time::{Duration, Instant},
};
use uuid::Uuid;

#[test]
fn paths_do_not_escape() {
    assert!(normalize_remote("/sdcard/a/../b").is_err());
    assert!(normalize_remote("C:\\temp").is_err());
    assert!(normalize_remote("/sdcard/a\nb").is_err());
    assert_eq!(
        normalize_remote("/sdcard//目录/./a b's.mp4").unwrap(),
        "/sdcard/目录/a b's.mp4"
    );
    assert!(!contains_path("/sdcard/root", "/sdcard/root-other/a"));
}
#[test]
fn shell_quote_handles_apostrophe() {
    assert_eq!(quote("a'b;$(x)"), "'a'\"'\"'b;$(x)'");
}
#[test]
fn listing_keeps_unusual_names() {
    let rows = parse_listing("/sdcard/素材/画面 '1'.png\0regular file|123|1797418168\n/sdcard/素材/网页\0directory|4096|1797418168\n".as_bytes()).unwrap();
    assert_eq!(rows[0].name, "画面 '1'.png");
    assert_eq!(rows[0].size, 123);
    assert!(rows[1].is_directory);
}
#[test]
fn package_directory_target_preserves_nested_entry() {
    assert_eq!(
        directory_target("/sdcard/Bridge/site/index.html", "site/index.html").unwrap(),
        "/sdcard/Bridge"
    );
    assert!(directory_target("/sdcard/Bridge/not.html", "index.html").is_err());
    assert!(directory_target("/sdcard/Bridge/index.html", "../index.html").is_err());
}
#[test]
fn remote_refs_resolve_relative_sources_and_entities() {
    let paths = remote_references("<smil><body><img src=\"图片 &amp; 1.png\"/><ref src=\"https://example.org\"/></body></smil>", "/sdcard/demo/index.smil").unwrap();
    assert_eq!(paths, vec!["/sdcard/demo/图片 & 1.png"]);
}
#[test]
fn available_space_reads_android_df() {
    assert_eq!(available_bytes("Filesystem 1K-blocks Used Available Use% Mounted on\n/dev/fuse 10000 3000 7000 30% /storage/emulated"), Some(7_168_000));
}
/// Opt-in integration test. Uses a unique child directory and never applies
/// an index or changes the running player's configuration.
#[test]
#[ignore = "requires the explicitly configured ADB device"]
fn adb_roundtrip_in_isolated_directory() {
    let mut base = DeviceConfig::default();
    if let Ok(path) = std::env::var("GARLIC_TEST_ADB") {
        base.adb_path = path;
    }
    if let Ok(address) = std::env::var("GARLIC_TEST_DEVICE") {
        base.address = address;
    }
    if let Ok(root) = std::env::var("GARLIC_TEST_ROOT") {
        base.root = root;
    }
    let name = format!(".gm-integration-{}", Uuid::new_v4().simple());
    let remote = format!("{}/{name}", base.root.trim_end_matches('/'));
    let local = std::env::temp_dir().join(&name);
    fs::create_dir_all(&local).unwrap();
    create_directory(&base, &remote).unwrap();
    let mut config = base.clone();
    config.root = remote.clone();
    config.smil_path = format!("{remote}/index.smil");
    let result = (|| -> Result<(), String> {
        let src = local.join("素材 '1'.txt");
        fs::write(&src, "资源上传完整性 Ω 中文").map_err(|e| e.to_string())?;
        let target = format!("{remote}/素材 '1'.txt");
        upload_path(&config, src.to_str().unwrap(), &target)?;
        let entries = list_directory(&config, &remote)?;
        if !entries
            .iter()
            .any(|e| e.name == "素材 '1'.txt" && e.size == fs::metadata(&src).unwrap().len())
        {
            return Err("上传后的列表不匹配".into());
        }
        let downloaded = local.join("downloaded.txt");
        download_path(&config, &target, downloaded.to_str().unwrap())?;
        if fs::read(&src).unwrap() != fs::read(&downloaded).unwrap() {
            return Err("拉回数据不一致".into());
        }
        let moved = format!("{remote}/moved.txt");
        move_remote(&config, &target, &moved)?;
        fs::write(&src, "replacement preserves backup").map_err(|e| e.to_string())?;
        upload_path(&config, src.to_str().unwrap(), &moved)?;
        if !list_directory(&config, &remote)?
            .iter()
            .any(|e| e.name.starts_with("moved.txt.gm-backup-"))
        {
            return Err("覆盖未保留原文件备份".into());
        }
        if delete_remote(&config, &remote).is_ok() {
            return Err("根目录保护失效".into());
        }
        if delete_remote(&config, &base.root).is_ok() {
            return Err("范围保护失效".into());
        }
        delete_remote(&config, &moved)?;
        let package = local.join("package");
        fs::create_dir_all(package.join("web")).map_err(|e| e.to_string())?;
        fs::write(
            package.join("web/index.html"),
            "<!doctype html><html><body>Garlic integration</body></html>",
        )
        .map_err(|e| e.to_string())?;
        fs::write(package.join("web/data.txt"), "relative dependency")
            .map_err(|e| e.to_string())?;
        let entry = format!("{remote}/package/web/index.html");
        let project = Project {
            assets: vec![crate::model::Asset {
                id: "web".into(),
                name: "test package".into(),
                kind: "web".into(),
                source: package.to_string_lossy().into(),
                entry: "web/index.html".into(),
                device_path: entry.clone(),
                is_directory: true,
            }],
            ..Project::default()
        };
        let xml = format!("<smil><head><layout><root-layout width=\"1080\" height=\"1920\"/><region id=\"screen\" width=\"100%\" height=\"100%\"/></layout></head><body><ref src=\"{entry}\" type=\"text/html\" region=\"screen\" dur=\"10s\"/></body></smil>");
        let deployed = deploy_project(
            &config,
            &project,
            &xml,
            false,
            &local.join("manager-temp"),
            false,
            |_| {},
        )?;
        if deployed.smil_path != config.smil_path || !exists(&config, &config.smil_path)? {
            return Err("投放未提交入口".into());
        }
        let before = shell(&config, &format!("sha1sum {}", quote(&config.smil_path)))?;
        let invalid = xml.replace(&entry, &format!("{remote}/missing.html"));
        if deploy_project(
            &config,
            &project,
            &invalid,
            false,
            &local.join("manager-temp"),
            false,
            |_| {},
        )
        .is_ok()
        {
            return Err("缺失资源校验失效".into());
        }
        let after = shell(&config, &format!("sha1sum {}", quote(&config.smil_path)))?;
        if before != after {
            return Err("失败投放修改了播放入口".into());
        }
        // Verify replacement of both directory and SMIL keeps old backups.
        deploy_project(
            &config,
            &project,
            &xml,
            false,
            &local.join("manager-temp"),
            false,
            |_| {},
        )?;
        if !list_directory(&config, &remote)?
            .iter()
            .any(|e| e.name.starts_with("index.smil.gm-backup-"))
        {
            return Err("SMIL覆盖未保留备份".into());
        }
        // A cancellation stops a running ADB child within the polling window.
        with_task(|| {
            let cancel_thread = thread::spawn(|| {
                thread::sleep(Duration::from_millis(150));
                cancel_current().unwrap();
            });
            let started = Instant::now();
            let cancelled = shell(&config, "sleep 10");
            cancel_thread.join().unwrap();
            if cancelled.is_ok() || started.elapsed() > Duration::from_secs(4) {
                return Err("运行中任务取消未及时结束".into());
            }
            // Flag was consumed, cleanup/read commands remain usable.
            if shell(&config, "printf recovered")? != "recovered" {
                return Err("取消后的任务状态未恢复".into());
            }
            Ok(())
        })?;
        Ok(())
    })();
    let cleanup = delete_remote(&base, &remote);
    let _ = fs::remove_dir_all(&local);
    result.unwrap();
    cleanup.unwrap();
}
