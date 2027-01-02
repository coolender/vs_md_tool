use reqwest::Method;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, State};

use crate::ai::build_http_client;
use crate::commands::{app_root_data_dir, encode_base64, write_file_atomic, AppState};
use crate::library::{ensure_library_dir, scan_library_dir};

const MAX_WEBDAV_EBOOK_BYTES: u64 = 64 * 1024 * 1024;
const PROGRESS_FILES: [&str; 2] = ["ebook_progress.json", "tts_progress.json"];

#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct WebDavConfig {
    pub base_url: String,
    pub username: String,
    pub password: String,
    #[serde(default = "default_remote_folder")]
    pub remote_folder: String,
    #[serde(default)]
    pub sync_ebooks: bool,
    #[serde(default)]
    pub proxy_url: Option<String>,
}

fn default_remote_folder() -> String {
    "VsMReader".to_string()
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct WebDavTestResult {
    pub ok: bool,
    pub root_url: String,
    pub status: u16,
    pub entry_count: usize,
    pub message: String,
}

#[derive(Serialize, Deserialize, Debug, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct WebDavSyncSummary {
    pub uploaded: usize,
    pub downloaded: usize,
    pub conflicts_backed_up: usize,
    pub progress_merged: usize,
    pub skipped: usize,
    pub synced_at_ms: u64,
    pub errors: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct WebDavRemoteEntry {
    pub rel_path: String,
    pub is_dir: bool,
    pub size: u64,
    pub etag: String,
    pub last_modified: String,
}

#[derive(Serialize, Deserialize, Debug, Clone, Default)]
struct SyncManifest {
    files: HashMap<String, ManifestEntry>,
}

#[derive(Serialize, Deserialize, Debug, Clone, Default)]
struct ManifestEntry {
    local_size: u64,
    local_mtime_ms: u64,
    remote_etag: String,
    remote_size: u64,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn config_file_path(app: &AppHandle, portable: bool) -> PathBuf {
    app_root_data_dir(app, portable).join("webdav_config.json")
}

fn manifest_file_path(data_dir: &Path) -> PathBuf {
    data_dir.join("webdav_manifest.json")
}

fn basic_auth_header(username: &str, password: &str) -> String {
    let raw = format!("{username}:{password}");
    format!("Basic {}", encode_base64(raw.as_bytes()))
}

pub(crate) fn encode_dav_path(rel_path: &str) -> String {
    rel_path
        .replace('\\', "/")
        .split('/')
        .filter(|seg| !seg.is_empty())
        .map(|seg| {
            let mut out = String::with_capacity(seg.len());
            for b in seg.bytes() {
                if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
                    out.push(b as char);
                } else {
                    out.push_str(&format!("%{b:02X}"));
                }
            }
            out
        })
        .collect::<Vec<_>>()
        .join("/")
}

pub(crate) fn decode_percent(s: &str) -> String {
    let bytes = s.as_bytes();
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
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

pub(crate) fn normalize_webdav_root_url(
    base_url: &str,
    remote_folder: &str,
) -> Result<String, String> {
    let base = base_url.trim().trim_end_matches('/');
    if !(base.starts_with("http://") || base.starts_with("https://")) {
        return Err("WebDAV 地址必须以 https:// 或 http:// 开头".to_string());
    }
    let folder = remote_folder
        .trim()
        .replace('\\', "/")
        .trim_matches('/')
        .to_string();
    if folder.is_empty() {
        return Ok(format!("{base}/"));
    }
    if folder.split('/').any(|s| s == ".." || s.is_empty()) {
        return Err("远端同步目录不能包含 '..' 或空路径段".to_string());
    }
    Ok(format!("{base}/{}/", encode_dav_path(&folder)))
}

fn url_path_of(url: &str) -> String {
    let after_scheme = url
        .split_once("://")
        .map(|(_, rest)| rest)
        .unwrap_or(url);
    let path = after_scheme
        .find('/')
        .map(|i| &after_scheme[i..])
        .unwrap_or("/");
    let decoded = decode_percent(path);
    let trimmed = decoded.trim_end_matches('/');
    if trimmed.is_empty() {
        "/".to_string()
    } else {
        trimmed.to_string()
    }
}

fn extract_href_path(href: &str) -> String {
    let clean = href.trim();
    if clean.starts_with("http://") || clean.starts_with("https://") {
        url_path_of(clean)
    } else {
        let dec = decode_percent(clean);
        let t = dec.trim_end_matches('/');
        if t.is_empty() {
            "/".to_string()
        } else {
            t.to_string()
        }
    }
}

fn find_tag_blocks<'a>(xml: &'a str, local_name: &str) -> Vec<&'a str> {
    let mut blocks = Vec::new();
    let lower = xml.to_ascii_lowercase();
    let needle = local_name.to_ascii_lowercase();
    let mut pos = 0usize;

    while pos < xml.len() {
        let Some(lt) = xml[pos..].find('<') else {
            break;
        };
        let open_start = pos + lt;
        if xml[open_start..].starts_with("</") || xml[open_start..].starts_with("<?") {
            pos = open_start + 2;
            continue;
        }
        let Some(gt_rel) = xml[open_start..].find('>') else {
            break;
        };
        let open_end = open_start + gt_rel;
        let tag_header = &lower[open_start + 1..open_end];
        let tag_name_full = tag_header
            .split_whitespace()
            .next()
            .unwrap_or("")
            .trim_end_matches('/');
        let local = tag_name_full
            .rsplit_once(':')
            .map(|(_, r)| r)
            .unwrap_or(tag_name_full);

        if local != needle {
            pos = open_end + 1;
            continue;
        }
        if tag_header.trim_end().ends_with('/') {
            blocks.push("");
            pos = open_end + 1;
            continue;
        }

        // 查找匹配的闭标签（支持不同命名空间前缀）
        let mut search_from = open_end + 1;
        let mut found_end = None;
        while search_from < xml.len() {
            let Some(clt) = xml[search_from..].find("</") else {
                break;
            };
            let cstart = search_from + clt;
            let Some(cgt_rel) = xml[cstart..].find('>') else {
                break;
            };
            let cend = cstart + cgt_rel;
            let cname_full = lower[cstart + 2..cend].trim();
            let clocal = cname_full
                .rsplit_once(':')
                .map(|(_, r)| r)
                .unwrap_or(cname_full);
            if clocal == needle {
                found_end = Some((cstart, cend + 1));
                break;
            }
            search_from = cend + 1;
        }
        if let Some((inner_end, next_pos)) = found_end {
            blocks.push(&xml[open_end + 1..inner_end]);
            pos = next_pos;
        } else {
            pos = open_end + 1;
        }
    }
    blocks
}

