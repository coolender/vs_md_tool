use serde::{Deserialize, Serialize};
use std::collections::hash_map::RandomState;
use std::collections::HashMap;
use std::hash::{BuildHasher, Hasher};
use std::net::{Ipv4Addr, UdpSocket};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, State};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{watch, Mutex};

use crate::ai::build_http_client;
use crate::commands::{app_root_data_dir, read_binary_file_bytes, AppState};
use crate::library::{ensure_library_dir, import_bytes_into_library, scan_library_dir, LibraryItem};

const MAX_HEADER_BYTES: usize = 16 * 1024;
const MAX_UPLOAD_BYTES: usize = 128 * 1024 * 1024;
const AUTO_TIMEOUT_SECS: u64 = 600;

#[derive(Default)]
pub struct LanDropState {
    inner: Mutex<Option<ActiveLanDrop>>,
}

struct ActiveLanDrop {
    info: LanDropInfo,
    shutdown_tx: watch::Sender<bool>,
    received_count: Arc<Mutex<usize>>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LanDropSharedEntry {
    pub id: String,
    pub name: String,
    pub size: u64,
    pub ext: String,
    #[serde(skip_serializing)]
    pub path: PathBuf,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LanDropInfo {
    pub running: bool,
    pub port: u16,
    pub token: String,
    pub urls: Vec<String>,
    pub primary_url: String,
    pub shared_count: usize,
    pub received_count: usize,
    pub expires_at_ms: u64,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
struct LanDropListPayload {
    app: String,
    files: Vec<LanDropListFile>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
struct LanDropListFile {
    id: String,
    name: String,
    size: u64,
    ext: String,
}

pub(crate) fn generate_one_time_token() -> String {
    let mut hex = String::with_capacity(24);
    for _ in 0..3 {
        let rs = RandomState::new();
        let mut h = rs.build_hasher();
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        h.write_u128(now);
        let v = (h.finish() & 0xFFFF_FFFF) as u32;
        hex.push_str(&format!("{v:08x}"));
    }
    hex
}

pub(crate) fn ct_eq(a: &str, b: &str) -> bool {
    let ab = a.as_bytes();
    let bb = b.as_bytes();
    if ab.len() != bb.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in ab.iter().zip(bb.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn is_private_lan_ipv4(ip: Ipv4Addr) -> bool {
    let oct = ip.octets();
    oct[0] == 192 && oct[1] == 168
        || oct[0] == 10
        || (oct[0] == 172 && (16..=31).contains(&oct[1]))
}

pub(crate) fn detect_lan_ipv4s() -> Vec<String> {
    let targets = [
        "198.51.100.1:80",
        "223.5.5.5:80",
        "192.168.1.1:80",
        "10.0.0.1:80",
    ];
    let mut ips: Vec<Ipv4Addr> = Vec::new();
    for target in targets {
        if let Ok(sock) = UdpSocket::bind("0.0.0.0:0") {
            if sock.connect(target).is_ok() {
                if let Ok(std::net::SocketAddr::V4(local)) = sock.local_addr() {
                    let ip = *local.ip();
                    if !ip.is_unspecified() && !ip.is_loopback() && !ips.contains(&ip) {
                        ips.push(ip);
                    }
                }
            }
        }
    }
    ips.sort_by_key(|ip| if is_private_lan_ipv4(*ip) { 0 } else { 1 });
    if ips.is_empty() {
        vec!["127.0.0.1".to_string()]
    } else {
        ips.into_iter().map(|ip| ip.to_string()).collect()
    }
}

fn build_shared_entries(lib_root: &Path, explicit_paths: &[String]) -> Vec<LanDropSharedEntry> {
    let mut out = Vec::new();
    let mut seen = std::collections::HashSet::new();

    for raw in explicit_paths {
        let p = PathBuf::from(raw.trim());
        if !p.is_file() {
            continue;
        }
        let key = p.to_string_lossy().replace('\\', "/").to_ascii_lowercase();
        if !seen.insert(key) {
            continue;
        }
        let name = p
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("file")
            .to_string();
        let ext = p
            .extension()
            .and_then(|e| e.to_str())
            .map(|s| s.to_ascii_lowercase())
            .unwrap_or_default();
        let size = std::fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
        out.push(LanDropSharedEntry {
            id: out.len().to_string(),
            name,
            size,
            ext,
            path: p,
        });
    }

    if let Ok(items) = scan_library_dir(lib_root) {
        for item in items.into_iter().take(200) {
            let p = PathBuf::from(&item.path);
            let key = item.path.to_ascii_lowercase();
            if !seen.insert(key) {
                continue;
            }
            out.push(LanDropSharedEntry {
                id: out.len().to_string(),
                name: item.name,
                size: item.size,
                ext: item.ext,
                path: p,
            });
        }
    }

    out
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hi = (bytes[i + 1] as char).to_digit(16);
            let lo = (bytes[i + 2] as char).to_digit(16);
            if let (Some(h), Some(l)) = (hi, lo) {
                out.push(((h << 4) | l) as u8);
                i += 3;
                continue;
            }
        } else if bytes[i] == b'+' {
            out.push(b' ');
            i += 1;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn percent_encode_utf8(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for b in input.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) struct ParsedHttpHead {
    pub method: String,
    pub path: String,
    pub query: HashMap<String, String>,
    pub content_length: usize,
}

pub(crate) fn parse_http_head(raw: &str) -> Result<ParsedHttpHead, String> {
    let mut lines = raw.split("\r\n");
    let req_line = lines.next().ok_or_else(|| "缺少请求行".to_string())?;
    let mut parts = req_line.split_whitespace();
    let method = parts
        .next()
        .ok_or_else(|| "缺少 HTTP 方法".to_string())?
        .to_ascii_uppercase();
    let target = parts
        .next()
        .ok_or_else(|| "缺少请求路径".to_string())?;

    let (path, qs) = match target.split_once('?') {
        Some((p, q)) => (p.to_string(), q),
        None => (target.to_string(), ""),
    };
    let mut query = HashMap::new();
    for pair in qs.split('&') {
        if pair.is_empty() {
            continue;
        }
        let (k, v) = match pair.split_once('=') {
            Some((kk, vv)) => (kk, vv),
            None => (pair, ""),
        };
        query.insert(percent_decode(k), percent_decode(v));
    }

    let mut content_length = 0usize;
    for line in lines {
        if line.is_empty() {
            break;
        }
        if let Some((k, v)) = line.split_once(':') {
            if k.trim().eq_ignore_ascii_case("content-length") {
                content_length = v
                    .trim()
                    .parse::<usize>()
                    .map_err(|_| "无效的 Content-Length".to_string())?;
            }
        }
    }

    Ok(ParsedHttpHead {
        method,
        path,
        query,
        content_length,
    })
}

fn mobile_drop_html(token: &str) -> String {
    let safe_token = token.replace('"', "");
    format!(
        r#"<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover" />
<title>VsMReader 局域网传书</title>
<style>
:root {{ color-scheme: light dark; --bg:#f6f8fa; --card:#fff; --fg:#1f2328; --muted:#656d76; --bd:#d0d7de; --acc:#0969da; }}
@media (prefers-color-scheme: dark) {{ :root {{ --bg:#0d1117; --card:#161b22; --fg:#e6edf3; --muted:#8b949e; --bd:#30363d; --acc:#58a6ff; }} }}
* {{ box-sizing:border-box; }}
body {{ margin:0; padding:calc(16px + env(safe-area-inset-top,0px)) 16px calc(24px + env(safe-area-inset-bottom,0px)); font-family:-apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif; background:var(--bg); color:var(--fg); }}
.wrap {{ max-width:560px; margin:0 auto; display:flex; flex-direction:column; gap:14px; }}
.card {{ background:var(--card); border:1px solid var(--bd); border-radius:14px; padding:16px; }}
h1 {{ margin:0 0 6px; font-size:20px; }}
p {{ margin:0; font-size:13px; color:var(--muted); line-height:1.5; }}
.btn {{ display:inline-flex; align-items:center; justify-content:center; width:100%; min-height:46px; border-radius:10px; border:none; background:var(--acc); color:#fff; font-size:15px; font-weight:600; margin-top:12px; cursor:pointer; }}
.status {{ margin-top:10px; font-size:13px; color:var(--muted); white-space:pre-line; }}
.list {{ display:flex; flex-direction:column; gap:8px; margin-top:10px; }}
.row {{ display:flex; align-items:center; justify-content:space-between; gap:8px; padding:10px 12px; border:1px solid var(--bd); border-radius:10px; text-decoration:none; color:var(--fg); }}
.meta {{ font-size:11px; color:var(--muted); }}
</style>
</head>
<body>
<div class="wrap">
  <div class="card">
    <h1>📲 VsMReader 局域网秒传</h1>
    <p>选择手机里的 .epub / .mobi / .azw3 / .fb2 / .md / .txt / .pdf / .docx 一键直传对方书架（局域网直连，用完即关）。</p>
    <input id="picker" type="file" multiple accept=".md,.markdown,.mdx,.txt,.epub,.mobi,.azw3,.fb2,.ipynb,.csv,.tsv,.jsonl,.docx,.html,.htm,.pdf" style="display:none" />
    <button class="btn" id="pickBtn">📤 选择文件并直传书架</button>
    <div id="status" class="status">等待选择文件…</div>
  </div>
  <div class="card">
    <h1 style="font-size:16px;">📚 对方书架 / 共享文件</h1>
    <div id="list" class="list"><p>加载中…</p></div>
  </div>
</div>
<script>
const BASE = '/d/{safe_token}';
const picker = document.getElementById('picker');
const statusEl = document.getElementById('status');
const listEl = document.getElementById('list');
document.getElementById('pickBtn').onclick = () => picker.click();
picker.onchange = async () => {{
  const files = Array.from(picker.files || []);
  if (!files.length) return;
  let ok = 0;
  for (let i = 0; i < files.length; i++) {{
    const f = files[i];
    statusEl.textContent = `正在上传 (${{i+1}}/${{files.length}})：${{f.name}}`;
    const res = await fetch(`${{BASE}}/upload?name=${{encodeURIComponent(f.name)}}`, {{
      method: 'PUT',
      headers: {{ 'Content-Type': 'application/octet-stream' }},
      body: f
    }});
    if (res.ok) ok++;
    else statusEl.textContent = `上传失败：${{f.name}} (${{await res.text()}})`;
  }}
  statusEl.textContent = `✅ 已完成：${{ok}}/${{files.length}} 个文件已存入书架`;
  picker.value = '';
  loadList();
}};
async function loadList() {{
  try {{
    const res = await fetch(`${{BASE}}/list`);
    const data = await res.json();
    const files = data.files || [];
    if (!files.length) {{ listEl.innerHTML = '<p>暂无可下载文件</p>'; return; }}
    listEl.innerHTML = '';
    for (const f of files) {{
      const a = document.createElement('a');
      a.className = 'row';
      a.href = `${{BASE}}/download/${{encodeURIComponent(f.id)}}`;
      a.innerHTML = `<span>${{f.name}}</span><span class="meta">${{(f.size/1024).toFixed(1)}} KB ↓</span>`;
      listEl.appendChild(a);
    }}
  }} catch (e) {{ listEl.innerHTML = '<p>读取列表失败</p>'; }}
}}
loadList();
</script>
</body>
</html>"#
    )
}

async fn write_http_response(
    stream: &mut TcpStream,
    status: &str,
    content_type: &str,
    extra_headers: &[(&str, String)],
    body: &[u8],
) {
    let mut head = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, PUT, POST, OPTIONS\r\nAccess-Control-Allow-Headers: Content-Type\r\n",
        body.len()
    );
    for (k, v) in extra_headers {
        head.push_str(&format!("{k}: {v}\r\n"));
    }
    head.push_str("\r\n");
    let _ = stream.write_all(head.as_bytes()).await;
    if !body.is_empty() {
        let _ = stream.write_all(body).await;
    }
    let _ = stream.flush().await;
}

async fn read_http_request(
    stream: &mut TcpStream,
) -> Result<(ParsedHttpHead, Vec<u8>), String> {
    let mut buf = Vec::with_capacity(4096);
    let mut chunk = [0u8; 4096];
    let header_end = loop {
        if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            break pos;
        }
        if buf.len() > MAX_HEADER_BYTES {
            return Err("请求头过大".to_string());
        }
        let n = stream
            .read(&mut chunk)
            .await
            .map_err(|e| format!("读取请求失败: {e}"))?;
        if n == 0 {
            return Err("连接已关闭".to_string());
        }
        buf.extend_from_slice(&chunk[..n]);
    };

    let head_str = String::from_utf8_lossy(&buf[..header_end]).into_owned();
    let head = parse_http_head(&head_str)?;
    if head.content_length > MAX_UPLOAD_BYTES {
        return Err("上传文件超过 128 MB 上限".to_string());
    }

    let mut body = buf[header_end + 4..].to_vec();
    while body.len() < head.content_length {
        let need = head.content_length - body.len();
        let to_read = need.min(chunk.len());
        let n = stream
            .read(&mut chunk[..to_read])
            .await
            .map_err(|e| format!("读取上传内容失败: {e}"))?;
        if n == 0 {
            break;
        }
        body.extend_from_slice(&chunk[..n]);
    }
    body.truncate(head.content_length);
    Ok((head, body))
}

async fn handle_connection(
    mut stream: TcpStream,
    token: String,
    lib_root: PathBuf,
    shared_entries: Arc<Mutex<Vec<LanDropSharedEntry>>>,
    received_count: Arc<Mutex<usize>>,
    on_received: Arc<dyn Fn(&LibraryItem) + Send + Sync>,
) {
    let Ok((head, body)) = tokio::time::timeout(Duration::from_secs(120), read_http_request(&mut stream))
        .await
        .unwrap_or_else(|_| Err("请求超时".to_string()))
    else {
        write_http_response(&mut stream, "400 Bad Request", "text/plain; charset=utf-8", &[], b"Bad Request").await;
        return;
    };

    if head.method == "OPTIONS" {
        write_http_response(&mut stream, "204 No Content", "text/plain", &[], b"").await;
        return;
    }

    let prefix = format!("/d/{token}");
    let rest = if head.path == prefix || head.path == format!("{prefix}/") {
        "/"
    } else if let Some(after) = head.path.strip_prefix(&format!("{prefix}/")) {
        let valid = head
            .path
            .strip_prefix("/d/")
            .and_then(|s| s.split('/').next())
            .map(|tok| ct_eq(tok, &token))
            .unwrap_or(false);
        if !valid {
            write_http_response(&mut stream, "403 Forbidden", "text/plain; charset=utf-8", &[], b"Forbidden").await;
            return;
        }
        after
    } else {
        write_http_response(&mut stream, "403 Forbidden", "text/plain; charset=utf-8", &[], b"Invalid token").await;
        return;
    };

    if head.method == "GET" && rest == "/" {
        let html = mobile_drop_html(&token);
        write_http_response(&mut stream, "200 OK", "text/html; charset=utf-8", &[], html.as_bytes()).await;
        return;
    }

    if head.method == "GET" && rest == "list" {
        let entries = shared_entries.lock().await;
        let payload = LanDropListPayload {
            app: "VsMReader".to_string(),
            files: entries
                .iter()
                .map(|e| LanDropListFile {
                    id: e.id.clone(),
                    name: e.name.clone(),
                    size: e.size,
                    ext: e.ext.clone(),
                })
                .collect(),
        };
        let json = serde_json::to_vec(&payload).unwrap_or_else(|_| b"{}".to_vec());
        write_http_response(&mut stream, "200 OK", "application/json; charset=utf-8", &[], &json).await;
        return;
    }

    if head.method == "GET" {
        if let Some(id_raw) = rest.strip_prefix("download/") {
            let id = percent_decode(id_raw);
            let target_opt = {
                let entries = shared_entries.lock().await;
                entries.iter().find(|e| e.id == id).cloned()
            };
            if let Some(ent) = target_opt {
                match read_binary_file_bytes(&ent.path, Some(MAX_UPLOAD_BYTES as u64)) {
                    Ok(bytes) => {
                        let enc = percent_encode_utf8(&ent.name);
                        let cd = format!("attachment; filename*=UTF-8''{enc}");
                        write_http_response(
                            &mut stream,
                            "200 OK",
                            "application/octet-stream",
                            &[("Content-Disposition", cd)],
                            &bytes,
                        )
                        .await;
                        return;
                    }
                    Err(e) => {
                        write_http_response(&mut stream, "404 Not Found", "text/plain; charset=utf-8", &[], e.as_bytes()).await;
                        return;
                    }
                }
            }
            write_http_response(&mut stream, "404 Not Found", "text/plain; charset=utf-8", &[], b"File not found").await;
            return;
        }
    }

    if (head.method == "PUT" || head.method == "POST") && rest == "upload" {
        let name = head
            .query
            .get("name")
            .cloned()
            .unwrap_or_else(|| "uploaded.md".to_string());
        match import_bytes_into_library(&lib_root, &name, &body, None, false) {
            Ok(item) => {
                {
                    let mut c = received_count.lock().await;
                    *c += 1;
                }
                {
                    let mut entries = shared_entries.lock().await;
                    if !entries.iter().any(|e| e.path == Path::new(&item.path)) {
                        let next_id = entries.len().to_string();
                        entries.push(LanDropSharedEntry {
                            id: next_id,
                            name: item.name.clone(),
                            size: item.size,
                            ext: item.ext.clone(),
                            path: PathBuf::from(&item.path),
                        });
                    }
                }
                on_received(&item);
                let json = serde_json::to_vec(&serde_json::json!({ "ok": true, "item": item }))
                    .unwrap_or_else(|_| br#"{"ok":true}"#.to_vec());
                write_http_response(&mut stream, "200 OK", "application/json; charset=utf-8", &[], &json).await;
                return;
            }
            Err(e) => {
                write_http_response(&mut stream, "400 Bad Request", "text/plain; charset=utf-8", &[], e.as_bytes()).await;
                return;
            }
        }
    }

    write_http_response(&mut stream, "404 Not Found", "text/plain; charset=utf-8", &[], b"Not Found").await;
}

pub(crate) async fn spawn_lan_drop_server(
    bind_addr: &str,
    lib_root: PathBuf,
    explicit_paths: Vec<String>,
    timeout_secs: u64,
    on_received: Arc<dyn Fn(&LibraryItem) + Send + Sync>,
) -> Result<(LanDropInfo, watch::Sender<bool>, Arc<Mutex<usize>>), String> {
    let listener = TcpListener::bind(bind_addr)
        .await
        .map_err(|e| format!("启动局域网传书端口失败: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("获取监听端口失败: {e}"))?
        .port();
    let token = generate_one_time_token();
    let ips = if bind_addr.starts_with("127.0.0.1") {
        vec!["127.0.0.1".to_string()]
    } else {
        detect_lan_ipv4s()
    };
    let urls: Vec<String> = ips
        .iter()
        .map(|ip| format!("http://{ip}:{port}/d/{token}"))
        .collect();
    let primary_url = urls.first().cloned().unwrap_or_default();

    let entries = build_shared_entries(&lib_root, &explicit_paths);
    let shared_count = entries.len();
    let shared_arc = Arc::new(Mutex::new(entries));
    let received_count = Arc::new(Mutex::new(0usize));
    let (shutdown_tx, mut shutdown_rx) = watch::channel(false);

    let now_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let info = LanDropInfo {
        running: true,
        port,
        token: token.clone(),
        urls,
        primary_url,
        shared_count,
        received_count: 0,
        expires_at_ms: now_ms + timeout_secs * 1000,
    };

    let received_clone = received_count.clone();
    tokio::spawn(async move {
        let deadline = tokio::time::sleep(Duration::from_secs(timeout_secs));
        tokio::pin!(deadline);
        loop {
            tokio::select! {
                _ = &mut deadline => break,
                changed = shutdown_rx.changed() => {
                    if changed.is_err() || *shutdown_rx.borrow() {
                        break;
                    }
                }
                accepted = listener.accept() => {
                    let Ok((stream, _addr)) = accepted else {
                        break;
                    };
                    let tok = token.clone();
                    let lib = lib_root.clone();
                    let sh = shared_arc.clone();
                    let rc = received_clone.clone();
                    let cb = on_received.clone();
                    tokio::spawn(async move {
                        handle_connection(stream, tok, lib, sh, rc, cb).await;
                    });
                }
            }
        }
    });

    Ok((info, shutdown_tx, received_count))
}

#[tauri::command]
pub async fn lan_drop_start(
    app: AppHandle,
    state: State<'_, AppState>,
    drop_state: State<'_, LanDropState>,
    shared_paths: Option<Vec<String>>,
) -> Result<LanDropInfo, String> {
    let mut guard = drop_state.inner.lock().await;
    if let Some(old) = guard.take() {
        let _ = old.shutdown_tx.send(true);
    }
    let lib_root = ensure_library_dir(&app_root_data_dir(&app, state.portable))?;
    let app_clone = app.clone();
    let on_received = Arc::new(move |item: &LibraryItem| {
        let _ = app_clone.emit("lan-drop-received", item);
    });
    let (info, shutdown_tx, received_count) = spawn_lan_drop_server(
        "0.0.0.0:0",
        lib_root,
        shared_paths.unwrap_or_default(),
        AUTO_TIMEOUT_SECS,
        on_received,
    )
    .await?;
    *guard = Some(ActiveLanDrop {
        info: info.clone(),
        shutdown_tx,
        received_count,
    });
    Ok(info)
}

#[tauri::command]
pub async fn lan_drop_stop(drop_state: State<'_, LanDropState>) -> Result<bool, String> {
    let mut guard = drop_state.inner.lock().await;
    if let Some(old) = guard.take() {
        let _ = old.shutdown_tx.send(true);
        return Ok(true);
    }
    Ok(false)
}

#[tauri::command]
pub async fn lan_drop_status(drop_state: State<'_, LanDropState>) -> Result<LanDropInfo, String> {
    let guard = drop_state.inner.lock().await;
    if let Some(active) = guard.as_ref() {
        let mut info = active.info.clone();
        info.received_count = *active.received_count.lock().await;
        return Ok(info);
    }
    Ok(LanDropInfo {
        running: false,
        port: 0,
        token: String::new(),
        urls: Vec::new(),
        primary_url: String::new(),
        shared_count: 0,
        received_count: 0,
        expires_at_ms: 0,
    })
}

fn normalize_peer_base_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim().trim_end_matches('/');
    if !(trimmed.starts_with("http://") || trimmed.starts_with("https://")) {
        return Err("请填写完整的局域网地址（例如 http://192.168.1.10:12345/d/...）".to_string());
    }
    if !trimmed.contains("/d/") {
        return Err("地址中缺少一次性传书令牌路径 /d/<token>".to_string());
    }
    Ok(trimmed.to_string())
}

#[tauri::command]
pub async fn lan_drop_pull_to_library(
    app: AppHandle,
    state: State<'_, AppState>,
    peer_url: String,
    file_ids: Option<Vec<String>>,
) -> Result<Vec<LibraryItem>, String> {
    let base = normalize_peer_base_url(&peer_url)?;
    let lib_root = ensure_library_dir(&app_root_data_dir(&app, state.portable))?;
    let client = build_http_client(&base, None, 60)?;

    let list_url = format!("{base}/list");
    let resp = client
        .get(&list_url)
        .send()
        .await
        .map_err(|e| format!("连接对端失败: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("获取对端文件列表失败: HTTP {}", resp.status()));
    }
    let payload: LanDropListPayload = resp
        .json()
        .await
        .map_err(|e| format!("解析对端文件列表失败: {e}"))?;

    let filter = file_ids.unwrap_or_default();
    let mut imported = Vec::new();
    for f in payload.files {
        if !filter.is_empty() && !filter.iter().any(|id| id == &f.id) {
            continue;
        }
        let dl_url = format!("{base}/download/{}", percent_encode_utf8(&f.id));
        let dl_resp = client
            .get(&dl_url)
            .send()
            .await
            .map_err(|e| format!("下载 {} 失败: {e}", f.name))?;
        if !dl_resp.status().is_success() {
            continue;
        }
        let bytes = dl_resp
            .bytes()
            .await
            .map_err(|e| format!("读取 {} 内容失败: {e}", f.name))?;
        if let Ok(item) = import_bytes_into_library(&lib_root, &f.name, &bytes, None, false) {
            imported.push(item);
        }
    }
    Ok(imported)
}

#[tauri::command]
pub async fn lan_drop_push_to_peer(
    peer_url: String,
    file_paths: Vec<String>,
) -> Result<usize, String> {
    let base = normalize_peer_base_url(&peer_url)?;
    let client = build_http_client(&base, None, 60)?;
    let mut sent = 0usize;
    for raw_path in file_paths {
        let p = Path::new(&raw_path);
        let name = p
            .file_name()
            .and_then(|n| n.to_str())
            .ok_or_else(|| format!("无法识别文件名: {raw_path}"))?;
        let bytes = read_binary_file_bytes(p, Some(MAX_UPLOAD_BYTES as u64))?;
        let url = format!("{base}/upload?name={}", percent_encode_utf8(name));
        let resp = client
            .put(&url)
            .header("Content-Type", "application/octet-stream")
            .body(bytes)
            .send()
            .await
            .map_err(|e| format!("推送 {name} 失败: {e}"))?;
        if !resp.status().is_success() {
            let status = resp.status();
            let err_txt = resp.text().await.unwrap_or_default();
            return Err(format!("推送 {name} 失败: HTTP {status} {err_txt}"));
        }
        sent += 1;
    }
    Ok(sent)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn token_generation_and_ct_eq() {
        let t1 = generate_one_time_token();
        let t2 = generate_one_time_token();
        assert_eq!(t1.len(), 24);
        assert!(t1.bytes().all(|b| b.is_ascii_hexdigit()));
        assert!(ct_eq(&t1, &t1));
        assert!(!ct_eq(&t1, "000000000000000000000000"));
        assert!(!ct_eq(&t1, "short"));
        // 至少格式稳定且两次生成不同概率极大
        let _ = t2;
    }

    #[test]
    fn parse_http_head_parses_query_and_length() {
        let raw = "PUT /d/abc/upload?name=%E4%B8%89%E4%BD%93.epub HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Length: 42\r\n";
        let h = parse_http_head(raw).unwrap();
        assert_eq!(h.method, "PUT");
        assert_eq!(h.path, "/d/abc/upload");
        assert_eq!(h.query.get("name").map(String::as_str), Some("三体.epub"));
        assert_eq!(h.content_length, 42);
    }

    #[tokio::test]
    async fn lan_drop_server_end_to_end_roundtrip_and_token_guard() {
        let lib = std::env::temp_dir().join(format!("vsmreader_landrop_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&lib);
        fs::create_dir_all(&lib).unwrap();

        let seed = lib.join("seed.md");
        fs::write(&seed, b"# Seed Book\nhello").unwrap();

        let received = Arc::new(Mutex::new(Vec::<String>::new()));
        let recv_cb = received.clone();
        let (info, shutdown_tx, recv_count) = spawn_lan_drop_server(
            "127.0.0.1:0",
            lib.clone(),
            vec![seed.to_string_lossy().into_owned()],
            30,
            Arc::new(move |item| {
                if let Ok(mut g) = recv_cb.try_lock() {
                    g.push(item.name.clone());
                }
            }),
        )
        .await
        .unwrap();

        let client = reqwest::Client::builder().no_proxy().build().unwrap();

        // 1. 非法 Token 必须 403
        let bad = client
            .get(format!("http://127.0.0.1:{}/d/wrongtoken/list", info.port))
            .send()
            .await
            .unwrap();
        assert_eq!(bad.status(), reqwest::StatusCode::FORBIDDEN);

        // 2. 合法 /list 包含 seed.md
        let list: LanDropListPayload = client
            .get(format!("{}/list", info.primary_url))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(list.app, "VsMReader");
        assert!(list.files.iter().any(|f| f.name == "seed.md"));

        // 3. PUT /upload 写入临时书架目录
        let upload_bytes = b"# Mobile Note\nfrom phone";
        let up = client
            .put(format!("{}/upload?name=mobile_note.md", info.primary_url))
            .body(upload_bytes.to_vec())
            .send()
            .await
            .unwrap();
        assert_eq!(up.status(), reqwest::StatusCode::OK);
        assert_eq!(*recv_count.lock().await, 1);
        assert!(lib.join("mobile_note.md").is_file());

        // 4. GET /download/0 字节完整一致
        let dl = client
            .get(format!("{}/download/0", info.primary_url))
            .send()
            .await
            .unwrap()
            .bytes()
            .await
            .unwrap();
        assert_eq!(&dl[..], b"# Seed Book\nhello");

        let _ = shutdown_tx.send(true);
        let _ = fs::remove_dir_all(&lib);
    }
}
