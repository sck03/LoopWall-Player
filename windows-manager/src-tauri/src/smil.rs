//! Garlic 2.x SMIL compatibility layer. Calendar intervals are children of
//! exclusive containers, never wallclock starts on children of a sequence.
use crate::model::*;
use chrono::{Datelike, Duration, NaiveDate, NaiveTime};
use roxmltree::{Document, Node};
use serde::Serialize;
use std::collections::{HashMap, HashSet};

mod generated;
const MAX_XML_BYTES: usize = 20 * 1024 * 1024;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CompileResult {
    pub xml: String,
    pub warnings: Vec<String>,
}

fn escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

pub fn validate_xml(xml: &str) -> Result<(), String> {
    if xml.len() > MAX_XML_BYTES {
        return Err("SMIL 大于 20 MiB，拒绝加载".into());
    }
    let doc = Document::parse_with_options(
        xml,
        roxmltree::ParsingOptions {
            allow_dtd: false,
            nodes_limit: 500_000,
            ..Default::default()
        },
    )
    .map_err(|e| format!("XML 解析失败（不接受 DTD/外部实体）：{e}"))?;
    if doc.root_element().tag_name().name() != "smil" {
        return Err("根元素必须是 <smil>".into());
    }
    Ok(())
}

fn valid_repeat(value: &str) -> bool {
    value == "indefinite" || value.parse::<u32>().is_ok_and(|n| n > 0)
}

fn positive_number(s: &str) -> bool {
    s.parse::<f64>().is_ok_and(|n| n.is_finite() && n > 0.0)
}

fn valid_duration(s: &str, video: bool) -> bool {
    if s == "indefinite" {
        return true;
    }
    if s.is_empty() || s == "media" {
        return video;
    }
    if s.contains(':') {
        let parts: Vec<_> = s.split(':').collect();
        if !(2..=3).contains(&parts.len()) {
            return false;
        }
        return parts
            .iter()
            .all(|p| p.parse::<f64>().is_ok_and(|n| n >= 0.0 && n.is_finite()))
            && parts.iter().any(|p| p.parse::<f64>().unwrap_or(0.0) > 0.0)
            && parts
                .iter()
                .skip(1)
                .all(|p| p.parse::<f64>().unwrap_or(60.0) < 60.0);
    }
    for suffix in ["min", "ms", "h", "s"] {
        if let Some(n) = s.strip_suffix(suffix) {
            return positive_number(n);
        }
    }
    positive_number(s)
}

fn media_source(asset: &Asset) -> Result<&str, String> {
    let source = if asset.source.starts_with("https://") || asset.source.starts_with("http://") {
        &asset.source
    } else {
        &asset.device_path
    };
    if source.is_empty() {
        return Err(format!("素材“{}”没有设备路径", asset.name));
    }
    if !source.starts_with('/') && !source.starts_with("https://") && !source.starts_with("http://")
    {
        return Err(format!(
            "素材“{}”应使用设备绝对路径或 HTTP(S) URL，不能输出 Windows 路径：{}",
            asset.name, source
        ));
    }
    if source.contains('\0')
        || source.contains('\n')
        || source.contains('\r')
        || source.contains('\\')
    {
        return Err(format!("素材“{}”包含无效设备路径", asset.name));
    }
    if source.starts_with('/') && source.split('/').any(|p| p == "..") {
        return Err(format!("素材“{}”的设备路径包含 ..", asset.name));
    }
    Ok(source)
}

fn numeric(n: f64) -> String {
    if n.fract() == 0.0 {
        format!("{n:.0}")
    } else {
        format!("{n:.3}")
    }
}

fn emit_media(
    out: &mut String,
    item: &PlaylistItem,
    asset: &Asset,
    region: &Region,
    indent: &str,
    id: &str,
) -> Result<(), String> {
    let source = media_source(asset)?;
    let tag = match asset.kind.as_str() {
        "image" => "img",
        "video" => "video",
        "web" => "ref",
        _ => return Err(format!("未知素材类型：{}", asset.kind)),
    };
    let kind = if tag == "ref" {
        " type=\"text/html\""
    } else {
        ""
    };
    let duration = if item.duration.trim().is_empty() {
        String::new()
    } else {
        format!(" dur=\"{}\"", escape(item.duration.trim()))
    };
    let fill = if item.transition_fill && matches!(tag, "img" | "video") {
        " fill=\"transition\""
    } else {
        ""
    };
    out.push_str(&format!("{indent}<{tag} id=\"{id}\" src=\"{}\" region=\"{}\"{kind}{duration}{fill} repeatCount=\"{}\"/>\n",
        escape(source), escape(&region.id), escape(item.repeat.trim())));
    Ok(())
}