fn first_tag_text(xml: &str, local_name: &str) -> Option<String> {
    let inner = find_tag_blocks(xml, local_name).into_iter().next()?;
    let trimmed = inner.trim();
    if trimmed.is_empty() {
        return Some(String::new());
    }
    let unesc = trimmed
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'");
    Some(unesc)
}

fn has_collection_tag(prop_xml: &str) -> bool {
    let lower = prop_xml.to_ascii_lowercase();
    let mut pos = 0usize;
    while let Some(rel) = lower[pos..].find("collection") {
        let idx = pos + rel;
        let prev = if idx > 0 { lower.as_bytes()[idx - 1] } else { 0 };
        let after = lower.as_bytes().get(idx + 10).copied().unwrap_or(0);
        if matches!(prev, b'<' | b':')
            && matches!(after, b'>' | b'/' | b' ' | b'\t' | b'\r' | b'\n')
        {
            return true;
        }
        pos = idx + 10;
    }
    false
}

pub(crate) fn parse_propfind_xml(xml: &str, base_href_path: &str) -> Vec<WebDavRemoteEntry> {
    let norm_base = extract_href_path(base_href_path);
    let mut out = Vec::new();
    for resp_block in find_tag_blocks(xml, "response") {
        let Some(href_raw) = first_tag_text(resp_block, "href") else {
            continue;
        };
        let entry_path = extract_href_path(&href_raw);
        if entry_path.eq_ignore_ascii_case(&norm_base) {
            continue;
        }
        let rel = if norm_base == "/" {
            entry_path.trim_start_matches('/').to_string()
        } else if let Some(after) = entry_path.strip_prefix(&format!("{norm_base}/")) {
            after.to_string()
        } else {
            continue;
        };
        if rel.is_empty() {
            continue;
        }

        // 只采纳 HTTP 200 OK 的 propstat，忽略 404 propstat
        let propstats = find_tag_blocks(resp_block, "propstat");
        let mut chosen_prop: Option<&str> = None;
        for ps in propstats {
            let status = first_tag_text(ps, "status").unwrap_or_default();
            if status.contains(" 200") || status.is_empty() {
                chosen_prop = find_tag_blocks(ps, "prop").into_iter().next();
                if chosen_prop.is_some() {
                    break;
                }
            }
        }
        let Some(prop_xml) = chosen_prop else {
            continue;
        };
        let is_dir = href_raw.trim_end().ends_with('/') || has_collection_tag(prop_xml);
        let size = first_tag_text(prop_xml, "getcontentlength")
            .and_then(|s| s.trim().parse::<u64>().ok())
            .unwrap_or(0);
        let etag = first_tag_text(prop_xml, "getetag")
            .unwrap_or_default()
            .trim()
            .trim_matches('"')
            .to_string();
        let last_modified = first_tag_text(prop_xml, "getlastmodified")
            .unwrap_or_default()
            .trim()
            .to_string();
        out.push(WebDavRemoteEntry {
            rel_path: rel,
            is_dir,
            size,
            etag,
            last_modified,
        });
    }
    out
}

