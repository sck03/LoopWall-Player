//! Only opaque credentials go to disk. Restrict decryption to the signed-in Windows account.
use super::transport::{hex, valid_hex};
use ring::pbkdf2;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs,
    io::Write,
    net::SocketAddr,
    num::NonZeroU32,
    path::{Path, PathBuf},
    sync::{LazyLock, Mutex},
};
use uuid::Uuid;
use zeroize::Zeroizing;

#[derive(Clone)]
pub struct Access {
    pub fingerprint: String,
    pub token: Zeroizing<String>,
    pub password: bool,
}

impl Access {
    pub fn new(fingerprint: String, token: String, password: bool) -> Self {
        Self {
            fingerprint,
            token: Zeroizing::new(token),
            password,
        }
    }

    pub fn by_password(fingerprint: String, password: String) -> Result<Self, String> {
        let password = Zeroizing::new(password);
        if !(10..=128).contains(&password.chars().count()) || password.trim().chars().count() < 10 {
            return Err("管理密码应为 10 至 128 个字符".into());
        }
        if !valid_hex(&fingerprint) {
            return Err("设备指纹无效".into());
        }
        // Unique per installation. The device stores only SHA-256 of this derived secret.
        let salt = format!("LoopWall password v1/{fingerprint}");
        let mut derived = Zeroizing::new([0; 32]);
        pbkdf2::derive(
            pbkdf2::PBKDF2_HMAC_SHA256,
            NonZeroU32::new(600_000).unwrap(),
            salt.as_bytes(),
            password.as_bytes(),
            &mut *derived,
        );
        Ok(Self::new(fingerprint, hex(&*derived), true))
    }

    pub fn digest(&self) -> String {
        hex(&Sha256::digest(self.token.as_bytes()))
    }
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Profile {
    address: SocketAddr,
    fingerprint: String,
    password: bool,
    protected: Vec<u8>,
}

#[cfg(windows)]
fn protect(input: &[u8], encrypt: bool) -> Result<Zeroizing<Vec<u8>>, String> {
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::{
        Foundation::LocalFree,
        Security::Cryptography::{
            CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
        },
    };
    let mut output = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: null_mut(),
    };
    let data = CRYPT_INTEGER_BLOB {
        cbData: input.len().try_into().map_err(|_| "授权数据过长")?,
        pbData: input.as_ptr().cast_mut(),
    };
    // SAFETY: input lives throughout the synchronous DPAPI call. Success allocates
    // output with LocalAlloc, copied once and freed here, including for decryption.
    unsafe {
        let success = if encrypt {
            CryptProtectData(
                &data,
                null(),
                null(),
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        } else {
            CryptUnprotectData(
                &data,
                null_mut(),
                null(),
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        };
        if success == 0 || output.pbData.is_null() {
            return Err("此 Windows 用户无法读取或保存授权，请重新登录或配对".into());
        }
        let bytes = std::slice::from_raw_parts_mut(output.pbData, output.cbData as usize);
        let result = Zeroizing::new(bytes.to_vec());
        zeroize::Zeroize::zeroize(bytes);
        LocalFree(output.pbData.cast());
        Ok(result)
    }
}

#[cfg(not(windows))]
fn protect(_: &[u8], _: bool) -> Result<Zeroizing<Vec<u8>>, String> {
    Err("记住管理授权需要 Windows 用户数据保护服务".into())
}

#[cfg(windows)]
fn replace(temp: &Path, target: &Path) -> std::io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::{
        MoveFileExW, MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH,
    };
    let wide = |path: &Path| {
        path.as_os_str()
            .encode_wide()
            .chain(Some(0))
            .collect::<Vec<_>>()
    };
    let from = wide(temp);
    let to = wide(target);
    // SAFETY: both strings are NUL-terminated and live for the duration of MoveFileExW.
    if unsafe {
        MoveFileExW(
            from.as_ptr(),
            to.as_ptr(),
            MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
        )
    } == 0
    {
        return Err(std::io::Error::last_os_error());
    }
    Ok(())
}

#[cfg(not(windows))]
fn replace(temp: &Path, target: &Path) -> std::io::Result<()> {
    fs::rename(temp, target)
}

static SESSIONS: LazyLock<Mutex<HashMap<PathBuf, Access>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

fn path(root: &Path, address: SocketAddr) -> PathBuf {
    root.join(format!(
        "{}.json",
        hex(&Sha256::digest(address.to_string().as_bytes()))
    ))
}

fn profile(path: &Path) -> Option<Profile> {
    if fs::metadata(path).ok()?.len() > 16384 {
        return None;
    }
    serde_json::from_slice(&fs::read(path).ok()?).ok()
}

pub fn pinned(root: &Path, address: SocketAddr) -> Option<String> {
    let file = path(root, address);
    let saved = profile(&file)
        .filter(|p| p.address == address)
        .map(|p| p.fingerprint);
    saved.or_else(|| {
        SESSIONS
            .lock()
            .ok()?
            .get(&file)
            .map(|p| p.fingerprint.clone())
    })
}

pub fn check_pin(root: &Path, address: SocketAddr, provided: &str) -> Result<(), String> {
    if pinned(root, address).is_some_and(|known| known != provided) {
        return Err("保存的设备指纹不符，请先核实设备身份".into());
    }
    Ok(())
}

pub fn addresses(root: &Path) -> Vec<SocketAddr> {
    let mut list: Vec<_> = fs::read_dir(root)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| {
            let profile = profile(&entry.path())?;
            let time = entry.metadata().ok()?.modified().ok()?;
            (path(root, profile.address) == entry.path()).then_some((time, profile.address))
        })
        .collect();
    list.sort_by_key(|entry| std::cmp::Reverse(entry.0));
    list.into_iter().map(|(_, address)| address).collect()
}

