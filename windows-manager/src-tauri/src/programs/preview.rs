//! Read-only playback frames stay in memory. The UI cannot choose a file, URL or image format.
use super::{screen, transport, vault::Access};
use crate::model::DeviceConfig;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{io::Read, net::SocketAddr, sync::Mutex};

const MAX_BYTES: usize = 1024 * 1024;
const MAX_EDGE: u32 = 960;
static CAPTURE: Mutex<()> = Mutex::new(());

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum DisplayState {
    Showing,
    Paused,
    Loading,
    Blank,
    Idle,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct VideoProgress {
    position_ms: u32,
    duration_ms: u32,
    playing: bool,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Frame {
    captured_at: u64,
    width: u32,
    height: u32,
    state: DisplayState,
    missing_layers: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    video: Option<VideoProgress>,
    #[serde(skip_serializing)]
    size: usize,
}

fn invalid() -> String {
    "播放器返回的预览数据无效，请刷新或升级播放器后重试".into()
}

impl Frame {
    fn validate(&self) -> Result<(), String> {
        if !(1..=MAX_BYTES).contains(&self.size)
            || !(1..=32768).contains(&self.width)
            || !(1..=32768).contains(&self.height)
            || !(1..=253_402_300_799_999).contains(&self.captured_at)
            || self.missing_layers > 4096
            || self
                .video
                .as_ref()
                .is_some_and(|v| v.position_ms > i32::MAX as u32 || v.duration_ms > i32::MAX as u32)
        {
            return Err(invalid());
        }
        Ok(())
    }
}

/// Read JPEG frame dimensions before the browser decoder sees the bounded data.
/// The player's encoder emits baseline JPEG. Progressive frames are also accepted.
fn jpeg_dimensions(bytes: &[u8]) -> Result<(u32, u32), String> {
    if !bytes.starts_with(&[0xff, 0xd8]) || !bytes.ends_with(&[0xff, 0xd9]) {
        return Err(invalid());
    }
    let mut cursor = 2usize;
    while cursor < bytes.len() {
        if bytes[cursor] != 0xff {
            return Err(invalid());
        }
        while bytes.get(cursor) == Some(&0xff) {
            cursor += 1;
        }
        let marker = *bytes.get(cursor).ok_or_else(invalid)?;
        cursor += 1;
        if marker == 0xda || marker == 0xd9 || marker == 0 || marker == 0xd8 {
            return Err(invalid());
        }
        if marker == 0x01 || (0xd0..=0xd7).contains(&marker) {
            continue;
        }
        let size_bytes = bytes.get(cursor..cursor + 2).ok_or_else(invalid)?;
        let length = u16::from_be_bytes([size_bytes[0], size_bytes[1]]) as usize;
        let segment = bytes.get(cursor..cursor + length).ok_or_else(invalid)?;
        if length < 2 {
            return Err(invalid());
        }
        if marker == 0xc0 || marker == 0xc2 {
            if length < 8 || segment[2] != 8 {
                return Err(invalid());
            }
            let components = segment[7] as usize;
            if !(1..=4).contains(&components) || length != 8 + 3 * components {
                return Err(invalid());
            }
            let height = u16::from_be_bytes([segment[3], segment[4]]) as u32;
            let width = u16::from_be_bytes([segment[5], segment[6]]) as u32;
            if width == 0 || height == 0 || width.max(height) > MAX_EDGE {
                return Err(invalid());
            }
            return Ok((width, height));
        }
        cursor += length;
    }
    Err(invalid())
}

struct ValidatedFrame {
    metadata: Value,
    jpeg: zeroize::Zeroizing<Vec<u8>>,
}

fn read_frame(stream: &mut impl Read, header: Value) -> Result<ValidatedFrame, String> {
    let frame: Frame = serde_json::from_value(header).map_err(|_| invalid())?;
    frame.validate()?;
    let mut bytes = zeroize::Zeroizing::new(vec![0; frame.size]);
    stream.read_exact(&mut bytes).map_err(|_| {
        "画面接收中断，请检查网络后重新刷新。上一次画面无法代表当前播放状态".to_string()
    })?;
    let (width, height) = jpeg_dimensions(&bytes)?;
    let source_edge = frame.width.max(frame.height) as f64;
    let scale = (MAX_EDGE as f64 / source_edge).min(1.0);
    let expected = |edge: u32| (edge as f64 * scale).round().max(1.0) as u32;
    if width.abs_diff(expected(frame.width)) > 1 || height.abs_diff(expected(frame.height)) > 1 {
        return Err(invalid());
    }
    let mut reply = serde_json::to_value(frame).map_err(|_| invalid())?;
    reply["source"] = json!("application");
    Ok(ValidatedFrame {
        metadata: reply,
        jpeg: bytes,
    })
}

fn display_frame(frame: ValidatedFrame, capture: Result<screen::Screen, screen::Error>) -> Value {
    let mut preview = frame.metadata;
    match capture {
        Ok(screen) => {
            // Playback state/progress came from TLS shortly before this display
            // capture. Keep both timestamps instead of implying one atomic sample.
            preview["playbackCapturedAt"] = preview["capturedAt"].clone();
            preview["capturedAt"] = json!(screen.captured_at);
            preview["width"] = json!(screen.width);
            preview["height"] = json!(screen.height);
            preview["dataUrl"] = json!(screen.data_url);
            preview["source"] = json!("screen");
        }
        Err(error) => {
            preview["screenError"] = json!(error.message());
            preview["dataUrl"] = Value::String(format!(
                "data:image/jpeg;base64,{}",
                STANDARD.encode(&*frame.jpeg)
            ));
        }
    }
    json!({"preview": preview})
}

pub fn fetch(
    address: SocketAddr,
    access: &Access,
    config: Option<&DeviceConfig>,
    thumbnail: bool,
) -> Result<Value, String> {
    let _capture = CAPTURE.try_lock().map_err(|_| "正在获取画面，请稍后刷新")?;
    let (mut channel, header) = transport::preview(address, access, thumbnail)?;
    // Never reach ADB after any TLS authentication, metadata or image failure.
    let frame = read_frame(&mut channel, header)?;
    drop(channel);
    if thumbnail || config.is_none() {
        let mut preview = frame.metadata;
        preview["dataUrl"] = Value::String(format!(
            "data:image/jpeg;base64,{}",
            STANDARD.encode(&*frame.jpeg)
        ));
        return Ok(json!({"preview":preview}));
    }
    Ok(display_frame(frame, screen::capture(address, config)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    fn jpeg(width: u16, height: u16) -> Vec<u8> {
        let mut value = vec![0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8];
        value.extend(height.to_be_bytes());
        value.extend(width.to_be_bytes());
        value.extend([1, 1, 0x11, 0, 0xff, 0xd9]);
        value
    }

    fn header(size: usize) -> Value {
        json!({"ok":true,"size":size,"capturedAt":1800000000000u64,
            "width":1920,"height":1080,"state":"showing","missingLayers":0,
            "video":{"positionMs":1200,"durationMs":5000,"playing":true}})
    }

    #[test]
    fn preview_is_bounded_and_exposes_only_expected_metadata() {
        let bytes = jpeg(960, 540);
        let mut metadata = header(bytes.len());
        metadata["unexpectedPath"] = json!("private fixture path");
        let frame = read_frame(&mut Cursor::new(&bytes), metadata).unwrap();
        assert!(frame.metadata.get("dataUrl").is_none());
        let reply = display_frame(frame, Err(screen::Error::Unconfigured));
        assert_eq!(reply["preview"]["video"]["positionMs"], 1200);
        assert_eq!(reply["preview"]["state"], "showing");
        assert_eq!(reply["preview"]["source"], "application");
        assert!(reply["preview"].get("size").is_none());
        assert!(reply["preview"].get("unexpectedPath").is_none());
        assert_eq!(
            reply["preview"]["dataUrl"],
            format!("data:image/jpeg;base64,{}", STANDARD.encode(&bytes))
        );
    }

    #[test]
    fn preview_rejects_invalid_metadata_before_reading_image() {
        for (field, value) in [
            ("size", json!(MAX_BYTES + 1)),
            ("size", json!(0)),
            ("size", json!(-1)),
            ("width", json!(0)),
            ("height", json!(32769)),
            ("state", json!("unknown")),
            ("capturedAt", json!(0)),
            ("missingLayers", json!(4097)),
            ("video", json!({"positionMs":-1})),
        ] {
            let mut metadata = header(100);
            metadata[field] = value;
            assert!(
                read_frame(&mut Cursor::new([]), metadata).is_err(),
                "{field}"
            );
        }
    }

    #[test]
    fn preview_rejects_truncation_wrong_mime_and_excessive_decoded_size() {
        let valid = jpeg(960, 540);
        assert!(read_frame(&mut Cursor::new(&valid[..10]), header(valid.len())).is_err());
        for bytes in [
            b"<svg onload='alert(1)'>".to_vec(),
            jpeg(961, 540),
            jpeg(0, 540),
            jpeg(960, 960),
            vec![0xff, 0xd8, 0xff, 0xe0, 0, 0, 0xff, 0xd9],
            vec![0xff, 0xd8, 0xff, 0xe0, 0xff, 0xff, 0xff, 0xd9],
        ] {
            assert!(read_frame(&mut Cursor::new(&bytes), header(bytes.len())).is_err());
        }
    }

    #[test]
    fn preview_accepts_portrait_and_small_images() {
        for (width, height, encoded_width, encoded_height) in [
            (1080, 1920, 540, 960),
            (240, 320, 240, 320),
            (1, 2000, 1, 960),
        ] {
            let bytes = jpeg(encoded_width, encoded_height);
            let mut metadata = header(bytes.len());
            metadata["width"] = json!(width);
            metadata["height"] = json!(height);
            metadata["video"] = Value::Null;
            metadata["state"] = json!("idle");
            assert!(read_frame(&mut Cursor::new(bytes), metadata).is_ok());
        }
    }

    #[test]
    fn screen_success_keeps_authenticated_playback_state_and_timestamp() {
        let bytes = jpeg(960, 540);
        let frame = read_frame(&mut Cursor::new(&bytes), header(bytes.len())).unwrap();
        assert!(frame.metadata.get("dataUrl").is_none());
        let reply = display_frame(
            frame,
            Ok(screen::Screen {
                data_url: "data:image/png;base64,fixture".into(),
                width: 1080,
                height: 1920,
                captured_at: 1800000000100,
            }),
        );
        assert_eq!(reply["preview"]["source"], "screen");
        assert_eq!(reply["preview"]["width"], 1080);
        assert_eq!(reply["preview"]["height"], 1920);
        assert_eq!(reply["preview"]["capturedAt"], 1800000000100u64);
        assert_eq!(reply["preview"]["playbackCapturedAt"], 1800000000000u64);
        assert_eq!(reply["preview"]["video"]["positionMs"], 1200);
        assert_eq!(reply["preview"]["state"], "showing");
        assert!(reply["preview"].get("screenError").is_none());
    }

    #[test]
    fn screen_failure_preserves_the_original_application_frame() {
        let bytes = jpeg(960, 540);
        for error in [
            screen::Error::Unconfigured,
            screen::Error::HostMismatch,
            screen::Error::Unavailable,
            screen::Error::Timeout,
            screen::Error::Limit,
            screen::Error::Invalid,
        ] {
            let frame = read_frame(&mut Cursor::new(&bytes), header(bytes.len())).unwrap();
            let mut original = frame.metadata.clone();
            original["dataUrl"] = json!(format!(
                "data:image/jpeg;base64,{}",
                STANDARD.encode(&bytes)
            ));
            let mut reply = display_frame(frame, Err(error));
            let message = reply["preview"]
                .as_object_mut()
                .unwrap()
                .remove("screenError")
                .unwrap();
            assert!(!message.as_str().unwrap().is_empty());
            assert_eq!(reply["preview"], original);
        }
    }
}