pub(crate) fn merge_progress_json(local_raw: &str, remote_raw: &str) -> (String, usize) {
    let local_obj = serde_json::from_str::<Value>(local_raw)
        .ok()
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default();
    let remote_obj = serde_json::from_str::<Value>(remote_raw)
        .ok()
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default();

    let mut merged = Map::new();
    let mut keys: HashSet<String> = HashSet::new();
    for k in local_obj.keys() {
        keys.insert(k.clone());
    }
    for k in remote_obj.keys() {
        keys.insert(k.clone());
    }

    let mut sorted_keys: Vec<String> = keys.into_iter().collect();
    sorted_keys.sort();

    for k in sorted_keys {
        match (local_obj.get(&k), remote_obj.get(&k)) {
            (Some(lv), Some(rv)) => {
                let lt = lv.get("updatedAt").and_then(|v| v.as_u64()).unwrap_or(0);
                let rt = rv.get("updatedAt").and_then(|v| v.as_u64()).unwrap_or(0);
                if rt > lt {
                    merged.insert(k, rv.clone());
                } else {
                    merged.insert(k, lv.clone());
                }
            }
            (Some(lv), None) => {
                merged.insert(k, lv.clone());
            }
            (None, Some(rv)) => {
                merged.insert(k, rv.clone());
            }
            (None, None) => {}
        }
    }

    let count = merged.len();
    let out = serde_json::to_string_pretty(&Value::Object(merged)).unwrap_or_else(|_| "{}".to_string());
    (out, count)
}

async fn dav_mkcol(client: &reqwest::Client, url: &str, auth: &str) -> Result<(), String> {
    let method = Method::from_bytes(b"MKCOL").unwrap();
    let resp = client
        .request(method, url)
        .header("Authorization", auth)
        .send()
        .await
        .map_err(|e| format!("创建远端目录失败 ({url}): {e}"))?;
    let code = resp.status().as_u16();
    if matches!(code, 200 | 201 | 204 | 301 | 302 | 405) {
        Ok(())
    } else {
        Err(format!("MKCOL 失败 ({url}): HTTP {code}"))
    }
}

async fn ensure_remote_dirs(
    client: &reqwest::Client,
    root_url: &str,
    auth: &str,
    rel_dir: &str,
    created_cache: &mut HashSet<String>,
) -> Result<(), String> {
    if !created_cache.contains("") {
        dav_mkcol(client, root_url, auth).await?;
        created_cache.insert(String::new());
    }
    let mut acc = String::new();
    for seg in rel_dir.replace('\\', "/").split('/') {
        if seg.is_empty() {
            continue;
        }
        if !acc.is_empty() {
            acc.push('/');
        }
        acc.push_str(seg);
        if created_cache.contains(&acc) {
            continue;
        }
        let full = format!("{root_url}{}/", encode_dav_path(&acc));
        dav_mkcol(client, &full, auth).await?;
        created_cache.insert(acc.clone());
    }
    Ok(())
}

async fn dav_propfind_depth1(
    client: &reqwest::Client,
    dir_url: &str,
    auth: &str,
) -> Result<Vec<WebDavRemoteEntry>, String> {
    let method = Method::from_bytes(b"PROPFIND").unwrap();
    let body = r#"<?xml version="1.0" encoding="utf-8"?>
<d:propfind xmlns:d="DAV:">
  <d:prop>
    <d:resourcetype/>
    <d:getcontentlength/>
    <d:getetag/>
    <d:getlastmodified/>
  </d:prop>
</d:propfind>"#;
    let resp = client
        .request(method, dir_url)
        .header("Authorization", auth)
        .header("Depth", "1")
        .header("Content-Type", "application/xml; charset=utf-8")
        .body(body)
        .send()
        .await
        .map_err(|e| format!("PROPFIND 请求失败 ({dir_url}): {e}"))?;
    let status = resp.status();
    if status.as_u16() == 404 {
        return Ok(Vec::new());
    }
    if !(status.is_success() || status.as_u16() == 207) {
        return Err(format!("WebDAV 目录读取失败: HTTP {status}"));
    }
    let xml = resp
        .text()
        .await
        .map_err(|e| format!("读取 PROPFIND 响应失败: {e}"))?;
    Ok(parse_propfind_xml(&xml, &url_path_of(dir_url)))
}

