//! Decode text or Android binary XML without accessing the device or extracting the APK.
use std::collections::BTreeSet;

#[derive(Default, Debug)]
pub(super) struct Manifest {
    pub(super) package: String,
    pub(super) version_name: String,
    pub(super) version_code: u64,
    pub(super) min_sdk: u32,
    pub(super) target_sdk: Option<u32>,
    pub(super) split: bool,
    pub(super) test_only: bool,
}
fn manifest_boolean(value: &str) -> Result<bool, String> {
    match value {
        "true" | "1" => Ok(true),
        "false" | "0" => Ok(false),
        _ => Err("无法确认 APK 的 android:testOnly 标记".into()),
    }
}
pub(super) const ANDROID_NS: &str = "http://schemas.android.com/apk/res/android";
pub(super) fn parse_manifest(bytes: &[u8]) -> Result<Manifest, String> {
    let text_start = bytes.strip_prefix(&[0xef, 0xbb, 0xbf]).unwrap_or(bytes);
    if text_start
        .iter()
        .copied()
        .find(|byte| !byte.is_ascii_whitespace())
        == Some(b'<')
    {
        return parse_text_manifest(bytes);
    }
    parse_binary_manifest(bytes)
}
fn parse_text_manifest(bytes: &[u8]) -> Result<Manifest, String> {
    let text = std::str::from_utf8(bytes).map_err(|_| "manifest XML 不是 UTF-8")?;
    let doc = roxmltree::Document::parse(text).map_err(|e| format!("manifest XML 无效：{e}"))?;
    let root = doc.root_element();
    if root.tag_name().name() != "manifest" || root.tag_name().namespace().is_some() {
        return Err("APK manifest 根节点无效".into());
    }
    let package = root
        .attribute("package")
        .ok_or("APK manifest 缺少包名")?
        .to_string();
    let code = root
        .attribute((ANDROID_NS, "versionCode"))
        .ok_or("APK manifest 缺少 versionCode")?;
    let major = root
        .attribute((ANDROID_NS, "versionCodeMajor"))
        .map(parse_integer)
        .transpose()?
        .unwrap_or(0);
    let mut sdk_nodes = root.children().filter(|node| node.has_tag_name("uses-sdk"));
    let sdk = sdk_nodes.next();
    if sdk_nodes.next().is_some() {
        return Err("manifest 包含重复 uses-sdk".into());
    }
    let min_sdk = sdk
        .and_then(|node| node.attribute((ANDROID_NS, "minSdkVersion")))
        .map(parse_integer)
        .transpose()?
        .unwrap_or(1);
    let target_sdk = sdk
        .and_then(|node| node.attribute((ANDROID_NS, "targetSdkVersion")))
        .map(parse_integer)
        .transpose()?;
    let mut applications = root
        .children()
        .filter(|node| node.has_tag_name("application") && node.tag_name().namespace().is_none());
    let test_only = applications
        .next()
        .and_then(|node| node.attribute((ANDROID_NS, "testOnly")))
        .map(manifest_boolean)
        .transpose()?
        .unwrap_or(false);
    if applications.next().is_some() {
        return Err("manifest 包含重复 application".into());
    }
    Ok(Manifest {
        package,
        version_name: root
            .attribute((ANDROID_NS, "versionName"))
            .unwrap_or("")
            .into(),
        version_code: ((major as u64) << 32) | parse_integer(code)? as u64,
        min_sdk,
        target_sdk,
        test_only,
        split: root
            .attribute("split")
            .is_some_and(|value| !value.is_empty()),
    })
}
fn parse_integer(value: &str) -> Result<u32, String> {
    value
        .strip_prefix("0x")
        .map(|s| u32::from_str_radix(s, 16))
        .unwrap_or_else(|| value.parse())
        .map_err(|_| format!("manifest 数值字段无效：{value}"))
}
fn u16_at(bytes: &[u8], pos: usize) -> Result<u16, String> {
    let data = bytes
        .get(pos..pos.checked_add(2).ok_or("manifest 偏移溢出")?)
        .ok_or("manifest 数据截断")?;
    Ok(u16::from_le_bytes([data[0], data[1]]))
}
fn u32_at(bytes: &[u8], pos: usize) -> Result<u32, String> {
    let data = bytes
        .get(pos..pos.checked_add(4).ok_or("manifest 偏移溢出")?)
        .ok_or("manifest 数据截断")?;
    Ok(u32::from_le_bytes([data[0], data[1], data[2], data[3]]))
}
fn length8(bytes: &[u8], pos: &mut usize) -> Result<usize, String> {
    let first = *bytes.get(*pos).ok_or("manifest 字符串截断")?;
    *pos += 1;
    if first & 0x80 == 0 {
        Ok(first as usize)
    } else {
        let next = *bytes.get(*pos).ok_or("manifest 字符串截断")?;
        *pos += 1;
        Ok((((first & 0x7f) as usize) << 8) | next as usize)
    }
}
fn length16(bytes: &[u8], pos: &mut usize) -> Result<usize, String> {
    let first = u16_at(bytes, *pos)?;
    *pos += 2;
    if first & 0x8000 == 0 {
        Ok(first as usize)
    } else {
        let next = u16_at(bytes, *pos)?;
        *pos += 2;
        Ok((((first & 0x7fff) as usize) << 16) | next as usize)
    }
}
fn string_pool(chunk: &[u8], header: usize) -> Result<Vec<String>, String> {
    if header < 28 {
        return Err("manifest string pool header 无效".into());
    }
    let count = u32_at(chunk, 8)? as usize;
    let styles = u32_at(chunk, 12)? as usize;
    let utf8 = u32_at(chunk, 16)? & 0x100 != 0;
    let start = u32_at(chunk, 20)? as usize;
    let style_start = u32_at(chunk, 24)? as usize;
    if count > 100_000
        || start < header.saturating_add(count.saturating_add(styles).saturating_mul(4))
        || start > chunk.len()
    {
        return Err("manifest string pool 索引无效".into());
    }
    let end = if style_start == 0 {
        chunk.len()
    } else {
        style_start
    };
    let data = chunk
        .get(start..end)
        .ok_or("manifest string pool 范围无效")?;
    let mut result = Vec::with_capacity(count);
    let mut total = 0usize;
    for index in 0..count {
        let mut pos = u32_at(chunk, header + index * 4)? as usize;
        let value = if utf8 {
            let units = length8(data, &mut pos)?;
            let length = length8(data, &mut pos)?;
            let text = std::str::from_utf8(
                data.get(pos..pos + length)
                    .ok_or("manifest UTF-8 字符串截断")?,
            )
            .map_err(|_| "manifest UTF-8 无效")?;
            if data.get(pos + length) != Some(&0) || text.encode_utf16().count() != units {
                return Err("manifest UTF-8 长度无效".into());
            }
            text.to_string()
        } else {
            let length = length16(data, &mut pos)?;
            let raw = data
                .get(pos..pos + length * 2)
                .ok_or("manifest UTF-16 字符串截断")?;
            if u16_at(data, pos + length * 2)? != 0 {
                return Err("manifest UTF-16 缺少终止符".into());
            }
            let units: Vec<_> = raw
                .as_chunks::<2>()
                .0
                .iter()
                .map(|pair| u16::from_le_bytes(*pair))
                .collect();
            String::from_utf16(&units).map_err(|_| "manifest UTF-16 无效")?
        };
        total = total.saturating_add(value.len());
        if total > 16 * 1024 * 1024 {
            return Err("manifest 字符串解码总量过大".into());
        }
        result.push(value);
    }
    Ok(result)
}
fn pool_string(pool: &[String], index: u32) -> Result<&str, String> {
    pool.get(index as usize)
        .map(String::as_str)
        .ok_or_else(|| "manifest 字符串索引越界".into())
}
struct Attribute {
    namespace: String,
    name: String,
    text: Option<String>,
    integer: Option<u32>,
}
const MAX_XML_CLONED_BYTES: usize = 16 * 1024 * 1024;
const MAX_XML_DEPTH: usize = 128;
const MAX_XML_ELEMENT_ATTRIBUTES: usize = 1024;
const MAX_XML_TOTAL_ATTRIBUTES: usize = 32_768;
const MAX_XML_ELEMENTS: usize = 32_768;

