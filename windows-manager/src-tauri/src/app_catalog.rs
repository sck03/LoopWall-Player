//! Fixed LoopWall release catalogue and verified, portable APK downloads.
//! Transport uses Windows' own PowerShell/.NET HTTPS stack, without a bundled SDK.
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
    time::{Duration, Instant},
};

const RELEASES_API: &str =
    "https://api.github.com/repos/sck03/LoopWall-Player/releases?per_page=100";
const RELEASE_API_PREFIX: &str = "https://api.github.com/repos/sck03/LoopWall-Player/releases/";
const RELEASE_PAGE_PREFIX: &str = "https://github.com/sck03/LoopWall-Player/releases/tag/";
const DOWNLOAD_PREFIX: &str = "https://github.com/sck03/LoopWall-Player/releases/download/";
const MAX_APK_BYTES: u64 = 512 * 1024 * 1024;
const MAX_API_BYTES: usize = 8 * 1024 * 1024;
const CACHE_TTL: Duration = Duration::from_secs(90);
static CATALOG_CACHE: Mutex<Option<(Instant, Vec<CatalogRelease>)>> = Mutex::new(None);
static API_LAST_REQUEST: Mutex<Option<Instant>> = Mutex::new(None);
static DOWNLOAD_LOCK: Mutex<()> = Mutex::new(());

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogRelease {
    pub id: u64,
    pub tag: String,
    pub name: String,
    pub published_at: String,
    pub prerelease: bool,
    pub html_url: String,
    pub assets: Vec<CatalogAsset>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogAsset {
    pub id: u64,
    pub name: String,
    pub product: String,
    pub abi: String,
    pub version: String,
    pub build_type: String,
    pub size: u64,
    pub sha256: Option<String>,
    pub downloadable: bool,
    pub unavailable_reason: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadedApk {
    pub path: String,
    pub name: String,
    pub product: String,
    pub abi: String,
    pub version: String,
    pub release_id: u64,
    pub asset_id: u64,
    pub sha256: String,
    pub size: u64,
}

#[derive(Clone, Debug, Deserialize)]
struct GithubRelease {
    id: u64,
    tag_name: String,
    name: Option<String>,
    published_at: Option<String>,
    draft: bool,
    prerelease: bool,
    html_url: String,
    assets: Vec<GithubAsset>,
}

#[derive(Clone, Debug, Deserialize)]
struct GithubAsset {
    id: u64,
    name: String,
    size: u64,
    state: String,
    digest: Option<String>,
    browser_download_url: String,
}

/// Return at most the most recent 100 repository releases, with recognised APKs.
/// Prereleases are opt-in; a short cache avoids unauthenticated GitHub API limits.
pub fn list_android_releases(include_prerelease: bool) -> Result<Vec<CatalogRelease>, String> {
    let mut cache = CATALOG_CACHE
        .try_lock()
        .map_err(|_| "正在查询应用版本，请稍候")?;
    if let Some((when, values)) = cache.as_ref() {
        if when.elapsed() < CACHE_TTL {
            return Ok(filter_releases(values, include_prerelease));
        }
    }
    let releases: Vec<GithubRelease> = serde_json::from_slice(&request_api(RELEASES_API)?)
        .map_err(|_| "GitHub 发布列表格式无效")?;
    if releases.len() > 100 {
        return Err("GitHub 返回的发布数量超出限制".into());
    }
    let values: Vec<_> = releases.iter().filter_map(catalog_release).collect();
    let filtered = filter_releases(&values, include_prerelease);
    *cache = Some((Instant::now(), values));
    Ok(filtered)
}

fn filter_releases(values: &[CatalogRelease], include_prerelease: bool) -> Vec<CatalogRelease> {
    values
        .iter()
        .filter(|release| include_prerelease || !release.prerelease)
        .cloned()
        .collect()
}

fn catalog_release(release: &GithubRelease) -> Option<CatalogRelease> {
    if release.draft
        || release.id == 0
        || !safe_prefixed_url(&release.html_url, RELEASE_PAGE_PREFIX)
        || release.assets.len() > 200
    {
        return None;
    }
    let assets: Vec<_> = release.assets.iter().filter_map(catalog_asset).collect();
    if assets.is_empty() {
        return None;
    }
    Some(CatalogRelease {
        id: release.id,
        tag: bounded_text(&release.tag_name, 160),
        name: bounded_text(release.name.as_deref().unwrap_or(&release.tag_name), 240),
        published_at: bounded_text(release.published_at.as_deref().unwrap_or(""), 40),
        prerelease: release.prerelease,
        html_url: release.html_url.clone(),
        assets,
    })
}

fn bounded_text(value: &str, limit: usize) -> String {
    value
        .chars()
        .filter(|value| !value.is_control())
        .take(limit)
        .collect()
}

fn safe_prefixed_url(value: &str, prefix: &str) -> bool {
    value.len() <= 2048
        && value.starts_with(prefix)
        && value.len() > prefix.len()
        && !value
            .chars()
            .any(|c| c.is_control() || c == '\\' || c.is_whitespace())
        && !value.contains(['?', '#'])
}

fn sha256_digest(value: Option<&str>) -> Option<String> {
    let digest = value?.strip_prefix("sha256:")?;
    if digest.len() != 64 || !digest.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return None;
    }
    Some(digest.to_ascii_lowercase())
}

fn catalog_asset(asset: &GithubAsset) -> Option<CatalogAsset> {
    use std::sync::OnceLock;
    static APK_NAME: OnceLock<regex::Regex> = OnceLock::new();
    let pattern = APK_NAME.get_or_init(|| {
        regex::Regex::new(r"^LoopWall-(Player|Launcher)-([0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z]+)?\.[0-9]+)-(arm64-v8a|armeabi-v7a|x86_64|x86|universal)-(debug|release)\.apk$")
            .expect("constant APK filename pattern")
    });
    if asset.id == 0 || asset.name.len() > 180 {
        return None;
    }
    let captures = pattern.captures(&asset.name)?;
    let product = captures[1].to_ascii_lowercase();
    let abi = captures[3].to_string();
    if (product == "launcher") != (abi == "universal") {
        return None;
    }
    let sha256 = sha256_digest(asset.digest.as_deref());
    let unavailable_reason = if asset.state != "uploaded" {
        "发布资源尚未上传完成"
    } else if asset.size == 0 || asset.size > MAX_APK_BYTES {
        "APK 大小超出允许范围（最大 512 MiB）"
    } else if !safe_prefixed_url(&asset.browser_download_url, DOWNLOAD_PREFIX)
        || !asset
            .browser_download_url
            .ends_with(&format!("/{}", asset.name))
    {
        "下载地址不是本项目的 GitHub Release APK"
    } else if sha256.is_none() {
        "GitHub 未提供 SHA256 摘要，请选择较新的发布版本"
    } else {
        ""
    };
    Some(CatalogAsset {
        id: asset.id,
        name: asset.name.clone(),
        product,
        abi,
        version: captures[2].to_string(),
        build_type: captures[4].to_string(),
        size: asset.size,
        sha256,
        downloadable: unavailable_reason.is_empty(),
        unavailable_reason: unavailable_reason.into(),
    })
}

fn request_api(url: &str) -> Result<Vec<u8>, String> {
    let mut last = API_LAST_REQUEST
        .try_lock()
        .map_err(|_| "正在访问 GitHub，请稍候")?;
    if last
        .as_ref()
        .is_some_and(|when| when.elapsed() < Duration::from_secs(2))
    {
        return Err("版本查询过于频繁，请在 2 秒后重试".into());
    }
    *last = Some(Instant::now());
    drop(last);
    run_transport(
        &serde_json::json!({"mode":"api", "url":url}),
        Duration::from_secs(50),
        MAX_API_BYTES,
    )
}

/// Resolve both IDs against the fixed repository before using its asset URL or
/// digest. Frontend-provided URLs, filenames, paths and hashes are never trusted.
pub fn download_android_asset(
    data_dir: &Path,
    release_id: u64,
    asset_id: u64,
) -> Result<DownloadedApk, String> {
    let _lock = DOWNLOAD_LOCK
        .try_lock()
        .map_err(|_| "已有 APK 正在下载或校验，请稍候")?;
    if release_id == 0 || asset_id == 0 {
        return Err("发布版本或资源编号无效".into());
    }
    let release: GithubRelease =
        serde_json::from_slice(&request_api(&format!("{RELEASE_API_PREFIX}{release_id}"))?)
            .map_err(|_| "GitHub 发布详情格式无效")?;
    if release.id != release_id || catalog_release(&release).is_none() {
        return Err("所选发布已不可用，请重新查询版本".into());
    }
    let raw_asset = release
        .assets
        .iter()
        .find(|asset| asset.id == asset_id)
        .ok_or("此 APK 已不属于所选发布，请重新查询版本")?;
    let asset = catalog_asset(raw_asset).ok_or("所选资源不是受支持的 LoopWall APK")?;
    if !asset.downloadable {
        return Err(asset.unavailable_reason);
    }
    let digest = asset.sha256.clone().ok_or("缺少可信 SHA256 摘要")?;
    fs::create_dir_all(data_dir).map_err(|error| format!("无法创建便携数据目录：{error}"))?;
    let root =
        fs::canonicalize(data_dir).map_err(|error| format!("无法解析便携数据目录：{error}"))?;
    let directory = root.join("downloads");
    fs::create_dir_all(&directory).map_err(|error| format!("无法创建 APK 下载目录：{error}"))?;
    let directory =
        fs::canonicalize(&directory).map_err(|error| format!("无法解析 APK 下载目录：{error}"))?;
    if !directory.starts_with(&root) || directory == root {
        return Err("APK 下载目录经链接解析后超出便携数据目录".into());
    }
    let destination = directory.join(format!("{asset_id}-{}-{}", &digest[..12], asset.name));
    if destination.exists() {
        let metadata = fs::symlink_metadata(&destination).map_err(|error| error.to_string())?;
        if !metadata.is_file() || metadata.file_type().is_symlink() {
            return Err("已有下载缓存不是普通文件，请检查 downloads 目录".into());
        }
        verify_file(&destination, asset.size, &digest)?;
    } else {
        let partial = PartialDownload(directory.join(format!(
            ".loopwall-{}.partial",
            uuid::Uuid::new_v4().simple()
        )));
        let response = run_transport(
            &serde_json::json!({
                "mode":"download", "url":raw_asset.browser_download_url,
                "destination":partial.0, "expectedSize":asset.size, "expectedSha256":digest
            }),
            Duration::from_secs(1230),
            16 * 1024,
        )?;
        validate_verified_result(&response, asset.size, &digest)?;
        let metadata =
            fs::symlink_metadata(&partial.0).map_err(|error| format!("下载文件不存在：{error}"))?;
        if !metadata.is_file() || metadata.file_type().is_symlink() || metadata.len() != asset.size
        {
            return Err("下载文件类型或大小校验失败".into());
        }
        crate::device::check_cancel()?;
        fs::rename(&partial.0, &destination)
            .map_err(|error| format!("无法保存已校验的 APK：{error}"))?;
    }
    Ok(DownloadedApk {
        path: destination.to_string_lossy().into(),
        name: asset.name,
        product: asset.product,
        abi: asset.abi,
        version: asset.version,
        release_id,
        asset_id,
        sha256: digest,
        size: asset.size,
    })
}

struct PartialDownload(PathBuf);
impl Drop for PartialDownload {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

fn verify_file(path: &Path, size: u64, digest: &str) -> Result<(), String> {
    let response = run_transport(
        &serde_json::json!({"mode":"verify", "destination":path, "expectedSize":size, "expectedSha256":digest}),
        Duration::from_secs(120),
        16 * 1024,
    )?;
    validate_verified_result(&response, size, digest)
}

fn validate_verified_result(response: &[u8], size: u64, digest: &str) -> Result<(), String> {
    #[derive(Deserialize)]
    struct Verification {
        size: u64,
        sha256: String,
    }
    let result: Verification =
        serde_json::from_slice(response).map_err(|_| "APK 校验结果格式无效")?;
    if result.size != size || result.sha256 != digest {
        return Err("APK SHA256 或大小校验失败，文件未被接受".into());
    }
    Ok(())
}

#[cfg(windows)]
fn run_transport(
    request: &serde_json::Value,
    timeout: Duration,
    output_limit: usize,
) -> Result<Vec<u8>, String> {
    use std::{
        io::{Read, Write},
        os::windows::process::CommandExt,
        process::{Command, Stdio},
        thread,
    };
    let system_root = std::env::var_os("SystemRoot").ok_or("无法定位 Windows 系统目录")?;
    let executable =
        PathBuf::from(system_root).join("System32/WindowsPowerShell/v1.0/powershell.exe");
    if !executable.is_file() {
        return Err("未找到系统 Windows PowerShell 5.1".into());
    }
    let mut child = Command::new(executable)
        .args([
            "-NoLogo",
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-EncodedCommand",
            &encode_powershell(TRANSPORT_SCRIPT),
        ])
        .creation_flags(0x08000000)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| format!("无法启动系统 HTTPS 下载：{error}"))?;
    let input = serde_json::to_vec(request).map_err(|error| error.to_string())?;
    let mut stdin = child.stdin.take().ok_or("HTTPS 请求输入未建立")?;
    if let Err(error) = stdin.write_all(&input) {
        let _ = child.kill();
        let _ = child.wait();
        return Err(format!("无法发送 HTTPS 请求：{error}"));
    }
    drop(stdin);
    let mut stdout = child.stdout.take().ok_or("HTTPS 输出未建立")?;
    let mut stderr = child.stderr.take().ok_or("HTTPS 错误输出未建立")?;
    fn read_bounded(reader: &mut impl Read, limit: usize) -> Result<(Vec<u8>, bool), String> {
        let mut result = Vec::new();
        let mut buffer = [0u8; 8192];
        let mut overflow = false;
        loop {
            let count = reader
                .read(&mut buffer)
                .map_err(|error| error.to_string())?;
            if count == 0 {
                break;
            }
            let keep = count.min(limit.saturating_sub(result.len()));
            result.extend_from_slice(&buffer[..keep]);
            overflow |= keep != count;
        }
        Ok((result, overflow))
    }
    let out = thread::spawn(move || read_bounded(&mut stdout, output_limit));
    let err = thread::spawn(move || read_bounded(&mut stderr, 16 * 1024));
    let started = Instant::now();
    let status = loop {
        if let Err(reason) = crate::device::check_cancel() {
            let _ = child.kill();
            let _ = child.wait();
            break Err(reason);
        }
        match child.try_wait() {
            Ok(Some(status)) => break Ok(status),
            Ok(None) if started.elapsed() < timeout => thread::sleep(Duration::from_millis(50)),
            Ok(None) => {
                let _ = child.kill();
                let _ = child.wait();
                break Err("下载或版本查询超时，请检查网络后重试".to_string());
            }
            Err(error) => {
                let _ = child.kill();
                let _ = child.wait();
                break Err(format!("下载进程状态异常：{error}"));
            }
        }
    };
    let (stdout, overflow) = out.join().map_err(|_| "读取下载结果失败")??;
    let (stderr, _) = err.join().map_err(|_| "读取下载错误失败")??;
    let status = status?;
    if !status.success() {
        let details = String::from_utf8_lossy(&stderr);
        return Err(format!("GitHub 查询/下载失败：{}", details.trim()));
    }
    if overflow {
        return Err("GitHub 响应超出大小限制".into());
    }
    Ok(stdout)
}

#[cfg(not(windows))]
fn run_transport(_: &serde_json::Value, _: Duration, _: usize) -> Result<Vec<u8>, String> {
    Err("应用版本查询与下载目前仅支持 Windows".into())
}

#[cfg(any(windows, test))]
fn encode_powershell(script: &str) -> String {
    const ALPHABET: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let bytes: Vec<u8> = script.encode_utf16().flat_map(u16::to_le_bytes).collect();
    let mut result = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let a = chunk[0];
        let b = *chunk.get(1).unwrap_or(&0);
        let c = *chunk.get(2).unwrap_or(&0);
        result.push(ALPHABET[(a >> 2) as usize] as char);
        result.push(ALPHABET[(((a & 3) << 4) | (b >> 4)) as usize] as char);
        result.push(if chunk.len() > 1 {
            ALPHABET[(((b & 15) << 2) | (c >> 6)) as usize] as char
        } else {
            '='
        });
        result.push(if chunk.len() > 2 {
            ALPHABET[(c & 63) as usize] as char
        } else {
            '='
        });
    }
    result
}