pub fn store(
    root: &Path,
    address: SocketAddr,
    access: &Access,
    remember: bool,
) -> Result<bool, String> {
    let file = path(root, address);
    let mut sessions = SESSIONS.lock().map_err(|_| "管理会话不可用")?;
    // A temporary password login must not overwrite a primary manager's credentials.
    if !remember
        || access.password
            && profile(&file).is_some_and(|v| !v.password && v.fingerprint == access.fingerprint)
    {
        sessions.insert(file, access.clone());
        return Ok(false);
    }
    fs::create_dir_all(root).map_err(|e| format!("无法创建管理数据目录。{e}"))?;
    let entry = Profile {
        address,
        fingerprint: access.fingerprint.clone(),
        password: access.password,
        protected: protect(access.token.as_bytes(), true)?.to_vec(),
    };
    let bytes = serde_json::to_vec(&entry).map_err(|e| e.to_string())?;
    let temp = root.join(format!("{}.tmp", Uuid::new_v4()));
    let write = || -> std::io::Result<()> {
        let mut output = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp)?;
        output.write_all(&bytes)?;
        output.sync_all()?;
        drop(output);
        replace(&temp, &file)
    };
    if let Err(error) = write() {
        let _ = fs::remove_file(temp);
        sessions.insert(file, access.clone());
        return Err(format!("本次已授权，保存失败，请检查数据目录。{error}"));
    }
    sessions.remove(&file);
    Ok(true)
}

pub fn get(root: &Path, address: SocketAddr) -> Result<Access, String> {
    let file = path(root, address);
    if let Some(access) = SESSIONS.lock().map_err(|_| "管理会话不可用")?.get(&file) {
        return Ok(access.clone());
    }
    let entry = profile(&file)
        .filter(|p| p.address == address && valid_hex(&p.fingerprint))
        .ok_or("本机还未保存此设备授权，请用固定密码登录、开通长期管理或配对")?;
    let bytes = protect(&entry.protected, false)?;
    let value = std::str::from_utf8(&bytes)
        .ok()
        .filter(|t| valid_hex(t))
        .ok_or("管理凭据已损坏，请重新登录")?;
    Ok(Access::new(
        entry.fingerprint,
        value.to_owned(),
        entry.password,
    ))
}

pub fn forget(root: &Path, address: SocketAddr, permanent: bool) -> Result<(), String> {
    let file = path(root, address);
    SESSIONS.lock().map_err(|_| "管理会话不可用")?.remove(&file);
    if permanent && file.exists() {
        fs::remove_file(file).map_err(|e| e.to_string())?;
    }
    Ok(())
}
