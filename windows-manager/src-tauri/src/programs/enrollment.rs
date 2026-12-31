//! Enrollment is restricted to an authorized ADB connection. LAN probes cannot change a pin.
use super::{
    transport,
    vault::{self, Access},
};
use crate::{device, model::DeviceConfig};
use ring::rand::{SecureRandom, SystemRandom};
use serde_json::{json, Value};
use std::{net::SocketAddr, path::Path, time::Duration};

pub(super) fn provision(
    root: &Path,
    address: SocketAddr,
    config: DeviceConfig,
    replace: bool,
) -> Result<Value, String> {
    let existing = if !replace && vault::pinned(root, address).is_some() {
        let access = vault::get(root, address)?;
        if access.password {
            return Err("固定密码不能核对主管理授权。请使用原主管理电脑或一次性配对码".into());
        }
        Some(access)
    } else {
        None
    };
    if let Ok(adb) = config.address.parse::<SocketAddr>() {
        if adb.ip() != address.ip() {
            return Err("ADB 地址与管理地址必须是同一台广告机".into());
        }
    }
    if config.address.contains(':') {
        device::run(
            &config,
            &["connect", &config.address],
            Duration::from_secs(15),
            false,
        )?;
    }
    if let Some(mut access) = existing {
        access.fingerprint = call(&config, address, "confirm", &access.fingerprint, false)?;
        // Validate the new pin and existing credential together before persisting any change.
        let reply = transport::request(address, &access, json!({"op":"list"}))
            .map_err(|e| format!("无法验证原管理授权，保留原记录。{e}"))?;
        vault::store(root, address, &access, true)?;
        return Ok(connected(reply, &access));
    }

    let mut random = zeroize::Zeroizing::new([0; 32]);
    SystemRandom::new()
        .fill(&mut *random)
        .map_err(|_| "无法生成本机管理凭据")?;
    let mut access = Access::new(String::new(), transport::hex(&*random), false);
    access.fingerprint = call(&config, address, "provision", &access.digest(), replace)?;
    // After a new grant this computer is the only holder, even if LAN is temporarily offline.
    vault::store(root, address, &access, true)?;
    let reply = transport::request(address, &access, json!({"op":"list"}))
        .map_err(|e| format!("授权已保存，尚未读到节目库。请用已保存授权重连。{e}"))?;
    Ok(connected(reply, &access))
}

fn connected(mut reply: Value, access: &Access) -> Value {
    reply["remembered"] = json!(true);
    reply["fingerprint"] = json!(access.fingerprint);
    reply
}

fn call(
    config: &DeviceConfig,
    address: SocketAddr,
    method: &str,
    digest: &str,
    replace: bool,
) -> Result<String, String> {
    if !transport::valid_hex(digest) {
        return Err("设备指纹或授权摘要无效".into());
    }
    let port = format!("port:i:{}", address.port());
    let replace = format!("replace:b:{replace}");
    let result = device::run(
        config,
        &[
            "shell",
            "content",
            "call",
            "--uri",
            "content://com.sagiadinos.garlic.player.management",
            "--method",
            method,
            "--arg",
            digest,
            "--extra",
            &port,
            "--extra",
            &replace,
        ],
        Duration::from_secs(30),
        true,
    )?;
    parse(&String::from_utf8_lossy(&result))
}

fn parse(answer: &str) -> Result<String, String> {
    let value = answer
        .split_once("loopwall=")
        .and_then(|(_, s)| s.split(['}', ',', ']']).next())
        .unwrap_or("")
        .trim();
    match value {
        "inactive" => Err("管理端口未开启或主管理授权已撤销，请检查播放器设置".into()),
        "mismatch" => Err("与保存的设备指纹不符，已保留原授权。请核对广告机身份".into()),
        "paired" => Err("该播放器已有主管理器。请先用已保存的授权登录，或由主管理器生成转移码。确认需要替换时可选择重新授权".into()),
        "not_running" => Err("请先启动广告机上的 LoopWall 播放器".into()),
        "unavailable" => Err("无法启用管理端口，请检查设备存储、证书和端口占用".into()),
        _ if value.starts_with("port_") => Err(format!("请将管理端口改为设备当前端口 {}", &value[5..])),
        _ if !transport::valid_hex(value) => Err("未收到播放器确认。请检查 ADB 授权、播放器版本和运行状态".into()),
        _ => Ok(value.to_owned()),
    }
}

#[cfg(test)]
mod tests {
    use super::parse;

    #[test]
    fn accepts_only_an_explicit_complete_pin() {
        let pin = "a".repeat(64);
        assert_eq!(
            parse(&format!("Result: Bundle[{{loopwall={pin}}}]")).unwrap(),
            pin
        );
        for value in [
            "inactive",
            "mismatch",
            "paired",
            "not_running",
            "port_19876",
            "unavailable",
            "",
            "1234",
        ] {
            assert!(parse(&format!("Bundle[{{loopwall={value}}}]")).is_err());
        }
        assert!(parse(&pin).is_err());
    }
}