#[derive(Debug)]
struct CalendarTimes {
    begin: String,
    end: String,
    overnight: bool,
    empty: bool,
}

fn parse_date(s: &str, label: &str) -> Result<NaiveDate, String> {
    let b = s.as_bytes();
    if b.len() != 10
        || b[4] != b'-'
        || b[7] != b'-'
        || b.iter()
            .enumerate()
            .any(|(i, c)| i != 4 && i != 7 && !c.is_ascii_digit())
    {
        return Err(format!("{label}必须是 YYYY-MM-DD：{s}"));
    }
    NaiveDate::parse_from_str(s, "%Y-%m-%d")
        .ok()
        .filter(|d| (1..=9999).contains(&d.year()))
        .ok_or_else(|| format!("{label}必须是有效的 YYYY-MM-DD：{s}"))
}

fn parse_time(s: &str, label: &str) -> Result<NaiveTime, String> {
    let b = s.as_bytes();
    if b.len() != 5
        || b[2] != b':'
        || b.iter()
            .enumerate()
            .any(|(i, c)| i != 2 && !c.is_ascii_digit())
    {
        return Err(format!("{label}必须是 HH:mm：{s}"));
    }
    NaiveTime::parse_from_str(s, "%H:%M").map_err(|_| format!("{label}必须是 HH:mm：{s}"))
}

fn wallclock(date: NaiveDate, time: NaiveTime, repeats: Option<u64>) -> String {
    let when = format!("{}T{}", date.format("%Y-%m-%d"), time.format("%H:%M:%S"));
    match repeats {
        Some(0) => format!("wallclock({when})"),
        Some(n) => format!("wallclock(R{n}/{when}/P7D)"),
        None => format!("wallclock(R/{when}/P7D)"),
    }
}

fn calendar_times(s: &Schedule) -> Result<CalendarTimes, String> {
    let start = if s.start_date.is_empty() {
        NaiveDate::from_ymd_opt(2000, 1, 3).unwrap()
    } else {
        parse_date(&s.start_date, "开始日期")?
    };
    let end = if s.end_date.is_empty() {
        None
    } else {
        Some(parse_date(&s.end_date, "结束日期")?)
    };
    if end.is_some_and(|end| end < start) {
        return Err("排期结束日期不能早于开始日期".into());
    }
    let start_time = parse_time(&s.start_time, "开始时间")?;
    let end_time = parse_time(&s.end_time, "结束时间")?;
    let overnight = end_time <= start_time;
    let mut weekdays = s.weekdays.clone();
    if weekdays.is_empty() {
        weekdays = (1..=7).collect();
    }
    weekdays.sort_unstable();
    weekdays.dedup();
    if weekdays.iter().any(|d| !(1..=7).contains(d)) {
        return Err("星期必须是 1（周一）到 7（周日）".into());
    }
    let mut begins = vec![];
    let mut ends = vec![];
    for day in weekdays {
        let offset = (day + 7 - start.weekday().number_from_monday()) % 7;
        let first = start
            .checked_add_signed(Duration::days(offset as i64))
            .ok_or("排期日期溢出")?;
        if end.is_some_and(|end| first > end) {
            continue;
        }
        // Garlic wallclockTriggers(): Rn means the first occurrence PLUS n
        // repeats (not n total occurrences). See core/docs/smil.md,
        // "wallclockTriggers"; a single permitted weekday emits no R prefix.
        let repeats = end.map(|end| (end - first).num_days() as u64 / 7);
        let end_day = first
            .checked_add_signed(Duration::days(i64::from(overnight)))
            .ok_or("排期日期溢出")?;
        if end_day.year() > 9999 {
            return Err("排期结束时间超出播放器支持的日期范围".into());
        }
        begins.push(wallclock(first, start_time, repeats));
        ends.push(wallclock(end_day, end_time, repeats));
    }
    Ok(CalendarTimes {
        empty: begins.is_empty(),
        begin: begins.join(";"),
        end: ends.join(";"),
        overnight,
    })
}