async fn dav_get_bytes(
    client: &reqwest::Client,
    url: &str,
    auth: &str,
) -> Result<Option<(Vec<u8>, String)>, String> {
    let resp = client
        .get(url)
        .header("Authorization", auth)
        .send()
        .await
        .map_err(|e| format!("WebDAV 下载失败 ({url}): {e}"))?;
    if resp.status().as_u16() == 404 {
        return Ok(None);
    }
    if !resp.status().is_success() {
        return Err(format!("WebDAV 下载失败: HTTP {}", resp.status()));
    }
    let etag = resp
        .headers()
        .get("etag")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .trim()
        .trim_matches('"')
        .to_string();
    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("读取下载内容失败: {e}"))?;
    Ok(Some((bytes.to_vec(), etag)))
}

async fn dav_put_bytes(
    client: &reqwest::Client,
    url: &str,
    auth: &str,
    bytes: Vec<u8>,
) -> Result<String, String> {
    let resp = client
        .put(url)
        .header("Authorization", auth)
        .body(bytes)
        .send()
        .await
        .map_err(|e| format!("WebDAV 上传失败 ({url}): {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("WebDAV 上传失败: HTTP {}", resp.status()));
    }
    Ok(resp
        .headers()
        .get("etag")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .trim()
        .trim_matches('"')
        .to_string())
}

async fn list_remote_files_recursive(
    client: &reqwest::Client,
    root_url: &str,
    auth: &str,
) -> Result<HashMap<String, WebDavRemoteEntry>, String> {
    let mut map = HashMap::new();
    let mut queue = vec![String::new()];
    let mut visited = HashSet::new();

    while let Some(sub) = queue.pop() {
        if !visited.insert(sub.clone()) {
            continue;
        }
        let dir_url = if sub.is_empty() {
            root_url.to_string()
        } else {
            format!("{root_url}{}/", encode_dav_path(&sub))
        };
        let entries = dav_propfind_depth1(client, &dir_url, auth).await?;
        for mut ent in entries {
            let full_rel = if sub.is_empty() {
                ent.rel_path.clone()
            } else {
                format!("{sub}/{}", ent.rel_path)
            };
            if full_rel.starts_with("_vsm_meta") {
                continue;
            }
            if ent.is_dir {
                if visited.len() < 128 {
                    queue.push(full_rel);
                }
            } else {
                ent.rel_path = full_rel.clone();
                map.insert(full_rel, ent);
            }
        }
    }
    Ok(map)
}

fn is_syncable_ext(path_str: &str, sync_ebooks: bool) -> bool {
    let ext = Path::new(path_str)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    if matches!(ext.as_str(), "md" | "markdown" | "mdx" | "txt") {
        return true;
    }
    if sync_ebooks {
        return crate::commands::STARTUP_EXTS.contains(&ext.as_str());
    }
    false
}

fn backup_conflict_file(local_path: &Path) {
    let parent = local_path.parent().unwrap_or_else(|| Path::new("."));
    let stem = local_path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("note");
    let ext = local_path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("md");
    let ts = now_ms() / 1000;
    let backup = parent.join(format!("{stem}.conflict-{ts}.{ext}"));
    if let Ok(bytes) = fs::read(local_path) {
        let _ = write_file_atomic(&backup, &bytes);
    }
}

pub(crate) async fn sync_vault_with_webdav(
    data_dir: &Path,
    config: &WebDavConfig,
) -> Result<WebDavSyncSummary, String> {
    let root_url = normalize_webdav_root_url(&config.base_url, &config.remote_folder)?;
    let client = build_http_client(&root_url, config.proxy_url.as_deref(), 45)?;
    let auth = basic_auth_header(&config.username, &config.password);
    let lib_root = ensure_library_dir(data_dir)?;

    let mut summary = WebDavSyncSummary {
        synced_at_ms: now_ms(),
        ..Default::default()
    };
    let mut created_dirs = HashSet::new();
    ensure_remote_dirs(&client, &root_url, &auth, "_vsm_meta", &mut created_dirs).await?;

    // 1. 双向合并阅读进度与听书断点
    for fname in PROGRESS_FILES {
        let local_path = data_dir.join(fname);
        let remote_url = format!("{root_url}_vsm_meta/{fname}");
        let local_raw = fs::read_to_string(&local_path).unwrap_or_default();
        let remote_raw = match dav_get_bytes(&client, &remote_url, &auth).await {
            Ok(Some((b, _))) => String::from_utf8_lossy(&b).into_owned(),
            Ok(None) => String::new(),
            Err(e) => {
                summary.errors.push(e);
                continue;
            }
        };
        if local_raw.trim().is_empty() && remote_raw.trim().is_empty() {
            continue;
        }
        let (merged, count) = merge_progress_json(&local_raw, &remote_raw);
        let _ = write_file_atomic(&local_path, merged.as_bytes());
        if merged != remote_raw {
            if let Err(e) = dav_put_bytes(&client, &remote_url, &auth, merged.into_bytes()).await {
                summary.errors.push(e);
            }
        }
        summary.progress_merged += count;
    }

    // 2. 扫描本地与远端文件 + manifest
    let mpath = manifest_file_path(data_dir);
    let mut manifest: SyncManifest = fs::read_to_string(&mpath)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();

    let local_items = scan_library_dir(&lib_root)?;
    let local_map: HashMap<String, _> = local_items
        .into_iter()
        .filter(|it| is_syncable_ext(&it.rel_path, config.sync_ebooks))
        .map(|it| (it.rel_path.clone(), it))
        .collect();
    let remote_map = list_remote_files_recursive(&client, &root_url, &auth).await?;

    let mut all_keys: HashSet<String> = HashSet::new();
    for k in local_map.keys() {
        all_keys.insert(k.clone());
    }
    for (k, v) in &remote_map {
        if is_syncable_ext(k, config.sync_ebooks) && v.size <= MAX_WEBDAV_EBOOK_BYTES {
            all_keys.insert(k.clone());
        }
    }
    let mut sorted: Vec<String> = all_keys.into_iter().collect();
    sorted.sort();

    for rel in sorted {
        let local_opt = local_map.get(&rel);
        let remote_opt = remote_map.get(&rel);
        let prev = manifest.files.get(&rel);

        if let Some(l) = local_opt {
            if l.size > MAX_WEBDAV_EBOOK_BYTES {
                summary.skipped += 1;
                continue;
            }
        }

        let remote_url = format!("{root_url}{}", encode_dav_path(&rel));
        let local_path = lib_root.join(rel.replace('/', std::path::MAIN_SEPARATOR_STR));

        match (local_opt, remote_opt) {
            (Some(l), None) => {
                if let Some(parent) = Path::new(&rel).parent() {
                    let ps = parent.to_string_lossy().replace('\\', "/");
                    if !ps.is_empty() {
                        let _ = ensure_remote_dirs(&client, &root_url, &auth, &ps, &mut created_dirs).await;
                    }
                }
                match fs::read(&local_path) {
                    Ok(bytes) => match dav_put_bytes(&client, &remote_url, &auth, bytes).await {
                        Ok(etag) => {
                            manifest.files.insert(
                                rel,
                                ManifestEntry {
                                    local_size: l.size,
                                    local_mtime_ms: l.modified_ms,
                                    remote_etag: etag,
                                    remote_size: l.size,
                                },
                            );
                            summary.uploaded += 1;
                        }
                        Err(e) => summary.errors.push(e),
                    },
                    Err(e) => summary.errors.push(format!("读取本地文件失败 {rel}: {e}")),
                }
            }
            (None, Some(r)) => match dav_get_bytes(&client, &remote_url, &auth).await {
                Ok(Some((bytes, etag))) => {
                    if write_file_atomic(&local_path, &bytes).is_ok() {
                        let mtime = fs::metadata(&local_path)
                            .ok()
                            .and_then(|m| m.modified().ok())
                            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                            .map(|d| d.as_millis() as u64)
                            .unwrap_or(0);
                        manifest.files.insert(
                            rel,
                            ManifestEntry {
                                local_size: bytes.len() as u64,
                                local_mtime_ms: mtime,
                                remote_etag: if etag.is_empty() { r.etag.clone() } else { etag },
                                remote_size: bytes.len() as u64,
                            },
                        );
                        summary.downloaded += 1;
                    }
                }
                Ok(None) => summary.skipped += 1,
                Err(e) => summary.errors.push(e),
            },
            (Some(l), Some(r)) => {
                let local_changed = match prev {
                    Some(p) => p.local_size != l.size || p.local_mtime_ms != l.modified_ms,
                    None => l.size != r.size,
                };
                let remote_changed = match prev {
                    Some(p) => {
                        (!p.remote_etag.is_empty() && !r.etag.is_empty() && p.remote_etag != r.etag)
                            || p.remote_size != r.size
                    }
                    None => l.size != r.size,
                };

                if !local_changed && !remote_changed {
                    summary.skipped += 1;
                    continue;
                }
                if local_changed && !remote_changed {
                    if let Ok(bytes) = fs::read(&local_path) {
                        match dav_put_bytes(&client, &remote_url, &auth, bytes).await {
                            Ok(etag) => {
                                manifest.files.insert(
                                    rel,
                                    ManifestEntry {
                                        local_size: l.size,
                                        local_mtime_ms: l.modified_ms,
                                        remote_etag: etag,
                                        remote_size: l.size,
                                    },
                                );
                                summary.uploaded += 1;
                            }
                            Err(e) => summary.errors.push(e),
                        }
                    }
                } else {
                    // 仅远端修改，或双端均修改（冲突时先备份本地副本避免丢稿）
                    if local_changed && remote_changed {
                        backup_conflict_file(&local_path);
                        summary.conflicts_backed_up += 1;
                    }
                    match dav_get_bytes(&client, &remote_url, &auth).await {
                        Ok(Some((bytes, etag))) => {
                            if write_file_atomic(&local_path, &bytes).is_ok() {
                                let mtime = fs::metadata(&local_path)
                                    .ok()
                                    .and_then(|m| m.modified().ok())
                                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                                    .map(|d| d.as_millis() as u64)
                                    .unwrap_or(0);
                                manifest.files.insert(
                                    rel,
                                    ManifestEntry {
                                        local_size: bytes.len() as u64,
                                        local_mtime_ms: mtime,
                                        remote_etag: if etag.is_empty() { r.etag.clone() } else { etag },
                                        remote_size: bytes.len() as u64,
                                    },
                                );
                                summary.downloaded += 1;
                            }
                        }
                        Ok(None) => summary.skipped += 1,
                        Err(e) => summary.errors.push(e),
                    }
                }
            }
            (None, None) => {}
        }
    }

    if let Ok(json) = serde_json::to_string_pretty(&manifest) {
        let _ = write_file_atomic(&mpath, json.as_bytes());
    }
    Ok(summary)
}

#[tauri::command]
pub fn webdav_load_config(app: AppHandle, state: State<AppState>) -> Option<WebDavConfig> {
    let path = config_file_path(&app, state.portable);
    fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str::<WebDavConfig>(&s).ok())
}