// String-pool entries can be referenced repeatedly. Charge every owned copy
// before allocation, including metadata copied out of the root attributes.
struct XmlCloneBudget(usize);
impl XmlCloneBudget {
    fn reserve(&mut self, bytes: usize) -> Result<(), String> {
        self.0 = self
            .0
            .checked_sub(bytes)
            .ok_or("manifest 元素和属性字符串复制总量超过限制")?;
        Ok(())
    }
    fn copy(&mut self, value: &str) -> Result<String, String> {
        self.reserve(value.len())?;
        Ok(value.to_owned())
    }
}
fn numeric_attr(attributes: &[Attribute], name: &str) -> Result<Option<u32>, String> {
    let Some(attr) = attributes
        .iter()
        .find(|a| a.namespace == ANDROID_NS && a.name == name)
    else {
        return Ok(None);
    };
    if let Some(value) = attr.integer {
        return Ok(Some(value));
    }
    attr.text
        .as_deref()
        .ok_or_else(|| format!("manifest {name} 必须为数值"))
        .and_then(parse_integer)
        .map(Some)
}
fn parse_binary_manifest(bytes: &[u8]) -> Result<Manifest, String> {
    parse_binary_manifest_with_budget(bytes, XmlCloneBudget(MAX_XML_CLONED_BYTES))
}
fn parse_binary_manifest_with_budget(
    bytes: &[u8],
    mut budget: XmlCloneBudget,
) -> Result<Manifest, String> {
    if u16_at(bytes, 0)? != 3 || u16_at(bytes, 2)? < 8 || u32_at(bytes, 4)? as usize != bytes.len()
    {
        return Err("APK manifest 不是有效 Android binary XML".into());
    }
    let mut pos = u16_at(bytes, 2)? as usize;
    let mut pool = None;
    let mut stack = Vec::<(String, String)>::new();
    let mut manifest = None;
    let mut seen_sdk = false;
    let mut seen_application = false;
    let mut total_attributes = 0usize;
    let mut elements = 0usize;
    while pos < bytes.len() {
        let kind = u16_at(bytes, pos)?;
        let header = u16_at(bytes, pos + 2)? as usize;
        let size = u32_at(bytes, pos + 4)? as usize;
        if header < 8 || size < header {
            return Err("manifest chunk 长度无效".into());
        }
        let chunk = bytes
            .get(pos..pos.checked_add(size).ok_or("manifest chunk 溢出")?)
            .ok_or("manifest chunk 截断")?;
        match kind {
            1 => {
                if pool.is_some() {
                    return Err("manifest 包含重复字符串池".into());
                }
                pool = Some(string_pool(chunk, header)?);
            }
            0x0102 => {
                if stack.len() >= MAX_XML_DEPTH {
                    return Err("manifest 元素嵌套过深".into());
                }
                elements += 1;
                if elements > MAX_XML_ELEMENTS {
                    return Err("manifest 元素条目过多".into());
                }
                let strings = pool.as_ref().ok_or("manifest 缺少字符串池")?;
                if header < 16 {
                    return Err("manifest element header 无效".into());
                }
                let ns = u32_at(chunk, header)?;
                let namespace = budget.copy(if ns == u32::MAX {
                    ""
                } else {
                    pool_string(strings, ns)?
                })?;
                let name = budget.copy(pool_string(strings, u32_at(chunk, header + 4)?)?)?;
                let start = header + u16_at(chunk, header + 8)? as usize;
                let attr_size = u16_at(chunk, header + 10)? as usize;
                let count = u16_at(chunk, header + 12)? as usize;
                total_attributes += count;
                if count > MAX_XML_ELEMENT_ATTRIBUTES || total_attributes > MAX_XML_TOTAL_ATTRIBUTES
                {
                    return Err("manifest 属性条目过多".into());
                }
                if attr_size < 20 || start < header + 20 || start + count * attr_size > chunk.len()
                {
                    return Err("manifest 属性范围无效".into());
                }
                let mut attributes = Vec::with_capacity(count);
                let mut keys = BTreeSet::new();
                for index in 0..count {
                    let offset = start + index * attr_size;
                    let ns = u32_at(chunk, offset)?;
                    let namespace_ref = if ns == u32::MAX {
                        ""
                    } else {
                        pool_string(strings, ns)?
                    };
                    let name_ref = pool_string(strings, u32_at(chunk, offset + 4)?)?;
                    if !keys.insert((namespace_ref, name_ref)) {
                        return Err("manifest 包含重复属性".into());
                    }
                    let namespace = budget.copy(namespace_ref)?;
                    let attr_name = budget.copy(name_ref)?;
                    let raw = u32_at(chunk, offset + 8)?;
                    if u16_at(chunk, offset + 12)? < 8 {
                        return Err("manifest typed value 无效".into());
                    }
                    let value_type = chunk[offset + 15];
                    let value = u32_at(chunk, offset + 16)?;
                    let text = if value_type == 3 {
                        Some(budget.copy(pool_string(strings, value)?)?)
                    } else if raw != u32::MAX {
                        Some(budget.copy(pool_string(strings, raw)?)?)
                    } else if value_type == 1 {
                        budget.reserve(11)?;
                        Some(format!("@0x{value:08x}"))
                    } else {
                        None
                    };
                    attributes.push(Attribute {
                        namespace,
                        name: attr_name,
                        text,
                        integer: if (0x10..=0x1f).contains(&value_type) {
                            Some(value)
                        } else {
                            None
                        },
                    });
                }
                if stack.is_empty() {
                    if manifest.is_some() || name != "manifest" || !namespace.is_empty() {
                        return Err("manifest 根节点无效或重复".into());
                    }
                    let package = attributes
                        .iter()
                        .find(|a| a.namespace.is_empty() && a.name == "package")
                        .and_then(|a| a.text.as_deref())
                        .ok_or("manifest 缺少包名")?;
                    let package = budget.copy(package)?;
                    let code = numeric_attr(&attributes, "versionCode")?
                        .ok_or("manifest 缺少 versionCode")?;
                    let major = numeric_attr(&attributes, "versionCodeMajor")?.unwrap_or(0);
                    manifest = Some(Manifest {
                        package,
                        version_name: budget.copy(
                            attributes
                                .iter()
                                .find(|a| a.namespace == ANDROID_NS && a.name == "versionName")
                                .and_then(|a| a.text.as_deref())
                                .unwrap_or_default(),
                        )?,
                        version_code: ((major as u64) << 32) | code as u64,
                        min_sdk: 1,
                        target_sdk: None,
                        test_only: false,
                        split: attributes.iter().any(|a| {
                            a.namespace.is_empty()
                                && a.name == "split"
                                && a.text.as_deref().is_some_and(|s| !s.is_empty())
                        }),
                    });
                } else if stack.len() == 1 && name == "application" && namespace.is_empty() {
                    if seen_application {
                        return Err("manifest 包含重复 application".into());
                    }
                    seen_application = true;
                    if let Some(attr) = attributes
                        .iter()
                        .find(|attr| attr.namespace == ANDROID_NS && attr.name == "testOnly")
                    {
                        let entry = manifest.as_mut().ok_or("manifest 根节点不存在")?;
                        entry.test_only = match attr.integer {
                            Some(0) => false,
                            Some(1 | u32::MAX) => true,
                            Some(_) => return Err("APK testOnly 布尔值无效".into()),
                            None => manifest_boolean(attr.text.as_deref().unwrap_or_default())?,
                        };
                    }
                } else if stack.len() == 1 && name == "uses-sdk" && namespace.is_empty() {
                    if seen_sdk {
                        return Err("manifest 包含重复 uses-sdk".into());
                    }
                    seen_sdk = true;
                    let entry = manifest.as_mut().ok_or("manifest 根节点不存在")?;
                    entry.min_sdk = numeric_attr(&attributes, "minSdkVersion")?.unwrap_or(1);
                    entry.target_sdk = numeric_attr(&attributes, "targetSdkVersion")?;
                }
                stack.push((namespace, name));
            }
            0x0103 => {
                let strings = pool.as_ref().ok_or("manifest 缺少字符串池")?;
                if header < 16 {
                    return Err("manifest end element header 无效".into());
                }
                let ns = u32_at(chunk, header)?;
                let namespace = if ns == u32::MAX {
                    ""
                } else {
                    pool_string(strings, ns)?
                };
                let name = pool_string(strings, u32_at(chunk, header + 4)?)?;
                if stack
                    .pop()
                    .as_ref()
                    .map(|(ns, tag)| (ns.as_str(), tag.as_str()))
                    != Some((namespace, name))
                {
                    return Err("manifest 节点未正确闭合".into());
                }
            }
            _ => {}
        }
        pos += size;
    }
    if !stack.is_empty() {
        return Err("manifest 节点未闭合".into());
    }
    manifest.ok_or_else(|| "manifest 缺少根节点".into())
}

