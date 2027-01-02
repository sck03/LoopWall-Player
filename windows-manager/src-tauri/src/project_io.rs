//! Keep project round trips independent of the desktop runtime.
use crate::{local, model::Project};
use std::path::Path;

// Covers legacy projects containing two copies of a 32 MiB SMIL document.
const PROJECT_MIB: u64 = 96;

fn compact(project: &mut Project) -> Result<(), String> {
    if project.version != 1 {
        return Err(format!("不支持工程版本 {}", project.version));
    }
    if project.raw_smil == project.imported_xml {
        project.raw_smil = None;
    }
    Ok(())
}

pub fn save(path: &str, project: Project) -> Result<(), String> {
    save_limited(path, project, PROJECT_MIB)
}

fn save_limited(path: &str, mut project: Project, mib: u64) -> Result<(), String> {
    compact(&mut project)?;
    if let Some(parent) = Path::new(path)
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
    {
        for asset in &mut project.assets {
            if let Ok(relative) = Path::new(&asset.source).strip_prefix(parent) {
                asset.source = if relative.as_os_str().is_empty() {
                    ".".into()
                } else {
                    relative.to_string_lossy().replace('\\', "/")
                };
            }
        }
    }
    let json = serde_json::to_string(&project).map_err(|e| e.to_string())?;
    if json.len() as u64 > mib * 1024 * 1024 {
        return Err(format!("工程超过 {mib} MiB 限制，原文件未覆盖"));
    }
    local::write_text(path, &json)
}

pub fn load(path: &str) -> Result<Project, String> {
    let mut project: Project =
        serde_json::from_str(&local::read_limited(path, PROJECT_MIB, "工程")?)
            .map_err(|e| format!("工程格式错误：{e}"))?;
    compact(&mut project)?;
    if let Some(parent) = Path::new(path)
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
    {
        for asset in &mut project.assets {
            if !asset.source.is_empty()
                && !asset.source.starts_with("http://")
                && !asset.source.starts_with("https://")
                && !Path::new(&asset.source).is_absolute()
            {
                asset.source = if asset.source == "." {
                    parent.to_string_lossy().into_owned()
                } else {
                    parent.join(&asset.source).to_string_lossy().into_owned()
                };
            }
        }
    }
    Ok(project)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{model::Asset, smil};
    use std::fs;

    fn temp() -> String {
        std::env::temp_dir()
            .join(format!("lw-{}.json", uuid::Uuid::new_v4()))
            .to_string_lossy()
            .into_owned()
    }

    #[test]
    fn large_legacy_project_reopens_and_compacts_without_losing_the_original() {
        let path = temp();
        let xml = format!("<smil><!--{}--></smil>", "x".repeat(17 * 1024 * 1024));
        let project = Project {
            imported_xml: Some(xml.clone()),
            raw_smil: Some(xml.clone()),
            smil_mode: "preserve".into(),
            ..Project::default()
        };
        fs::write(&path, serde_json::to_vec(&project).unwrap()).unwrap();
        assert!(local::read_text(&path).is_err());
        let legacy = load(&path).unwrap();
        assert!(legacy.raw_smil.is_none());
        save(&path, legacy).unwrap();
        assert!(fs::metadata(&path).unwrap().len() < 18 * 1024 * 1024);
        assert_eq!(
            smil::compile_project(&load(&path).unwrap()).unwrap().xml,
            xml
        );
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn directory_at_project_root_and_edited_xml_survive_roundtrip() {
        let path = temp();
        let parent = Path::new(&path)
            .parent()
            .unwrap()
            .to_string_lossy()
            .into_owned();
        let project = Project {
            assets: vec![
                Asset {
                    source: parent,
                    is_directory: true,
                    ..Asset::default()
                },
                Asset::default(),
            ],
            smil_mode: "preserve".into(),
            imported_xml: Some("<smil/>".into()),
            raw_smil: Some("<smil><body/></smil>".into()),
            ..Project::default()
        };
        save(&path, project.clone()).unwrap();
        assert_eq!(load(&path).unwrap(), project);
        assert!(save_limited(&path, Project::default(), 0).is_err());
        assert_eq!(load(&path).unwrap(), project);
        fs::remove_file(path).unwrap();
    }
}