#[tauri::command]
pub fn webdav_save_config(
    app: AppHandle,
    state: State<AppState>,
    config: WebDavConfig,
) -> Result<bool, String> {
    let path = config_file_path(&app, state.portable);
    let json = serde_json::to_string_pretty(&config)
        .map_err(|e| format!("序列化 WebDAV 配置失败: {e}"))?;
    write_file_atomic(&path, json.as_bytes())?;
    Ok(true)
}

#[tauri::command]
pub async fn webdav_test_connection(config: WebDavConfig) -> Result<WebDavTestResult, String> {
    let root_url = normalize_webdav_root_url(&config.base_url, &config.remote_folder)?;
    let client = build_http_client(&root_url, config.proxy_url.as_deref(), 20)?;
    let auth = basic_auth_header(&config.username, &config.password);
    let method = Method::from_bytes(b"PROPFIND").unwrap();
    let resp = client
        .request(method, &root_url)
        .header("Authorization", &auth)
        .header("Depth", "1")
        .send()
        .await
        .map_err(|e| format!("连接 WebDAV 服务器失败: {e}"))?;
    let status = resp.status().as_u16();
    if status == 401 || status == 403 {
        return Ok(WebDavTestResult {
            ok: false,
            root_url,
            status,
            entry_count: 0,
            message: format!("认证失败 (HTTP {status})，请检查账号或应用专用密码"),
        });
    }
    if status == 404 {
        return Ok(WebDavTestResult {
            ok: true,
            root_url,
            status,
            entry_count: 0,
            message: "连接成功（远端同步目录尚不存在，首次同步时将自动创建）".to_string(),
        });
    }
    let xml = resp.text().await.unwrap_or_default();
    let entries = parse_propfind_xml(&xml, &url_path_of(&root_url));
    Ok(WebDavTestResult {
        ok: (200..300).contains(&status) || status == 207,
        root_url,
        status,
        entry_count: entries.len(),
        message: format!("连接正常 (HTTP {status}，检测到 {} 项)", entries.len()),
    })
}