// JSON is delivered over stdin, never interpolated into PowerShell source.
// Each redirect is checked before connecting; TLS verification stays enabled.
#[cfg(windows)]
const TRANSPORT_SCRIPT: &str = r#"
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
try {
  $request = [Console]::In.ReadToEnd() | ConvertFrom-Json
  $maxBytes = 536870912L
  $deadline = [DateTime]::UtcNow.AddSeconds(1200)
  function Assert-Url([Uri]$uri, [bool]$asset) {
    if ($uri.Scheme -cne 'https' -or $uri.Port -ne 443 -or $uri.UserInfo -or $uri.Fragment) { throw '下载地址必须为标准 HTTPS' }
    if ($asset) {
      if ($uri.DnsSafeHost -notin @('github.com','release-assets.githubusercontent.com','objects.githubusercontent.com')) { throw '下载重定向主机不在 GitHub 白名单内' }
      if ($uri.DnsSafeHost -eq 'github.com' -and -not $uri.AbsolutePath.StartsWith('/sck03/LoopWall-Player/releases/download/', [StringComparison]::Ordinal)) { throw '下载地址不是本项目 Release' }
    } else {
      if ($uri.DnsSafeHost -cne 'api.github.com' -or $uri.Query -notin @('','?per_page=100') -or $uri.AbsolutePath -notmatch '^/repos/sck03/LoopWall-Player/releases(?:/[0-9]+)?$') { throw '版本查询地址无效' }
    }
  }
  function Read-Chunk($stream, [byte[]]$buffer) {
    $task = $stream.ReadAsync($buffer, 0, $buffer.Length)
    if (-not $task.Wait(30000)) { throw '网络读取超时' }
    return $task.GetAwaiter().GetResult()
  }
  if ($request.mode -eq 'verify') {
    $file = [IO.File]::Open($request.destination, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
    try {
      if ($file.Length -ne [long]$request.expectedSize -or $file.Length -gt $maxBytes) { throw '已有下载缓存大小不符，请删除 downloads 中对应文件后重试' }
      $sha = [Security.Cryptography.SHA256]::Create()
      try { $hash = [BitConverter]::ToString($sha.ComputeHash($file)).Replace('-','').ToLowerInvariant() } finally { $sha.Dispose() }
      if ($hash -cne $request.expectedSha256) { throw '已有下载缓存 SHA256 不符，请删除 downloads 中对应文件后重试' }
      [Console]::Write((@{size=$file.Length;sha256=$hash} | ConvertTo-Json -Compress))
    } finally { $file.Dispose() }
    exit 0
  }
  if ($request.mode -notin @('api','download')) { throw '请求模式无效' }
  Add-Type -AssemblyName System.Net.Http
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $handler = New-Object Net.Http.HttpClientHandler
  $handler.AllowAutoRedirect = $false
  $client = New-Object Net.Http.HttpClient($handler)
  $client.Timeout = [TimeSpan]::FromSeconds(40)
  try {
    $uri = [Uri]$request.url
    $asset = $request.mode -eq 'download'
    for ($redirect = 0; $redirect -le 5; $redirect++) {
      Assert-Url $uri $asset
      $message = New-Object Net.Http.HttpRequestMessage([Net.Http.HttpMethod]::Get, $uri)
      $null = $message.Headers.TryAddWithoutValidation('User-Agent', 'LoopWall-Manager')
      if (-not $asset) {
        $null = $message.Headers.TryAddWithoutValidation('Accept', 'application/vnd.github+json')
        $null = $message.Headers.TryAddWithoutValidation('X-GitHub-Api-Version', '2022-11-28')
      }
      try { $response = $client.SendAsync($message, [Net.Http.HttpCompletionOption]::ResponseHeadersRead).GetAwaiter().GetResult() } finally { $message.Dispose() }
      $code = [int]$response.StatusCode
      if ($code -in @(301,302,303,307,308)) {
        try {
          if ($redirect -eq 5 -or -not $response.Headers.Location) { throw 'GitHub 重定向次数过多或地址缺失' }
          $uri = New-Object Uri($uri, $response.Headers.Location)
        } finally { $response.Dispose() }
        continue
      }
      break
    }
    try {
      if (-not $response.IsSuccessStatusCode) {
        if ($code -eq 403 -or $code -eq 429) { throw 'GitHub 访问限流，请稍后重试' }
        throw ('GitHub HTTP ' + $code)
      }
      $limit = if ($asset) { [long]$request.expectedSize } else { 8388608L }
      if ($limit -le 0 -or $limit -gt $maxBytes) { throw '资源大小超出限制' }
      $length = $response.Content.Headers.ContentLength
      if ($null -ne $length -and ($length -gt $limit -or ($asset -and $length -ne $limit))) { throw '服务器资源大小与发布摘要不符' }
      $stream = $response.Content.ReadAsStreamAsync().GetAwaiter().GetResult()
      $buffer = New-Object byte[] 131072
      $total = 0L
      if ($asset) {
        $file = [IO.File]::Open($request.destination, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
        $sha = [Security.Cryptography.SHA256]::Create()
        try {
          while (($count = Read-Chunk $stream $buffer) -gt 0) {
            $total += $count
            if ($total -gt $limit -or [DateTime]::UtcNow -gt $deadline) { throw '下载大小或用时超出限制' }
            $file.Write($buffer, 0, $count)
            $null = $sha.TransformBlock($buffer, 0, $count, $buffer, 0)
          }
          $null = $sha.TransformFinalBlock((New-Object byte[] 0), 0, 0)
          $hash = [BitConverter]::ToString($sha.Hash).Replace('-','').ToLowerInvariant()
          if ($total -ne $limit -or $hash -cne $request.expectedSha256) { throw 'APK SHA256 或大小校验失败' }
          $file.Flush($true)
          [Console]::Write((@{size=$total;sha256=$hash} | ConvertTo-Json -Compress))
        } finally { $file.Dispose(); $sha.Dispose(); $stream.Dispose() }
      } else {
        $memory = New-Object IO.MemoryStream
        try {
          while (($count = Read-Chunk $stream $buffer) -gt 0) {
            $total += $count
            if ($total -gt $limit) { throw 'GitHub API 响应过大' }
            $memory.Write($buffer, 0, $count)
          }
          $utf8 = New-Object Text.UTF8Encoding($false, $true)
          [Console]::Write($utf8.GetString($memory.ToArray()))
        } finally { $memory.Dispose(); $stream.Dispose() }
      }
    } finally { $response.Dispose() }
  } finally { $client.Dispose(); $handler.Dispose() }
} catch {
  [Console]::Error.WriteLine($_.Exception.Message)
  exit 1
}
"#;

#[cfg(test)]
mod tests {
    use super::*;

    fn asset(name: &str) -> GithubAsset {
        GithubAsset {
            id: 9,
            name: name.into(),
            size: 123,
            state: "uploaded".into(),
            digest: Some(format!("sha256:{}", "a".repeat(64))),
            browser_download_url: format!("{DOWNLOAD_PREFIX}player-build-4/{name}"),
        }
    }

    #[test]
    fn identifies_independent_and_paired_apks_without_other_release_assets() {
        let player = catalog_asset(&asset(
            "LoopWall-Player-2.0.0-loopwall.1083-arm64-v8a-debug.apk",
        ))
        .unwrap();
        assert_eq!(
            (
                player.product.as_str(),
                player.abi.as_str(),
                player.version.as_str()
            ),
            ("player", "arm64-v8a", "2.0.0-loopwall.1083")
        );
        assert!(player.downloadable);
        let launcher = catalog_asset(&asset(
            "LoopWall-Launcher-1.0.0-loopwall.1001-universal-release.apk",
        ))
        .unwrap();
        assert_eq!(
            (launcher.product.as_str(), launcher.abi.as_str()),
            ("launcher", "universal")
        );
        for name in [
            "LoopWall-Player-source.tar.gz",
            "LoopWall-Manager.exe",
            "../a.apk",
            "LoopWall-Launcher-1.0.0-loopwall.1-arm64-v8a-debug.apk",
            "LoopWall-Player-2.0.0-loopwall.1-universal-debug.apk",
        ] {
            assert!(catalog_asset(&asset(name)).is_none(), "{name}");
        }
    }

    #[test]
    fn missing_digest_or_oversized_or_foreign_assets_cannot_download() {
        let original = asset("LoopWall-Player-2.0.0-loopwall.1083-armeabi-v7a-debug.apk");
        let mut missing = original.clone();
        missing.digest = None;
        assert!(!catalog_asset(&missing).unwrap().downloadable);
        let mut oversized = original.clone();
        oversized.size = MAX_APK_BYTES + 1;
        assert!(!catalog_asset(&oversized).unwrap().downloadable);
        let mut foreign = original.clone();
        foreign.browser_download_url = "https://example.com/a.apk".into();
        assert!(!catalog_asset(&foreign).unwrap().downloadable);
        for digest in ["sha256:main", "sha1:abcd", "sha256:../foo"] {
            assert!(sha256_digest(Some(digest)).is_none());
        }
    }

    #[test]
    fn partial_download_guard_removes_only_its_own_file() {
        let path =
            std::env::temp_dir().join(format!("loopwall-apk-{}.partial", uuid::Uuid::new_v4()));
        fs::write(&path, b"partial").unwrap();
        {
            let _guard = PartialDownload(path.clone());
        }
        assert!(!path.exists());
    }

    #[test]
    fn verification_requires_matching_digest_and_exact_size() {
        let digest = "a".repeat(64);
        let response = serde_json::to_vec(&serde_json::json!({"size":12,"sha256":digest})).unwrap();
        assert!(validate_verified_result(&response, 12, &digest).is_ok());
        assert!(validate_verified_result(&response, 13, &digest).is_err());
        assert!(validate_verified_result(&response, 12, &"b".repeat(64)).is_err());
    }

    #[test]
    fn encoded_command_is_utf16_little_endian_base64() {
        assert_eq!(encode_powershell("A"), "QQA=");
        assert_eq!(encode_powershell("AB"), "QQBCAA==");
        assert_eq!(encode_powershell("中文"), "LU6HZQ==");
    }

    #[test]
    fn release_visibility_excludes_drafts_and_preserves_paired_assets() {
        let mut release = GithubRelease {
            id: 1,
            tag_name: "launcher-build-1".into(),
            name: None,
            published_at: Some("2026-12-30T00:00:00Z".into()),
            draft: false,
            prerelease: true,
            html_url: format!("{RELEASE_PAGE_PREFIX}launcher-build-1"),
            assets: vec![
                asset("LoopWall-Player-2.0.0-loopwall.1083-arm64-v8a-debug.apk"),
                asset("LoopWall-Launcher-1.0.0-loopwall.1001-universal-debug.apk"),
            ],
        };
        let item = catalog_release(&release).unwrap();
        assert_eq!(item.assets.len(), 2);
        assert!(filter_releases(std::slice::from_ref(&item), false).is_empty());
        assert_eq!(filter_releases(&[item], true).len(), 1);
        release.draft = true;
        assert!(catalog_release(&release).is_none());
    }

    #[cfg(windows)]
    #[test]
    fn system_transport_verifies_real_file_and_rejects_tampering() {
        let path =
            std::env::temp_dir().join(format!("loopwall-verify-{}.apk", uuid::Uuid::new_v4()));
        let _guard = PartialDownload(path.clone());
        fs::write(&path, b"abc").unwrap();
        let digest = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
        verify_file(&path, 3, digest).unwrap();
        fs::write(&path, b"abd").unwrap();
        assert!(verify_file(&path, 3, digest).is_err());
    }

    #[cfg(windows)]
    #[test]
    fn system_transport_rejects_non_github_and_http_before_connecting() {
        for url in [
            "https://example.com/a",
            "http://api.github.com/repos/sck03/LoopWall-Player/releases",
        ] {
            let error = run_transport(
                &serde_json::json!({"mode":"api","url":url}),
                Duration::from_secs(10),
                4096,
            )
            .unwrap_err();
            assert!(error.contains("地址"), "{error}");
        }
    }
}