pub fn compile_project(project: &Project) -> Result<CompileResult, String> {
    if project.smil_mode == "preserve" {
        let raw = project
            .raw_smil
            .as_ref()
            .or(project.imported_xml.as_ref())
            .ok_or("原文保留模式没有 SMIL 原文")?;
        validate_xml(raw)?;
        return Ok(CompileResult { xml: raw.clone(), warnings: vec!["当前为原文保留模式；可视化视图只供参考，导出和投放使用 XML 原文（保留未知节点与属性）。".into()] });
    }
    if project.smil_mode != "generated" {
        return Err("未知 SMIL 编辑模式".into());
    }
    if project.version != 1 {
        return Err(format!("不支持工程版本 {}", project.version));
    }
    if project.width == 0 || project.height == 0 || project.width > 32768 || project.height > 32768
    {
        return Err("画布尺寸必须在 1–32768 像素之间".into());
    }
    if project.regions.is_empty() {
        return Err("请至少添加一个播放分区".into());
    }
    let mut warnings = vec![];
    let mut assets = HashMap::new();
    let mut warned_svg = HashSet::new();
    for a in &project.assets {
        if a.id.is_empty() || assets.insert(a.id.as_str(), a).is_some() {
            return Err("素材 ID 为空或重复".into());
        }
    }
    let mut ids = HashSet::new();
    for region in &project.regions {
        if region.id.is_empty() || !ids.insert(&region.id) {
            return Err("分区 ID 为空或重复".into());
        }
        if ![region.x, region.y, region.width, region.height]
            .iter()
            .all(|n| n.is_finite())
            || region.width <= 0.0
            || region.height <= 0.0
        {
            return Err(format!("分区“{}”的位置或大小无效", region.name));
        }
        if region.x < 0.0
            || region.y < 0.0
            || region.x + region.width > project.width as f64 + 0.01
            || region.y + region.height > project.height as f64 + 0.01
        {
            warnings.push(format!("分区“{}”超出画布边界", region.name));
        }
        if !["meet", "slice", "fill"].contains(&region.fit.as_str()) {
            return Err(format!("分区“{}”的缩放模式无效", region.name));
        }
        if !valid_repeat(region.repeat.trim()) {
            return Err(format!(
                "分区“{}”的列表循环应为正整数或 indefinite",
                region.name
            ));
        }
        if region.items.is_empty() {
            warnings.push(format!("分区“{}”没有播放内容", region.name));
        }
        for (index, item) in region.items.iter().enumerate() {
            let asset = assets.get(item.asset_id.as_str()).ok_or_else(|| {
                format!(
                    "分区“{}”第 {} 项找不到素材 {}",
                    region.name,
                    index + 1,
                    item.asset_id
                )
            })?;
            let source = media_source(asset)?;
            if asset.kind == "image"
                && source
                    .split(['?', '#'])
                    .next()
                    .and_then(|s| s.rsplit_once('.'))
                    .is_some_and(|(_, ext)| {
                        ext.eq_ignore_ascii_case("svg") || ext.eq_ignore_ascii_case("svgz")
                    })
                && warned_svg.insert(source)
            {
                warnings.push(format!(
                    "图片“{}”为 SVG，部分 Android 播放器无法解码，可能显示空白。建议先转为 PNG 或 JPEG。",
                    asset.name
                ));
            }
            if !valid_duration(item.duration.trim(), asset.kind == "video") {
                return Err(format!("素材“{}”的时长无效；请输入正数秒（如 10s）、时钟值、indefinite；视频可用 media", asset.name));
            }
            if !valid_repeat(item.repeat.trim()) {
                return Err(format!("素材“{}”的循环应为正整数或 indefinite", asset.name));
            }
            if (item.duration == "indefinite" || item.repeat == "indefinite")
                && item.schedule.is_none()
                && region
                    .items
                    .iter()
                    .skip(index + 1)
                    .any(|i| i.schedule.is_none())
            {
                warnings.push(format!(
                    "素材“{}”无限播放，默认列表后续项目无法开始",
                    asset.name
                ));
            }
        }
    }
    // The editable project (local paths, device configuration and original
    // documents) belongs in .garlic.json only. SMIL travels to the player.
    let mut xml = format!("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<smil>\n  <head>\n    <meta name=\"title\" content=\"{}\"/>\n    <layout>\n      <root-layout width=\"{}\" height=\"{}\" backgroundColor=\"{}\"/>\n", escape(&project.name), project.width, project.height, escape(&project.background));
    for r in &project.regions {
        // Garlic resolves media.region against regionName, falling back to id.
        // Keep both identical for old and new parsers and imported tools.
        xml.push_str(&format!("      <region id=\"{}\" regionName=\"{}\" left=\"{}\" top=\"{}\" width=\"{}\" height=\"{}\" z-index=\"{}\" fit=\"{}\"/>\n",escape(&r.id),escape(&r.id),numeric(r.x),numeric(r.y),numeric(r.width),numeric(r.height),r.z,escape(&r.fit)));
    }
    xml.push_str("    </layout>\n  </head>\n  <body>\n    <par dur=\"indefinite\">\n");
    for (ri, r) in project.regions.iter().enumerate() {
        let scheduled: Vec<_> = r
            .items
            .iter()
            .enumerate()
            .filter(|(_, i)| i.schedule.is_some())
            .collect();
        if scheduled.is_empty() {
            xml.push_str(&format!(
                "      <seq id=\"playlist_{ri}\" repeatCount=\"{}\">\n",
                escape(r.repeat.trim())
            ));
            for (ii, item) in r.items.iter().enumerate() {
                emit_media(
                    &mut xml,
                    item,
                    assets[item.asset_id.as_str()],
                    r,
                    "        ",
                    &format!("media_{ri}_{ii}"),
                )?;
            }
            xml.push_str("      </seq>\n");
            continue;
        }
        warnings.push(format!(
            "分区“{}”有日历排期：高优先级先播放，同优先级按列表在前者优先；时段外恢复默认列表。",
            r.name
        ));
        xml.push_str(&format!(
            "      <excl id=\"calendar_{ri}\" dur=\"indefinite\">\n"
        ));
        let mut scheduled = scheduled;
        scheduled.sort_by(|(ai, a), (bi, b)| {
            b.schedule
                .as_ref()
                .unwrap()
                .priority
                .cmp(&a.schedule.as_ref().unwrap().priority)
                .then(ai.cmp(bi))
        });
        for (ii, item) in scheduled {
            let schedule = item.schedule.as_ref().unwrap();
            let times = calendar_times(schedule)?;
            if times.empty {
                warnings.push(format!(
                    "分区“{}”第 {} 项：指定日期内没有匹配星期，已跳过该排期",
                    r.name,
                    ii + 1
                ));
                continue;
            }
            if times.overnight {
                warnings.push(format!(
                    "分区“{}”第 {} 项跨午夜，日期与星期指开始的那一天；起止时间相同表示 24 小时",
                    r.name,
                    ii + 1
                ));
            }
            // Runtime "Begin in the past": Garlic uses the previous begin
            // and previous/next end to enter an already-open interval when
            // starting mid-window. Absolute end timers keep counting while a
            // lower-priority interval is paused, so it cannot overrun its slot.
            // Source: garlic-player/src/core/docs/smil.md, Lifecycle/excl.
            xml.push_str(&format!("        <priorityClass id=\"priority_{ri}_{ii}\" peers=\"stop\" higher=\"pause\" lower=\"defer\">\n          <seq id=\"window_{ri}_{ii}\" begin=\"{}\" end=\"{}\" dur=\"indefinite\" restart=\"always\">\n            <seq repeatCount=\"indefinite\">\n",escape(&times.begin),escape(&times.end)));
            emit_media(
                &mut xml,
                item,
                assets[item.asset_id.as_str()],
                r,
                "              ",
                &format!("media_{ri}_{ii}"),
            )?;
            xml.push_str("            </seq>\n          </seq>\n        </priorityClass>\n");
        }
        let fallback: Vec<_> = r
            .items
            .iter()
            .enumerate()
            .filter(|(_, i)| i.schedule.is_none())
            .collect();
        if fallback.is_empty() {
            warnings.push(format!(
                "分区“{}”没有时段外默认内容，排期外显示画布背景",
                r.name
            ));
        } else {
            xml.push_str(&format!("        <priorityClass id=\"fallback_priority_{ri}\" peers=\"stop\" higher=\"pause\" lower=\"never\">\n          <seq id=\"fallback_{ri}\" begin=\"0s\" repeatCount=\"{}\">\n",escape(r.repeat.trim())));
            for (ii, item) in fallback {
                emit_media(
                    &mut xml,
                    item,
                    assets[item.asset_id.as_str()],
                    r,
                    "            ",
                    &format!("media_{ri}_{ii}"),
                )?;
            }
            xml.push_str("          </seq>\n        </priorityClass>\n");
        }
        xml.push_str("      </excl>\n");
    }
    xml.push_str("    </par>\n  </body>\n</smil>\n");
    validate_xml(&xml)?;
    Ok(CompileResult { xml, warnings })
}

