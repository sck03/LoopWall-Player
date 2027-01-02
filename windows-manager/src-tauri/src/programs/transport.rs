//! LoopWall v1: one authenticated operation per TLS connection.
//! Only probe() can use an unknown certificate, and it cannot send credentials.
use super::vault::Access;
use crate::device;
use rustls::{
    client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier},
    crypto::{verify_tls12_signature, verify_tls13_signature},
    pki_types::{CertificateDer, ServerName, UnixTime},
    ClientConfig, ClientConnection, DigitallySignedStruct, Error, SignatureScheme, StreamOwned,
};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    io::{Read, Write},
    net::{SocketAddr, TcpStream},
    sync::Arc,
    time::Duration,
};

pub const MAX_JSON: usize = 2 * 1024 * 1024;

// Android 7 signage hardware requires conventional TLS 1.2 and ECDSA support.
// Keep the Windows GNU build independent of aws-lc's CMake toolchain.
#[allow(deprecated)]
fn default_provider() -> rustls::crypto::CryptoProvider {
    rustls::crypto::ring::default_provider()
}
pub type Channel = StreamOwned<ClientConnection, TcpStream>;

#[derive(Debug)]
struct PlayerIdentity(Option<String>);

pub fn hex(bytes: &[u8]) -> String {
    use std::fmt::Write;
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        let _ = write!(&mut out, "{byte:02x}");
    }
    out
}