#[cfg(test)]
mod tests {
    use super::super::PLAYER_PACKAGE;
    use super::*;

    fn put16(bytes: &mut Vec<u8>, value: u16) {
        bytes.extend(value.to_le_bytes());
    }
    fn put32(bytes: &mut Vec<u8>, value: u32) {
        bytes.extend(value.to_le_bytes());
    }
    fn chunk(kind: u16, header: u16, body: Vec<u8>) -> Vec<u8> {
        let mut bytes = vec![];
        put16(&mut bytes, kind);
        put16(&mut bytes, header);
        put32(&mut bytes, (8 + body.len()) as u32);
        bytes.extend(body);
        bytes
    }
    fn fixture_pool(strings: &[&str], utf8: bool) -> Vec<u8> {
        let mut data = vec![];
        let mut offsets = vec![];
        for text in strings {
            offsets.push(data.len() as u32);
            if utf8 {
                assert!(text.len() < 128);
                data.push(text.encode_utf16().count() as u8);
                data.push(text.len() as u8);
                data.extend(text.as_bytes());
                data.push(0);
            } else {
                put16(&mut data, text.encode_utf16().count() as u16);
                for unit in text.encode_utf16() {
                    put16(&mut data, unit);
                }
                put16(&mut data, 0);
            }
        }
        while data.len() % 4 != 0 {
            data.push(0);
        }
        let mut body = vec![];
        put32(&mut body, strings.len() as u32);
        put32(&mut body, 0);
        put32(&mut body, if utf8 { 0x100 } else { 0 });
        put32(&mut body, (28 + strings.len() * 4) as u32);
        put32(&mut body, 0);
        for offset in offsets {
            put32(&mut body, offset);
        }
        body.extend(data);
        chunk(1, 28, body)
    }
    fn element(tag: u32, ns: u32, attrs: &[(u32, u32, u8, u32)], end: bool) -> Vec<u8> {
        let mut body = vec![];
        put32(&mut body, 1);
        put32(&mut body, u32::MAX);
        put32(&mut body, ns);
        put32(&mut body, tag);
        if !end {
            put16(&mut body, 20);
            put16(&mut body, 20);
            put16(&mut body, attrs.len() as u16);
            for _ in 0..3 {
                put16(&mut body, 0);
            }
            for &(namespace, name, typ, value) in attrs {
                put32(&mut body, namespace);
                put32(&mut body, name);
                put32(&mut body, u32::MAX);
                put16(&mut body, 8);
                body.push(0);
                body.push(typ);
                put32(&mut body, value);
            }
        }
        chunk(if end { 0x103 } else { 0x102 }, 16, body)
    }
    fn binary_manifest(utf8: bool, root_ns: u32) -> Vec<u8> {
        let strings = [
            "manifest",
            "package",
            PLAYER_PACKAGE,
            ANDROID_NS,
            "versionCode",
            "versionName",
            "2.0测试",
            "uses-sdk",
            "minSdkVersion",
            "targetSdkVersion",
            "versionCodeMajor",
            "application",
            "testOnly",
        ];
        let mut body = fixture_pool(&strings, utf8);
        body.extend(element(
            0,
            root_ns,
            &[
                (u32::MAX, 1, 3, 2),
                (3, 4, 0x10, 1082),
                (3, 5, 3, 6),
                (3, 10, 0x10, 2),
            ],
            false,
        ));
        body.extend(element(
            7,
            u32::MAX,
            &[(3, 8, 0x10, 23), (3, 9, 0x10, 35)],
            false,
        ));
        body.extend(element(7, u32::MAX, &[], true));
        body.extend(element(11, u32::MAX, &[(3, 12, 0x12, u32::MAX)], false));
        body.extend(element(11, u32::MAX, &[], true));
        body.extend(element(0, root_ns, &[], true));
        chunk(3, 8, body)
    }
    #[test]
    fn binary_manifest_utf8_and_utf16_support_typed_attributes_and_major_code() {
        for utf8 in [true, false] {
            let bytes = binary_manifest(utf8, u32::MAX);
            let result = parse_manifest(&bytes).unwrap();
            assert_eq!(result.package, PLAYER_PACKAGE);
            assert_eq!(result.version_name, "2.0测试");
            assert_eq!(result.version_code, (2u64 << 32) | 1082);
            assert_eq!(result.min_sdk, 23);
            assert_eq!(result.target_sdk, Some(35));
            assert!(result.test_only);
        }
    }
    #[test]
    fn binary_manifest_rejects_namespaced_root_bad_pool_index_and_truncation() {
        assert!(parse_manifest(&binary_manifest(true, 3)).is_err());
        let mut bytes = binary_manifest(true, u32::MAX);
        bytes[36..40].copy_from_slice(&u32::MAX.to_le_bytes());
        assert!(parse_manifest(&bytes).is_err());
        let bytes = binary_manifest(false, u32::MAX);
        for length in 0..bytes.len() {
            assert!(
                parse_manifest(&bytes[..length]).is_err(),
                "accepted truncated bytes {length}"
            );
        }
    }

