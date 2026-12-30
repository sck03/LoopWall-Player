//! Token-scoped loopback media service. No Tauri IPC is granted to this origin.
use std::{
    collections::HashMap,
    fs::File,
    io::{Read, Seek, SeekFrom},
    path::{Component, Path, PathBuf},
    sync::{
        atomic::{AtomicUsize, Ordering},
        Arc, Mutex,
    },
    thread,
};
use tiny_http::{Header, Method, Response, Server, StatusCode};

#[derive(Clone)]
struct PreviewScope {
    root: PathBuf,
    exact_file: Option<PathBuf>,
}
/// Acquired before spawning so a failed spawn also releases the request slot.
struct ActiveRequest(Arc<AtomicUsize>);
impl ActiveRequest {
    fn acquire(counter: &Arc<AtomicUsize>, limit: usize) -> Option<Self> {
        counter
            .fetch_update(Ordering::Relaxed, Ordering::Relaxed, |n| {
                (n < limit).then_some(n + 1)
            })
            .ok()
            .map(|_| Self(counter.clone()))
    }
}
impl Drop for ActiveRequest {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::Relaxed);
    }
}
pub struct PreviewServer {
    port: u16,
    roots: Arc<Mutex<HashMap<String, PreviewScope>>>,
}
impl PreviewServer {
    pub fn start() -> Result<Self, String> {
        let server = Server::http("127.0.0.1:0").map_err(|e| e.to_string())?;
        let port = server
            .server_addr()
            .to_ip()
            .ok_or("无法启动预览服务")?
            .port();
        let roots = Arc::new(Mutex::new(HashMap::<String, PreviewScope>::new()));
        let map = roots.clone();
        let active = Arc::new(AtomicUsize::new(0));
        thread::Builder::new()
            .name("garlic-preview".into())
            .spawn(move || {
                for request in server.incoming_requests() {
                    let Some(permit) = ActiveRequest::acquire(&active, 64) else {
                        error(request, 503, "预览请求过多");
                        continue;
                    };
                    let roots = map.clone();
                    // Serve independently: long video reads must not block CSS/JS or other regions.
                    let _ = thread::Builder::new()
                        .name("garlic-preview-request".into())
                        .spawn(move || {
                            let _permit = permit;
                            serve(request, &roots);
                        });
                }
            })
            .map_err(|e| e.to_string())?;
        Ok(Self { port, roots })
    }
    pub fn register(&self, path: &str, entry: Option<&str>) -> Result<String, String> {
        let source = std::fs::canonicalize(path).map_err(|e| format!("预览文件不存在：{e}"))?;
        let exact_file = if source.is_dir() {
            None
        } else {
            Some(source.clone())
        };
        let (root, relative) = if source.is_dir() {
            let info = crate::local::inspect_asset(path, entry)?;
            (source, info.entry)
        } else {
            (
                source.parent().ok_or("文件无父目录")?.to_path_buf(),
                source
                    .file_name()
                    .ok_or("文件名无效")?
                    .to_string_lossy()
                    .to_string(),
            )
        };
        let token = uuid::Uuid::new_v4().simple().to_string();
        let mut map = self.roots.lock().map_err(|e| e.to_string())?;
        // URLs remain usable for the application session; bounded registration avoids unbounded state.
        if map.len() > 4096 {
            return Err("预览记录达到上限，请重新启动程序".into());
        }
        map.insert(token.clone(), PreviewScope { root, exact_file });
        let encoded = relative
            .replace('\\', "/")
            .split('/')
            .map(|s| {
                percent_encoding::utf8_percent_encode(s, percent_encoding::NON_ALPHANUMERIC)
                    .to_string()
            })
            .collect::<Vec<_>>()
            .join("/");
        Ok(format!("http://127.0.0.1:{}/{token}/{encoded}", self.port))
    }
}
fn header(name: &str, value: &str) -> Header {
    Header::from_bytes(name, value).unwrap()
}
fn error(request: tiny_http::Request, code: u16, message: &str) {
    let _ = request.respond(
        Response::from_string(message)
            .with_status_code(StatusCode(code))
            .with_header(header("Content-Type", "text/plain; charset=utf-8"))
            .with_header(header("X-Content-Type-Options", "nosniff")),
    );
}
fn resolve(root: &Path, relative: &str) -> Result<PathBuf, String> {
    let decoded = percent_encoding::percent_decode_str(relative)
        .decode_utf8()
        .map_err(|e| e.to_string())?;
    let path = Path::new(decoded.as_ref());
    if decoded.contains('\\')
        || decoded.contains(':')
        || path
            .components()
            .any(|c| !matches!(c, Component::Normal(_)))
    {
        return Err("禁止越界路径".into());
    }
    let target = std::fs::canonicalize(root.join(path)).map_err(|e| e.to_string())?;
    if !target.starts_with(root) || !target.is_file() {
        return Err("预览文件不存在或超出范围".into());
    }
    Ok(target)
}
fn parse_range(value: &str, len: u64) -> Option<(u64, u64)> {
    let range = value.strip_prefix("bytes=")?;
    if range.contains(',') || len == 0 {
        return None;
    }
    let (a, b) = range.split_once('-')?;
    if a.is_empty() {
        let n = b.parse::<u64>().ok()?;
        if n == 0 {
            return None;
        }
        return Some((len.saturating_sub(n), len - 1));
    }
    let start = a.parse::<u64>().ok()?;
    let end = if b.is_empty() {
        len - 1
    } else {
        b.parse::<u64>().ok()?.min(len - 1)
    };
    if start >= len || start > end {
        None
    } else {
        Some((start, end))
    }
}
fn serve(request: tiny_http::Request, roots: &Arc<Mutex<HashMap<String, PreviewScope>>>) {
    if request.method() != &Method::Get && request.method() != &Method::Head {
        error(request, 405, "仅允许 GET / HEAD");
        return;
    }
    let url = request
        .url()
        .split('?')
        .next()
        .unwrap_or("")
        .trim_start_matches('/');
    let Some((token, relative)) = url.split_once('/') else {
        error(request, 404, "预览地址无效");
        return;
    };
    let scope = roots.lock().ok().and_then(|m| m.get(token).cloned());
    let Some(scope) = scope else {
        error(request, 404, "预览已过期");
        return;
    };
    let path = match resolve(&scope.root, relative) {
        Ok(p) => p,
        Err(_) => {
            error(request, 404, "资源不存在或超出预览目录");
            return;
        }
    };
    if scope.exact_file.as_ref().is_some_and(|file| file != &path) {
        error(
            request,
            403,
            "单文件预览不能读取相邻文件；请显式导入网页目录",
        );
        return;
    }
    let mut file = match File::open(&path) {
        Ok(f) => f,
        Err(_) => {
            error(request, 404, "无法读取资源");
            return;
        }
    };
    let len = match file.metadata() {
        Ok(m) => m.len(),
        Err(_) => {
            error(request, 500, "无法读取元数据");
            return;
        }
    };
    let range = request
        .headers()
        .iter()
        .find(|h| h.field.equiv("Range"))
        .map(|h| h.value.as_str().to_string());
    let (start, end, status) = if let Some(r) = range.as_deref() {
        match parse_range(r, len) {
            Some((s, e)) => (s, e, 206),
            None => {
                let _ = request.respond(
                    Response::empty(StatusCode(416))
                        .with_header(header("Content-Range", &format!("bytes */{len}"))),
                );
                return;
            }
        }
    } else {
        (0, len.saturating_sub(1), 200)
    };
    let count = if len == 0 { 0 } else { end - start + 1 };
    if file.seek(SeekFrom::Start(start)).is_err() {
        error(request, 500, "无法定位资源");
        return;
    }
    let mime = mime_guess::from_path(&path)
        .first_or_octet_stream()
        .to_string();
    let mut headers = vec![
        header("Content-Type", &mime),
        header("Accept-Ranges", "bytes"),
        header("Cache-Control", "no-cache"),
        header("X-Content-Type-Options", "nosniff"),
        header("Referrer-Policy", "no-referrer"),
        header("Access-Control-Allow-Origin", "*"),
    ];
    if status == 206 {
        headers.push(header(
            "Content-Range",
            &format!("bytes {start}-{end}/{len}"),
        ))
    }
    // Preview scripts can execute only in their own origin; the main app never grants this origin IPC.
    if mime.contains("html") || mime.contains("svg") {
        headers.push(header(
            "Content-Security-Policy",
            "sandbox allow-scripts allow-same-origin allow-forms allow-popups; object-src 'none'",
        ));
    }
    // tiny_http suppresses the body for HEAD while retaining the resource Content-Length.
    let response = Response::new(
        StatusCode(status),
        headers,
        file.take(count),
        Some(count as usize),
        None,
    );
    let _ = request.respond(response);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{io::Write, net::TcpStream, time::Duration};

    struct TestDirectory(PathBuf);
    impl TestDirectory {
        fn new() -> Self {
            let root =
                std::env::temp_dir().join(format!("garlic-preview-test-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir(&root).unwrap();
            Self(root)
        }
    }
    impl Drop for TestDirectory {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    struct HttpResponse {
        status: u16,
        headers: HashMap<String, String>,
        body: Vec<u8>,
    }
    fn request(
        server: &PreviewServer,
        method: &str,
        path: &str,
        headers: &[(&str, &str)],
    ) -> HttpResponse {
        let mut stream = TcpStream::connect(("127.0.0.1", server.port)).unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        stream
            .set_write_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        write!(
            stream,
            "{method} /{path} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n"
        )
        .unwrap();
        for (name, value) in headers {
            write!(stream, "{name}: {value}\r\n").unwrap();
        }
        stream.write_all(b"\r\n").unwrap();
        let mut bytes = Vec::new();
        stream.read_to_end(&mut bytes).unwrap();
        let boundary = bytes.windows(4).position(|s| s == b"\r\n\r\n").unwrap();
        let head = std::str::from_utf8(&bytes[..boundary]).unwrap();
        let mut lines = head.split("\r\n");
        let status = lines
            .next()
            .unwrap()
            .split_whitespace()
            .nth(1)
            .unwrap()
            .parse()
            .unwrap();
        let headers = lines
            .map(|line| {
                let (name, value) = line.split_once(':').unwrap();
                (name.to_ascii_lowercase(), value.trim().to_string())
            })
            .collect();
        HttpResponse {
            status,
            headers,
            body: bytes[boundary + 4..].to_vec(),
        }
    }
    fn url_path(url: &str) -> &str {
        url.splitn(4, '/').nth(3).unwrap()
    }

    #[test]
    fn request_slots_released_when_unstarted_work_is_dropped() {
        let counter = Arc::new(AtomicUsize::new(0));
        let permit = ActiveRequest::acquire(&counter, 1).unwrap();
        assert_eq!(counter.load(Ordering::Relaxed), 1);
        assert!(ActiveRequest::acquire(&counter, 1).is_none());
        // A failed Builder::spawn drops its unstarted closure and captured permit.
        let unstarted_work = move || drop(permit);
        drop(unstarted_work);
        assert_eq!(counter.load(Ordering::Relaxed), 0);
        assert!(ActiveRequest::acquire(&counter, 1).is_some());
        assert_eq!(counter.load(Ordering::Relaxed), 0);
    }
    #[test]
    fn video_ranges() {
        assert_eq!(parse_range("bytes=100-199", 1000), Some((100, 199)));
        assert_eq!(parse_range("bytes=900-", 1000), Some((900, 999)));
        assert_eq!(parse_range("bytes=-100", 1000), Some((900, 999)));
        assert_eq!(parse_range("bytes=2000-", 1000), None);
        assert_eq!(parse_range("bytes=3-2", 1000), None);
        assert_eq!(parse_range("bytes=0-1,3-4", 1000), None);
    }
    #[test]
    fn rejects_encoded_traversal() {
        let dir = std::env::temp_dir();
        assert!(resolve(&dir, "%2e%2e/secret").is_err());
        assert!(resolve(&dir, "C%3A/windows").is_err());
        assert!(resolve(&dir, "..%5csecret").is_err());
    }
    #[test]
    fn actual_http_range_head() {
        let dir = TestDirectory::new();
        let file = dir.0.join("测试.mp4");
        std::fs::write(&file, b"0123456789").unwrap();
        let server = PreviewServer::start().unwrap();
        let url = server.register(file.to_str().unwrap(), None).unwrap();
        let path = url_path(&url);
        let get = request(&server, "GET", path, &[("Range", "bytes=2-5")]);
        assert_eq!(get.status, 206);
        assert_eq!(get.body, b"2345");
        assert_eq!(get.headers["content-range"], "bytes 2-5/10");
        assert_eq!(get.headers["content-length"], "4");

        let head = request(&server, "HEAD", path, &[]);
        assert_eq!(head.status, 200);
        assert_eq!(head.headers["content-length"], "10");
        assert_eq!(head.headers["accept-ranges"], "bytes");
        assert!(head.body.is_empty());

        let range_head = request(&server, "HEAD", path, &[("Range", "bytes=2-5")]);
        assert_eq!(range_head.status, 206);
        assert_eq!(range_head.headers["content-length"], "4");
        assert_eq!(range_head.headers["content-range"], "bytes 2-5/10");
        assert!(range_head.body.is_empty());
    }

    #[test]
    fn single_file_scope_rejects_neighbor_files() {
        let dir = TestDirectory::new();
        let file = dir.0.join("index.html");
        std::fs::write(&file, b"<html>selected</html>").unwrap();
        std::fs::write(dir.0.join("private.txt"), b"neighbor").unwrap();
        let server = PreviewServer::start().unwrap();
        let url = server.register(file.to_str().unwrap(), None).unwrap();
        let path = url_path(&url);
        assert_eq!(request(&server, "GET", path, &[]).status, 200);
        let token = path.split('/').next().unwrap();
        for neighbor in ["private.txt", "%70rivate%2Etxt"] {
            assert_eq!(
                request(&server, "GET", &format!("{token}/{neighbor}"), &[]).status,
                403
            );
        }
    }

    #[test]
    fn directory_scope_serves_children_and_rejects_traversal() {
        let dir = TestDirectory::new();
        let site = dir.0.join("site");
        std::fs::create_dir_all(site.join("assets")).unwrap();
        std::fs::write(site.join("index.html"), b"<html>site</html>").unwrap();
        std::fs::write(site.join("assets/style.css"), b"body { color: red; }").unwrap();
        std::fs::write(dir.0.join("private.txt"), b"outside").unwrap();
        let server = PreviewServer::start().unwrap();
        let url = server.register(site.to_str().unwrap(), None).unwrap();
        let path = url_path(&url);
        let page = request(&server, "GET", path, &[]);
        assert_eq!(page.status, 200);
        assert!(page.headers["content-security-policy"].contains("sandbox"));
        let token = path.split('/').next().unwrap();
        let child = request(&server, "GET", &format!("{token}/assets/style.css"), &[]);
        assert_eq!(child.status, 200);
        assert_eq!(child.body, b"body { color: red; }");
        for traversal in [
            "../private.txt",
            "%2e%2e/private.txt",
            "..%5cprivate.txt",
            "%2fprivate.txt",
            "C%3A/private.txt",
            "assets/../../private.txt",
        ] {
            assert_eq!(
                request(&server, "GET", &format!("{token}/{traversal}"), &[]).status,
                404
            );
        }
        assert_eq!(
            request(&server, "GET", "invalid-token/index.html", &[]).status,
            404
        );
        assert_eq!(request(&server, "POST", path, &[]).status, 405);
    }
}