pub fn valid_hex(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

impl ServerCertVerifier for PlayerIdentity {
    fn verify_server_cert(
        &self,
        cert: &CertificateDer<'_>,
        _chain: &[CertificateDer<'_>],
        _server: &ServerName<'_>,
        _ocsp: &[u8],
        _now: UnixTime,
    ) -> Result<ServerCertVerified, Error> {
        if let Some(expected) = &self.0 {
            if &hex(&Sha256::digest(cert.as_ref())) != expected {
                return Err(Error::General(
                    "播放器证书指纹已改变，已阻止发送凭据。请核对地址和设备身份".into(),
                ));
            }
        }
        Ok(ServerCertVerified::assertion())
    }

    fn verify_tls12_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        signature: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, Error> {
        verify_tls12_signature(
            message,
            cert,
            signature,
            &default_provider().signature_verification_algorithms,
        )
    }

    fn verify_tls13_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        signature: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, Error> {
        verify_tls13_signature(
            message,
            cert,
            signature,
            &default_provider().signature_verification_algorithms,
        )
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        default_provider()
            .signature_verification_algorithms
            .supported_schemes()
    }
}

pub fn endpoint(address: &str) -> Result<SocketAddr, String> {
    let target: SocketAddr = address
        .trim()
        .parse()
        .map_err(|_| "请输入广告机 IP 和管理端口，例如 192.168.1.50:19876")?;
    if target.port() < 1024 || target.ip().is_unspecified() || target.ip().is_multicast() {
        return Err("广告机地址或管理端口无效".into());
    }
    Ok(target)
}

#[derive(Clone, Copy)]
enum Operation {
    Task,
    Preview,
}

impl Operation {
    fn check(self) -> Result<(), String> {
        match self {
            Self::Task => device::check_cancel(),
            Self::Preview => Ok(()),
        }
    }
}

fn open(
    address: SocketAddr,
    fingerprint: Option<&str>,
    operation: Operation,
) -> Result<Channel, String> {
    operation.check()?;
    if fingerprint.is_some_and(|value| !valid_hex(value)) {
        return Err("设备指纹无效，请重新核对".into());
    }
    let config = ClientConfig::builder_with_provider(Arc::new(default_provider()))
        .with_safe_default_protocol_versions()
        .map_err(|e| e.to_string())?
        .dangerous()
        .with_custom_certificate_verifier(Arc::new(PlayerIdentity(fingerprint.map(str::to_owned))))
        .with_no_client_auth();
    let server_name = ServerName::IpAddress(address.ip().into());
    let mut connection =
        ClientConnection::new(Arc::new(config), server_name).map_err(|e| e.to_string())?;
    let (connect, handshake, read) = match operation {
        Operation::Task => (6, 12, 60),
        Operation::Preview => (3, 5, 6),
    };
    let mut socket =
        TcpStream::connect_timeout(&address, Duration::from_secs(connect)).map_err(|e| {
            format!("无法连接 {address}，请确认播放器正在运行、管理端口已开启并且网络可达。{e}")
        })?;
    let timeout = Some(Duration::from_secs(handshake));
    socket.set_read_timeout(timeout).map_err(io_error)?;
    socket.set_write_timeout(timeout).map_err(io_error)?;
    socket.set_nodelay(true).map_err(io_error)?;
    connection
        .complete_io(&mut socket)
        .map_err(|e| format!("无法建立 TLS 管理连接。{e}"))?;
    socket
        .set_read_timeout(Some(Duration::from_secs(read)))
        .map_err(io_error)?;
    Ok(StreamOwned::new(connection, socket))
}

pub fn io_error(error: std::io::Error) -> String {
    format!("节目传输中断，请刷新设备列表确认结果。{error}")
}

pub fn send(stream: &mut impl Write, value: &Value) -> Result<(), String> {
    let bytes = zeroize::Zeroizing::new(serde_json::to_vec(value).map_err(|e| e.to_string())?);
    if bytes.len() > MAX_JSON {
        return Err("节目文件清单超过 2 MiB，请减少文件数量".into());
    }
    stream
        .write_all(&(bytes.len() as u32).to_be_bytes())
        .map_err(io_error)?;
    stream.write_all(&bytes).map_err(io_error)?;
    stream.flush().map_err(io_error)
}

pub fn receive(stream: &mut impl Read) -> Result<Value, String> {
    let mut length = [0; 4];
    stream.read_exact(&mut length).map_err(io_error)?;
    let size = u32::from_be_bytes(length) as usize;
    if !(1..=MAX_JSON).contains(&size) {
        return Err("管理端口返回的消息长度无效".into());
    }
    let mut bytes = zeroize::Zeroizing::new(vec![0; size]);
    stream.read_exact(&mut bytes).map_err(io_error)?;
    let value: Value = serde_json::from_slice(&bytes).map_err(|_| "管理消息格式无效")?;
    if value["ok"] != true {
        return Err(value["error"]
            .as_str()
            .unwrap_or("播放器未确认操作")
            .chars()
            .take(200)
            .collect());
    }
    Ok(value)
}

pub fn probe(address: SocketAddr) -> Result<String, String> {
    let mut channel = open(address, None, Operation::Task)?;
    send(&mut channel, &json!({"op":"probe","version":1}))?;
    let info = receive(&mut channel)?;
    if info["service"] != "LoopWall" || info["version"] != 1 {
        return Err("此端口不是兼容的 LoopWall 管理服务".into());
    }
    let leaf = channel
        .conn
        .peer_certificates()
        .and_then(|certs| certs.first())
        .ok_or("未收到设备证书")?;
    Ok(hex(&Sha256::digest(leaf.as_ref())))
}

pub fn pair(address: SocketAddr, fingerprint: String, code: &str) -> Result<Access, String> {
    if code.len() != 8 || !code.bytes().all(|b| b.is_ascii_digit()) {
        return Err("请输入 8 位配对码".into());
    }
    let mut channel = open(address, Some(&fingerprint), Operation::Task)?;
    send(&mut channel, &json!({"op":"pair","version":1,"code":code}))?;
    let reply = receive(&mut channel)?;
    let token = reply["token"]
        .as_str()
        .filter(|t| valid_hex(t))
        .ok_or("配对凭据无效")?;
    Ok(Access::new(fingerprint, token.to_owned(), false))
}

fn authenticated(
    address: SocketAddr,
    access: &Access,
    request: Value,
    operation: Operation,
) -> Result<(Channel, Value), String> {
    let mut channel = open(address, Some(&access.fingerprint), operation)?;
    send(
        &mut channel,
        &json!({"op":"auth","version":1,"password":access.password,"token":access.token.as_str()}),
    )?;
    receive(&mut channel)?;
    operation.check()?;
    send(&mut channel, &request)?;
    let reply = receive(&mut channel)?;
    Ok((channel, reply))
}

pub fn begin(
    address: SocketAddr,
    access: &Access,
    request: Value,
) -> Result<(Channel, Value), String> {
    authenticated(address, access, request, Operation::Task)
}

pub fn preview(
    address: SocketAddr,
    access: &Access,
    thumbnail: bool,
) -> Result<(Channel, Value), String> {
    let request = if thumbnail {
        json!({"op":"preview","thumbnail":true})
    } else {
        json!({"op":"preview"})
    };
    authenticated(address, access, request, Operation::Preview)
}

pub fn request(address: SocketAddr, access: &Access, message: Value) -> Result<Value, String> {
    Ok(begin(address, access, message)?.1)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preview_keeps_the_active_device_tasks_cancellation() {
        device::with_task(|| {
            device::cancel_current()?;
            Operation::Preview.check()?;
            assert!(Operation::Task.check().is_err());
            Ok(())
        })
        .unwrap();
    }
}
