//! The device API is deliberately typed. It never exposes arbitrary requests or player paths to the UI.
mod enrollment;
mod package;
mod preview;
mod screen;
#[cfg(test)]
mod tests;
mod transport;
mod vault;

use crate::model::{DeviceConfig, Project};
use serde::Deserialize;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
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
    Preview {
        #[serde(default)]
        config: Option<DeviceConfig>,
        #[serde(default)]
        thumbnail: bool,
    },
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
    Check {
        project: Box<Project>,
        directory: String,
    },
    Upload {
        project: Box<Project>,
    },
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
    if let Action::Check { project, directory } = action {
        return package::check(*project, &directory, &progress);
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
            return enrollment::provision(root, address, config, replace)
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
                Action::Preview { config, thumbnail } => {
                    return preview::fetch(address, &access, config.as_ref(), thumbnail)
                }
                Action::Invite => json!({"op":"invite"}),
                Action::SetPassword { password } => {
                    let digest =
                        Access::by_password(access.fingerprint.clone(), password)?.digest();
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