fn attr<'a>(n: Node<'a, 'a>, name: &str) -> Option<&'a str> {
    n.attributes().find(|a| a.name() == name).map(|a| a.value())
}

fn dimension(n: Node<'_, '_>, name: &str, default: f64, base: f64) -> f64 {
    match attr(n, name) {
        Some(v) if v.ends_with('%') => v
            .trim_end_matches('%')
            .parse::<f64>()
            .map(|v| v * base / 100.0)
            .unwrap_or(default),
        Some(v) => v.trim_end_matches("px").parse::<f64>().unwrap_or(default),
        None => default,
    }
}

/// Arbitrary imported documents are represented by an immutable visual summary
/// plus exact source. No unknown element, comment, attribute or namespace is lost.
pub fn import_smil(xml: &str) -> Result<Project, String> {
    validate_xml(xml)?;
    let doc = Document::parse(xml).map_err(|e| e.to_string())?;
    let mut project = Project {
        regions: vec![],
        ..Project::default()
    };
    if let Some(title) = doc
        .descendants()
        .find(|n| n.has_tag_name("meta") && attr(*n, "name") == Some("title"))
    {
        if let Some(name) = attr(title, "content") {
            project.name = name.into();
        }
    }
    if let Some(root) = doc.descendants().find(|n| n.has_tag_name("root-layout")) {
        project.width = dimension(root, "width", 1080.0, 1080.0).clamp(1.0, 32768.0) as u32;
        project.height = dimension(root, "height", 1920.0, 1920.0).clamp(1.0, 32768.0) as u32;
        if let Some(bg) = attr(root, "backgroundColor") {
            project.background = bg.into();
        }
    }
    for (i, node) in doc
        .descendants()
        .filter(|n| n.has_tag_name("region"))
        .enumerate()
    {
        let id = attr(node, "regionName")
            .or_else(|| attr(node, "id"))
            .map(str::to_string)
            .unwrap_or_else(|| format!("region_{i}"));
        project.regions.push(Region {
            name: id.clone(),
            id,
            x: dimension(node, "left", 0.0, project.width as f64),
            y: dimension(node, "top", 0.0, project.height as f64),
            width: dimension(node, "width", project.width as f64, project.width as f64),
            height: dimension(node, "height", project.height as f64, project.height as f64),
            z: attr(node, "z-index")
                .and_then(|s| s.parse().ok())
                .unwrap_or(i as i32),
            fit: attr(node, "fit").unwrap_or("meet").into(),
            ..Region::default()
        });
    }
    if project.regions.is_empty() {
        project.regions.push(Region {
            width: project.width as f64,
            height: project.height as f64,
            ..Region::default()
        });
    }
    let indices: HashMap<_, _> = project
        .regions
        .iter()
        .enumerate()
        .map(|(index, region)| (region.id.clone(), index))
        .collect();
    for (i, node) in doc
        .descendants()
        .filter(|n| {
            n.is_element() && ["img", "video", "ref", "text"].contains(&n.tag_name().name())
        })
        .enumerate()
    {
        let Some(source) = attr(node, "src") else {
            continue;
        };
        let kind = match node.tag_name().name() {
            "img" => "image",
            "video" => "video",
            _ => match attr(node, "type").unwrap_or("") {
                t if t.starts_with("image/") => "image",
                t if t.starts_with("video/") => "video",
                _ => "web",
            },
        };
        let id = format!("imported_asset_{i}");
        let name = source.rsplit('/').next().unwrap_or(source).to_string();
        project.assets.push(Asset {
            id: id.clone(),
            name,
            kind: kind.into(),
            source: if source.starts_with("http://") || source.starts_with("https://") {
                source.into()
            } else {
                String::new()
            },
            device_path: source.into(),
            ..Asset::default()
        });
        let region = attr(node, "region")
            .and_then(|id| indices.get(id).copied())
            .unwrap_or(0);
        project.regions[region].items.push(PlaylistItem {
            id: format!("imported_item_{i}"),
            asset_id: id,
            duration: attr(node, "dur")
                .unwrap_or(if kind == "video" {
                    "media"
                } else {
                    "indefinite"
                })
                .into(),
            repeat: attr(node, "repeatCount").unwrap_or("1").into(),
            transition_fill: attr(node, "fill") == Some("transition"),
            schedule: None,
        });
    }
    if let Some(editable) = generated::recover(&doc, &project) {
        return Ok(editable);
    }
    project.smil_mode = "preserve".into();
    project.imported_xml = Some(xml.into());
    project.raw_smil = Some(xml.into());
    Ok(project)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn fixture() -> Project {
        let mut p = Project::default();
        p.name = "中文 <画面> & \"quoted\"".into();
        p.assets.push(Asset {
            id: "a".into(),
            name: "网页 & 图片".into(),
            kind: "web".into(),
            device_path: "/sdcard/广告 & 视频/index.html".into(),
            ..Asset::default()
        });
        p.regions[0].items.push(PlaylistItem {
            id: "i".into(),
            asset_id: "a".into(),
            duration: "10s".into(),
            ..PlaylistItem::default()
        });
        p
    }
    #[test]
    fn bundled_programs_match_the_editor_and_can_be_reimported() {
        let examples = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../examples");
        for name in ["portrait", "landscape"] {
            let saved = std::fs::read(examples.join(format!("{name}.garlic.json"))).unwrap();
            let project: Project = serde_json::from_slice(&saved).unwrap();
            let compiled = compile_project(&project).unwrap();
            assert!(compiled.warnings.is_empty(), "{:?}", compiled.warnings);
            let xml = std::fs::read_to_string(examples.join(format!("{name}.smil"))).unwrap();
            assert_eq!(compiled.xml, xml.replace("\r\n", "\n"));
            let reopened = import_smil(&xml).unwrap();
            assert_eq!(reopened.smil_mode, "generated");
            assert_eq!(compile_project(&reopened).unwrap().xml, compiled.xml);
            for asset in &project.assets {
                let mut source = examples.join(&asset.source);
                if asset.is_directory {
                    source.push(&asset.entry);
                }
                assert!(source.is_file(), "Missing sample: {}", source.display());
                assert_eq!(
                    asset
                        .device_path
                        .strip_prefix("/sdcard/garlic-player/manager-demo/"),
                    source
                        .strip_prefix(examples.join("assets"))
                        .unwrap()
                        .to_str()
                        .map(|path| path.replace('\\', "/"))
                        .as_deref()
                );
            }
        }
    }
    #[test]
    fn generated_roundtrip_and_escape() {
        let mut p = fixture();
        p.device.address = "example-device:5555".into();
        p.device.adb_path = r"D:\private\adb.exe".into();
        p.assets[0].source = r"E:\private\site".into();
        p.imported_xml = Some("<smil><!-- old document --></smil>".into());
        let xml = compile_project(&p).unwrap().xml;
        assert!(xml.contains("广告 &amp; 视频"));
        for private in [
            "private",
            "example-device",
            "old document",
            "metadata",
            "gm:project",
        ] {
            assert!(!xml.contains(private));
        }
        let edited = import_smil(&xml.replace('\n', "\r\n")).unwrap();
        assert_eq!(edited.smil_mode, "generated");
        assert_eq!(edited.device, DeviceConfig::default());
        assert!(edited.assets[0].source.is_empty());
        assert_eq!(edited.name, p.name);
        assert_eq!(compile_project(&edited).unwrap().xml, xml);
    }
    #[test]
    fn region_id_and_region_name_match_references_for_multiple_regions() {
        let mut p = fixture();
        let mut other = p.regions[0].clone();
        other.id = "second-zone".into();
        p.regions.push(other);
        let compiled = compile_project(&p).unwrap();
        let doc = Document::parse(&compiled.xml).unwrap();
        let names: HashSet<_> = doc
            .descendants()
            .filter(|n| n.has_tag_name("region"))
            .map(|n| {
                assert_eq!(n.attribute("id"), n.attribute("regionName"));
                n.attribute("id").unwrap()
            })
            .collect();
        for n in doc.descendants().filter(|n| n.has_tag_name("ref")) {
            assert!(names.contains(n.attribute("region").unwrap()));
        }
    }
    #[test]
    fn arbitrary_source_is_preserved_exactly() {
        let raw="<?xml version=\"1.0\"?>\r\n<smil xmlns:x=\"urn:custom\"><!-- comment --><head/><body><x:future flag=\"yes\"/><ref src=\"/sdcard/a.html\" type=\"text/html\" dur=\"indefinite\"/></body></smil>\r\n";
        let p = import_smil(raw).unwrap();
        assert_eq!(p.smil_mode, "preserve");
        assert_eq!(compile_project(&p).unwrap().xml, raw);
    }
    #[test]
    fn legacy_metadata_cannot_override_playback_or_supply_paths() {
        let mut p = fixture();
        p.device.adb_path = "legacy.exe".into();
        p.assets[0].source = "legacy.html".into();
        let tag = format!("    <metadata><gm:project xmlns:gm=\"urn:garlic-windows-manager:project:1\">{}</gm:project></metadata>\n", escape(&serde_json::to_string(&p).unwrap()));
        let xml = compile_project(&p)
            .unwrap()
            .xml
            .replace("dur=\"10s\"", "dur=\"37s\"");
        let legacy = xml.replace("    <layout>", &format!("{tag}    <layout>"));
        let imported = import_smil(&legacy).unwrap();
        assert_eq!(imported.smil_mode, "generated");
        assert_eq!(imported.device, DeviceConfig::default());
        assert_eq!(imported.assets[0].source, "");
        assert_eq!(imported.regions[0].items[0].duration, "37s");
        assert_eq!(compile_project(&imported).unwrap().xml, xml);
    }
    #[test]
    fn unknown_or_damaged_metadata_is_preserved_verbatim() {
        let xml = compile_project(&fixture()).unwrap().xml;
        let serialized = serde_json::to_string(&fixture()).unwrap();
        for json in [
            r#"{"version":1,broken"#.to_owned(),
            r#"{"version":1,"vendor":true}"#.to_owned(),
            serialized.replacen("\"version\":1", "\"version\":1,\"vendor\":true", 1),
            serialized.replacen("\"version\":1", "\"version\":2", 1),
        ] {
            let tag = format!("    <metadata><gm:project xmlns:gm=\"urn:garlic-windows-manager:project:1\">{}</gm:project></metadata>\n", escape(&json));
            let external = xml.replace("    <layout>", &format!("{tag}    <layout>"));
            let imported = import_smil(&external).unwrap();
            assert_eq!(imported.smil_mode, "preserve");
            assert_eq!(compile_project(&imported).unwrap().xml, external);
        }
    }
    #[test]
    fn preserve_extensions_even_if_the_rest_is_generated() {
        let xml = compile_project(&fixture())
            .unwrap()
            .xml
            .replace("<ref ", "<!--keep--><ref custom=\"yes\" ");
        let imported = import_smil(&xml).unwrap();
        assert_eq!(imported.smil_mode, "preserve");
        assert_eq!(compile_project(&imported).unwrap().xml, xml);
    }
    #[test]
    fn svg_warning_is_case_insensitive_and_deduplicated() {
        let mut p = fixture();
        p.assets[0].kind = "image".into();
        let item = p.regions[0].items[0].clone();
        p.regions[0].items.push(item);
        for (source, warnings) in [
            ("https://example.org/logo.SvG?size=12#badge", 1),
            ("https://example.org/logo.svgz#badge", 1),
            ("https://example.org/logo.png?v=.svg", 0),
        ] {
            p.assets[0].source = source.into();
            assert_eq!(compile_project(&p).unwrap().warnings.len(), warnings);
        }
    }
    #[test]
    fn transition_fill_is_optional_and_survives_roundtrip_without_changing_duration() {
        let mut p = fixture();
        let old = serde_json::to_string(&p).unwrap();
        assert!(!old.contains("transitionFill"));
        p = serde_json::from_str(&old).unwrap();
        assert!(!compile_project(&p).unwrap().xml.contains(" fill="));
        p.regions[0].items[0].transition_fill = true;
        assert!(!compile_project(&p).unwrap().xml.contains(" fill="));
        for kind in ["image", "video"] {
            p.assets[0].kind = kind.into();
            let xml = compile_project(&p).unwrap().xml;
            assert!(xml.contains("dur=\"10s\" fill=\"transition\" repeatCount=\"1\""));
            let restored = import_smil(&xml).unwrap();
            assert_eq!(restored.smil_mode, "generated");
            assert!(restored.regions[0].items[0].transition_fill);
            assert_eq!(compile_project(&restored).unwrap().xml, xml);
            let custom = xml.replace("fill=\"transition\"", "fill=\"hold\"");
            assert_eq!(import_smil(&custom).unwrap().smil_mode, "preserve");
        }
    }
    #[test]
    fn recover_calendar_default_list_and_full_video_in_multiple_regions() {
        let mut p = fixture();
        p.assets[0].kind = "video".into();
        p.assets[0].device_path = "/sdcard/demo.mp4".into();
        let item = &mut p.regions[0].items[0];
        item.duration.clear();
        item.transition_fill = true;
        item.repeat = "2".into();
        let base = item.clone();
        let mut region = p.regions[0].clone();
        region.id = "second".into();
        region.repeat = "3".into();
        region.items.push(PlaylistItem {
            schedule: Some(Schedule {
                start_date: "2026-12-30".into(),
                end_date: "2027-01-18".into(),
                weekdays: vec![1, 3, 5],
                start_time: "23:30".into(),
                end_time: "01:10".into(),
                priority: -1,
            }),
            ..base.clone()
        });
        region.items.push(PlaylistItem {
            schedule: Some(Schedule::default()),
            ..base.clone()
        });
        region.items.push(PlaylistItem {
            schedule: Some(Schedule {
                start_date: "2027-02-09".into(),
                end_date: "2027-02-09".into(),
                ..Schedule::default()
            }),
            ..base
        });
        p.regions.push(region);
        let xml = compile_project(&p).unwrap().xml;
        let imported = import_smil(&xml).unwrap();
        assert_eq!(imported.smil_mode, "generated");
        assert_eq!(imported.regions[0].items[0].duration, "");
        assert_eq!(imported.regions[1].repeat, "3");
        let items = &imported.regions[1].items;
        assert!(items[0].schedule.is_none());
        assert_eq!(items[1].schedule.as_ref().unwrap().end_time, "01:10");
        assert_eq!(items[2].schedule.as_ref().unwrap().end_date, "");
        assert_eq!(compile_project(&imported).unwrap().xml, xml);
        for changed in [
            xml.replace("T01:10:00", "T01:10:03"),
            xml.replace("R2/", "R18446744073709551615/"),
        ] {
            assert_ne!(changed, xml);
            assert_eq!(import_smil(&changed).unwrap().smil_mode, "preserve");
        }
    }
    #[test]
    fn week_and_cross_midnight_end_anchor() {
        let s = Schedule {
            start_date: "2026-12-28".into(),
            end_date: "2027-01-04".into(),
            weekdays: vec![1],
            start_time: "22:00".into(),
            end_time: "06:00".into(),
            ..Schedule::default()
        };
        let t = calendar_times(&s).unwrap();
        assert_eq!(t.begin, "wallclock(R1/2026-12-28T22:00:00/P7D)");
        assert_eq!(t.end, "wallclock(R1/2026-12-29T06:00:00/P7D)");
        assert!(t.overnight);
    }
    #[test]
    fn exact_single_date_does_not_repeat() {
        let s = Schedule {
            start_date: "2026-12-30".into(),
            end_date: "2026-12-30".into(),
            ..Schedule::default()
        };
        let t = calendar_times(&s).unwrap();
        assert_eq!(t.begin, "wallclock(2026-12-30T08:00:00)");
        assert_eq!(t.end, "wallclock(2026-12-30T18:00:00)");
    }
    #[test]
    fn future_start_weekdays_and_unlimited_horizon() {
        let s = Schedule {
            start_date: "2026-12-30".into(),
            weekdays: vec![1, 5],
            ..Schedule::default()
        };
        let t = calendar_times(&s).unwrap();
        assert!(t.begin.contains("R/2027-01-04T08:00:00/P7D"));
        assert!(t.begin.contains("R/2027-01-01T08:00:00/P7D"));
    }
    #[test]
    fn bad_dates_time_and_dangling_assets_rejected() {
        assert!(calendar_times(&Schedule {
            start_date: "2026-02-31".into(),
            ..Schedule::default()
        })
        .is_err());
        assert!(calendar_times(&Schedule {
            start_time: "25:00".into(),
            ..Schedule::default()
        })
        .is_err());
        let mut p = fixture();
        p.regions[0].items[0].asset_id = "missing".into();
        assert!(compile_project(&p).is_err());
    }
    #[test]
    fn invalid_paths_and_timing_rejected() {
        let mut p = fixture();
        p.assets[0].device_path = "E:\\movie.mp4".into();
        assert!(compile_project(&p).is_err());
        p.assets[0].device_path = "/sdcard/a.html".into();
        p.regions[0].items[0].duration = "tomorrow".into();
        assert!(compile_project(&p).is_err());
        p.regions[0].items[0].duration = "10s".into();
        p.regions[0].items[0].repeat = "0".into();
        assert!(compile_project(&p).is_err());
    }
    #[test]
    fn calendar_is_under_excl_and_priorities_are_stable() {
        let mut p = fixture();
        let base = p.regions[0].items[0].clone();
        p.regions[0].items.push(PlaylistItem {
            id: "scheduled1".into(),
            schedule: Some(Schedule {
                priority: 1,
                ..Schedule::default()
            }),
            ..base.clone()
        });
        p.regions[0].items.push(PlaylistItem {
            id: "scheduled2".into(),
            schedule: Some(Schedule {
                priority: 4,
                ..Schedule::default()
            }),
            ..base
        });
        let xml = compile_project(&p).unwrap().xml;
        let doc = Document::parse(&xml).unwrap();
        let calendar = doc.descendants().find(|n| n.has_tag_name("excl")).unwrap();
        let classes: Vec<_> = calendar
            .children()
            .filter(|n| n.has_tag_name("priorityClass"))
            .collect();
        assert_eq!(classes.len(), 3);
        assert_eq!(classes[0].attribute("id"), Some("priority_0_2"));
        assert_eq!(classes[2].attribute("id"), Some("fallback_priority_0"));
        for n in doc.descendants().filter(|n| {
            n.attribute("begin")
                .is_some_and(|v| v.contains("wallclock"))
        }) {
            assert!(n.parent().unwrap().has_tag_name("priorityClass"));
            assert!(n.attribute("end").unwrap().contains("wallclock"));
        }
    }
    #[test]
    fn dtd_and_invalid_roots_rejected() {
        assert!(validate_xml("<!DOCTYPE smil><smil/>").is_err());
        assert!(validate_xml("<html/>").is_err());
    }
    #[test]
    fn full_video_omits_forced_duration_and_infinite_warning() {
        let mut p = fixture();
        p.assets[0].kind = "video".into();
        p.regions[0].items[0].duration = "media".into();
        assert!(compile_project(&p).unwrap().xml.contains("dur=\"media\""));
        p.regions[0].items[0].duration = "indefinite".into();
        let next = p.regions[0].items[0].clone();
        p.regions[0].items.push(next);
        assert!(compile_project(&p)
            .unwrap()
            .warnings
            .iter()
            .any(|w| w.contains("后续项目")));
    }
}
