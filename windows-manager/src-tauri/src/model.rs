use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Project {
    pub version: u32,
    pub name: String,
    pub width: u32,
    pub height: u32,
    pub background: String,
    pub regions: Vec<Region>,
    pub assets: Vec<Asset>,
    pub device: DeviceConfig,
    pub imported_xml: Option<String>,
    pub smil_mode: String,
    pub raw_smil: Option<String>,
}

impl Default for Project {
    fn default() -> Self {
        Self {
            version: 1,
            name: "未命名节目".into(),
            width: 1080,
            height: 1920,
            background: "#10151f".into(),
            regions: vec![Region::default()],
            assets: vec![],
            device: DeviceConfig::default(),
            imported_xml: None,
            smil_mode: "generated".into(),
            raw_smil: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct DeviceConfig {
    pub adb_path: String,
    pub address: String,
    pub root: String,
    pub smil_path: String,
    pub package_name: String,
    pub activity: String,
}

impl Default for DeviceConfig {
    fn default() -> Self {
        Self {
            adb_path: String::new(),
            address: String::new(),
            root: "/sdcard/garlic-player".into(),
            smil_path: "/sdcard/garlic-player/manager.smil".into(),
            package_name: "com.sagiadinos.garlic.player".into(),
            activity: String::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Region {
    pub id: String,
    pub name: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub z: i32,
    pub fit: String,
    pub repeat: String,
    pub items: Vec<PlaylistItem>,
}

impl Default for Region {
    fn default() -> Self {
        Self {
            id: "screen".into(),
            name: "主画面".into(),
            x: 0.0,
            y: 0.0,
            width: 1080.0,
            height: 1920.0,
            z: 0,
            fit: "meet".into(),
            repeat: "indefinite".into(),
            items: vec![],
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Asset {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub source: String,
    pub entry: String,
    pub device_path: String,
    pub is_directory: bool,
}

impl Default for Asset {
    fn default() -> Self {
        Self {
            id: String::new(),
            name: String::new(),
            kind: "image".into(),
            source: String::new(),
            entry: String::new(),
            device_path: String::new(),
            is_directory: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct PlaylistItem {
    pub id: String,
    pub asset_id: String,
    pub duration: String,
    pub repeat: String,
    // Omit the default so v1 projects keep their original serialization.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub transition_fill: bool,
    pub schedule: Option<Schedule>,
}

impl Default for PlaylistItem {
    fn default() -> Self {
        Self {
            id: String::new(),
            asset_id: String::new(),
            duration: "10s".into(),
            repeat: "1".into(),
            transition_fill: false,
            schedule: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Schedule {
    pub start_date: String,
    pub end_date: String,
    pub weekdays: Vec<u32>,
    pub start_time: String,
    pub end_time: String,
    pub priority: i32,
}

impl Default for Schedule {
    fn default() -> Self {
        Self {
            start_date: String::new(),
            end_date: String::new(),
            weekdays: vec![],
            start_time: "08:00".into(),
            end_time: "18:00".into(),
            priority: 0,
        }
    }
}