    #[test]
    fn repeated_pool_references_are_charged_before_owned_copies() {
        // Exercise the actual parser with a tiny budget: the malicious fixture
        // stays below 2 KiB and never allocates the production 16 MiB limit.
        let repeated = "x".repeat(96);
        let strings = [
            "manifest",
            "package",
            PLAYER_PACKAGE,
            ANDROID_NS,
            "versionCode",
            "child",
            "value",
            &repeated,
        ];
        for mode in [
            "element name",
            "element namespace",
            "attribute namespace",
            "attribute name",
            "attribute text",
        ] {
            let mut body = fixture_pool(&strings, true);
            body.extend(element(
                0,
                u32::MAX,
                &[(u32::MAX, 1, 3, 2), (3, 4, 0x10, 1082)],
                false,
            ));
            for _ in 0..8 {
                let tag = if mode == "element name" { 7 } else { 5 };
                let ns = if mode == "element namespace" {
                    7
                } else {
                    u32::MAX
                };
                let attrs = match mode {
                    "attribute namespace" => vec![(7, 6, 0x10, 1)],
                    "attribute name" => vec![(u32::MAX, 7, 0x10, 1)],
                    "attribute text" => vec![(u32::MAX, 6, 3, 7)],
                    _ => vec![],
                };
                body.extend(element(tag, ns, &attrs, false));
                body.extend(element(tag, ns, &[], true));
            }
            body.extend(element(0, u32::MAX, &[], true));
            let bytes = chunk(3, 8, body);
            assert!(bytes.len() < 2048);
            assert!(parse_binary_manifest(&bytes).is_ok(), "{mode}");
            let error = parse_binary_manifest_with_budget(&bytes, XmlCloneBudget(512)).unwrap_err();
            assert!(error.contains("字符串复制总量"), "{mode}: {error}");
        }
        let mut budget = XmlCloneBudget(3);
        assert!(budget.copy("four").is_err());
        assert_eq!(budget.0, 3);
        assert_eq!(budget.copy("one").unwrap(), "one");
        assert_eq!(budget.0, 0);
    }

    #[test]
    fn binary_manifest_limits_depth_and_attributes_before_reserving_collections() {
        let strings = [
            "manifest",
            "package",
            PLAYER_PACKAGE,
            ANDROID_NS,
            "versionCode",
            "child",
        ];
        let mut body = fixture_pool(&strings, true);
        body.extend(element(
            0,
            u32::MAX,
            &[(u32::MAX, 1, 3, 2), (3, 4, 0x10, 1082)],
            false,
        ));
        for _ in 0..MAX_XML_DEPTH {
            body.extend(element(5, u32::MAX, &[], false));
        }
        let error = parse_binary_manifest(&chunk(3, 8, body)).unwrap_err();
        assert!(error.contains("嵌套过深"));

        let mut body = fixture_pool(&strings, true);
        // Repeated attribute names would fail too, but the count must be
        // rejected first, before creating the attribute Vec or copying names.
        let attrs = vec![(u32::MAX, 1, 3, 2); MAX_XML_ELEMENT_ATTRIBUTES + 1];
        body.extend(element(0, u32::MAX, &attrs, false));
        let error = parse_binary_manifest(&chunk(3, 8, body)).unwrap_err();
        assert!(error.contains("属性条目过多"));
    }
}