#[tauri::command]
pub async fn webdav_sync_now(
    app: AppHandle,
    state: State<'_, AppState>,
    config: WebDavConfig,
) -> Result<WebDavSyncSummary, String> {
    let dir = app_root_data_dir(&app, state.portable);
    sync_vault_with_webdav(&dir, &config).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    #[test]
    fn parse_propfind_xml_handles_jianguoyun_nextcloud_and_404_propstat() {
        let xml = r#"<?xml version="1.0" encoding="utf-8"?>
<d:multistatus xmlns:d="DAV:">
  <d:response>
    <d:href>/dav/VsMReader/</d:href>
    <d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>
  </d:response>
  <d:response>
    <d:href>/dav/VsMReader/%E4%B8%89%E4%BD%93%E7%AC%94%E8%AE%B0.md</d:href>
    <d:propstat>
      <d:prop><d:getcontentlength>128</d:getcontentlength><d:getetag>"abc123"</d:getetag></d:prop>
      <d:status>HTTP/1.1 200 OK</d:status>
    </d:propstat>
    <d:propstat>
      <d:prop><d:resourcetype/></d:prop>
      <d:status>HTTP/1.1 404 Not Found</d:status>
    </d:propstat>
  </d:response>
  <D:response xmlns:D="DAV:">
    <D:href>/dav/VsMReader/sub/</D:href>
    <D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat>
  </D:response>
</d:multistatus>"#;

        let items = parse_propfind_xml(xml, "/dav/VsMReader");
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].rel_path, "三体笔记.md");
        assert!(!items[0].is_dir);
        assert_eq!(items[0].size, 128);
        assert_eq!(items[0].etag, "abc123");
        assert_eq!(items[1].rel_path, "sub");
        assert!(items[1].is_dir);
    }

    #[test]
    fn merge_progress_json_keeps_distinct_books_and_picks_newer_updated_at() {
        let local = r#"{
          "book:a.epub": {"chapterIndex": 2, "scrollRatio": 0.3, "title": "A", "updatedAt": 100},
          "book:b.epub": {"chapterIndex": 5, "scrollRatio": 0.8, "title": "B", "updatedAt": 500}
        }"#;
        let remote = r#"{
          "book:a.epub": {"chapterIndex": 4, "scrollRatio": 0.6, "title": "A", "updatedAt": 250},
          "book:c.epub": {"chapterIndex": 1, "scrollRatio": 0.1, "title": "C", "updatedAt": 300}
        }"#;
        let (merged_str, count) = merge_progress_json(local, remote);
        assert_eq!(count, 3);
        let v: Value = serde_json::from_str(&merged_str).unwrap();
        assert_eq!(v["book:a.epub"]["chapterIndex"], 4);
        assert_eq!(v["book:b.epub"]["chapterIndex"], 5);
        assert_eq!(v["book:c.epub"]["chapterIndex"], 1);
    }

    #[tokio::test]
    async fn webdav_sync_end_to_end_with_mock_server_and_conflict_backup() {
        let tmp = std::env::temp_dir().join(format!("vsmreader_webdav_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        let lib = tmp.join("library");
        fs::create_dir_all(&lib).unwrap();
        fs::write(lib.join("local_only.md"), b"# Local").unwrap();
        fs::write(lib.join("shared.md"), b"# Local Version").unwrap();
        fs::write(
            tmp.join("ebook_progress.json"),
            r#"{"book:demo.epub":{"chapterIndex":1,"updatedAt":100}}"#,
        )
        .unwrap();

        let store: std::sync::Arc<tokio::sync::Mutex<HashMap<String, Vec<u8>>>> =
            std::sync::Arc::new(tokio::sync::Mutex::new(HashMap::new()));
        {
            let mut s = store.lock().await;
            s.insert("/dav/VsMReader/remote_only.md".to_string(), b"# Remote".to_vec());
            s.insert("/dav/VsMReader/shared.md".to_string(), b"# Remote Updated Version".to_vec());
            s.insert(
                "/dav/VsMReader/_vsm_meta/ebook_progress.json".to_string(),
                br#"{"book:demo.epub":{"chapterIndex":3,"updatedAt":300}}"#.to_vec(),
            );
        }

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let server_store = store.clone();
        let srv = tokio::spawn(async move {
            loop {
                let Ok((mut stream, _)) = listener.accept().await else {
                    break;
                };
                let st = server_store.clone();
                tokio::spawn(async move {
                    let mut buf = Vec::new();
                    let mut ch = [0u8; 4096];
                    let header_end = loop {
                        if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                            break pos;
                        }
                        let n = stream.read(&mut ch).await.unwrap_or(0);
                        if n == 0 {
                            return;
                        }
                        buf.extend_from_slice(&ch[..n]);
                    };
                    let head = String::from_utf8_lossy(&buf[..header_end]).into_owned();
                    let mut lines = head.split("\r\n");
                    let req = lines.next().unwrap_or("");
                    let mut parts = req.split_whitespace();
                    let method = parts.next().unwrap_or("");
                    let path = decode_percent(parts.next().unwrap_or("/"));
                    let mut clen = 0usize;
                    for line in lines {
                        if let Some((k, v)) = line.split_once(':') {
                            if k.trim().eq_ignore_ascii_case("content-length") {
                                clen = v.trim().parse().unwrap_or(0);
                            }
                        }
                    }
                    let mut body = buf[header_end + 4..].to_vec();
                    while body.len() < clen {
                        let n = stream.read(&mut ch).await.unwrap_or(0);
                        if n == 0 {
                            break;
                        }
                        body.extend_from_slice(&ch[..n]);
                    }
                    body.truncate(clen);

                    let (status, ctype, resp_body) = match method {
                        "MKCOL" => ("201 Created", "text/plain", Vec::new()),
                        "PROPFIND" => {
                            let map = st.lock().await;
                            let mut xml = String::from(r#"<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">"#);
                            for (k, v) in map.iter() {
                                if k.starts_with("/dav/VsMReader/") && !k.contains("_vsm_meta") {
                                    xml.push_str(&format!(
                                        r#"<d:response><d:href>{k}</d:href><d:propstat><d:prop><d:getcontentlength>{}</d:getcontentlength><d:getetag>"e{}"</d:getetag></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>"#,
                                        v.len(),
                                        v.len()
                                    ));
                                }
                            }
                            xml.push_str("</d:multistatus>");
                            ("207 Multi-Status", "application/xml", xml.into_bytes())
                        }
                        "GET" => {
                            let map = st.lock().await;
                            if let Some(data) = map.get(&path) {
                                ("200 OK", "application/octet-stream", data.clone())
                            } else {
                                ("404 Not Found", "text/plain", Vec::new())
                            }
                        }
                        "PUT" => {
                            let mut map = st.lock().await;
                            map.insert(path, body);
                            ("201 Created", "text/plain", Vec::new())
                        }
                        _ => ("405 Method Not Allowed", "text/plain", Vec::new()),
                    };
                    let head_out = format!(
                        "HTTP/1.1 {status}\r\nContent-Type: {ctype}\r\nContent-Length: {}\r\nETag: \"mock\"\r\nConnection: close\r\n\r\n",
                        resp_body.len()
                    );
                    let _ = stream.write_all(head_out.as_bytes()).await;
                    let _ = stream.write_all(&resp_body).await;
                });
            }
        });

        let cfg = WebDavConfig {
            base_url: format!("http://127.0.0.1:{port}/dav"),
            username: "u".to_string(),
            password: "p".to_string(),
            remote_folder: "VsMReader".to_string(),
            sync_ebooks: false,
            proxy_url: None,
        };
        let summary = sync_vault_with_webdav(&tmp, &cfg).await.unwrap();
        assert_eq!(summary.uploaded, 1);
        assert_eq!(summary.downloaded, 2);
        assert_eq!(summary.conflicts_backed_up, 1);
        assert!(summary.errors.is_empty());

        // 远端收到 local_only.md
        assert!(store.lock().await.contains_key("/dav/VsMReader/local_only.md"));
        // 本地下载 remote_only.md 与更新后的 shared.md，并保留 conflict 备份
        assert_eq!(fs::read_to_string(lib.join("remote_only.md")).unwrap(), "# Remote");
        assert_eq!(fs::read_to_string(lib.join("shared.md")).unwrap(), "# Remote Updated Version");
        let has_conflict_backup = fs::read_dir(&lib)
            .unwrap()
            .flatten()
            .any(|e| e.file_name().to_string_lossy().contains("shared.conflict-"));
        assert!(has_conflict_backup);
        // 进度合并取较新 updatedAt=300 -> chapterIndex=3
        let prog: Value = serde_json::from_str(&fs::read_to_string(tmp.join("ebook_progress.json")).unwrap()).unwrap();
        assert_eq!(prog["book:demo.epub"]["chapterIndex"], 3);

        srv.abort();
        let _ = fs::remove_dir_all(&tmp);
    }
}
