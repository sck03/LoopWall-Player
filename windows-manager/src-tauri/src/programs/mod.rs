//! The device API is deliberately typed. It never exposes arbitrary requests or player paths to the UI.
mod package;
#[cfg(test)]
mod tests;
mod transport;
mod vault;

use crate::{
    device,
    model::{DeviceConfig, Project},
};
use ring::rand::{SecureRandom, SystemRandom};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    net::SocketAddr,
    path::{Path, PathBuf},
    time::Duration,
};
use vault::Access;

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", deny_unknown_fields)]
pub enum Action {
    Profiles,
    Probe,
    Pair {
        fingerprint: String,
        code: String,
    },
    Provision {
        config: DeviceConfig,
        replace: bool,
    },
    Login {
        fingerprint: String,
        password: String,
        remember: bool,
    },
    Forget {
        permanent: bool,
    },
    List,
    Invite,
    SetPassword {
        password: String,
    },
    DisablePassword,
    Play {
        id: String,
        until: u64,
    },
    CancelReturn,
    Remove {
        id: String,
        purge: bool,
    },
    Restore {
        id: String,
    },
    Files {
        id: String,
    },
    Download {
        id: String,
        item: package::Item,
        destination: PathBuf,
    },
    Upload {
        project: Box<Project>,
    },
}

fn enroll(
    root: &Path,
    address: SocketAddr,
    config: DeviceConfig,
    replace: bool,
) -> Result<Access, String> {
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
    let mut random = zeroize::Zeroizing::new([0; 32]);
    SystemRandom::new()
        .fill(&mut *random)
        .map_err(|_| "无法生成本机管理凭据")?;
    let mut access = Access::new(String::new(), transport::hex(&*random), false);
    let digest = access.digest();
    let port = format!("port:i:{}", address.port());
    let replace = format!("replace:b:{replace}");
    let result = device::run(
        &config,
        &[
            "shell",
            "content",
            "call",
            "--uri",
            "content://com.sagiadinos.garlic.player.management",
            "--method",
            "provision",
            "--arg",
            &digest,
            "--extra",
            &port,
            "--extra",
            &replace,
        ],
        Duration::from_secs(30),
        true,
    )?;
    let answer = String::from_utf8_lossy(&result);
    let value = answer
        .split_once("loopwall=")
        .and_then(|(_, s)| s.split(['}', ',', ']']).next())
        .unwrap_or("")
        .trim();
    match value {
        "paired" => return Err("该播放器已有主管理器。请先用已保存的授权登录，或由主管理器生成转移码。确认需要替换时可选择重新授权".into()),
        "not_running" => return Err("请先启动广告机上的 LoopWall 播放器".into()),
        "unavailable" => return Err("无法启用管理端口，请检查设备存储、证书和端口占用".into()),
        _ if value.starts_with("port_") => return Err(format!("请将管理端口改为设备当前端口 {}", &value[5..])),
        _ if !transport::valid_hex(value) => return Err("未收到播放器确认。请检查 ADB 授权、播放器版本和运行状态".into()),
        _ => {}
    }
    // Persist the pin learned over the authorized connection even if the LAN is temporarily offline.
    access.fingerprint = value.to_owned();
    vault::store(root, address, &access, true)?;
    Ok(access)
}

pub fn manage(
    root: &Path,
    endpoint: &str,
    action: Action,
    progress: impl Fn(String),
) -> Result<Value, String> {
    if matches!(action, Action::Profiles) {
        return Ok(json!({"addresses":vault::addresses(root)}));
    }
    let address = transport::endpoint(endpoint)?;
    let list = json!({"op":"list"});
    let remembered;
    let access = match action {
        Action::Profiles => unreachable!(),
        Action::Probe => {
            let fingerprint = transport::probe(address)?;
            if vault::pinned(root, address).is_some_and(|known| known != fingerprint) {
                return Err("该地址的播放器证书发生变化，未发送任何凭据。请核实设备身份，再移除旧授权或通过已授权 ADB 开通".into());
            }
            return Ok(json!({"fingerprint":fingerprint}));
        }
        Action::Forget { permanent } => {
            vault::forget(root, address, permanent)?;
            return Ok(json!({"addresses":vault::addresses(root)}));
        }
        Action::Provision { config, replace } => {
            let access = enroll(root, address, config, replace)?;
            remembered = true;
            access
        }
        Action::Pair { fingerprint, code } => {
            vault::check_pin(root, address, &fingerprint)?;
            let access = transport::pair(address, fingerprint, &code)?;
            remembered = vault::store(root, address, &access, true)?;
            access
        }
        Action::Login {
            fingerprint,
            password,
            remember,
        } => {
            vault::check_pin(root, address, &fingerprint)?;
            let access = Access::by_password(fingerprint, password)?;
            let mut reply = transport::request(address, &access, list)?;
            reply["remembered"] = json!(vault::store(root, address, &access, remember)?);
            reply["fingerprint"] = json!(access.fingerprint);
            return Ok(reply);
        }
        operation => {
            let access = vault::get(root, address)?;
            let request = match operation {
                Action::List => list,
                Action::Invite => json!({"op":"invite"}),
                Action::SetPassword { password } => {
                    let digest = Access::by_password(access.fingerprint.clone(), password)?.digest();
                    json!({"op":"setPassword","digest":digest})
                }
                Action::DisablePassword => json!({"op":"disablePassword"}),
                Action::Play { id, until } => json!({"op":"play","id":id,"until":until}),
                Action::CancelReturn => json!({"op":"cancelReturn"}),
                Action::Remove { id, purge } => json!({"op":"remove","id":id,"purge":purge}),
                Action::Restore { id } => json!({"op":"restore","id":id}),
                Action::Files { id } => json!({"op":"files","id":id}),
                Action::Download {
                    id,
                    item,
                    destination,
                } => return package::download(address, &access, id, item, destination, &progress),
                Action::Upload { project } => {
                    return package::upload(address, &access, *project, &progress)
                }
                _ => unreachable!(),
            };
            let mut reply = transport::request(address, &access, request)?;
            reply["fingerprint"] = json!(access.fingerprint);
            return Ok(reply);
        }
    };
    let mut reply = transport::request(address, &access, list)
        .map_err(|error| format!("授权已保存，尚未读到节目库。请用已保存授权重连。{error}"))?;
    reply["remembered"] = json!(remembered);
    reply["fingerprint"] = json!(access.fingerprint);
    Ok(reply)
}
