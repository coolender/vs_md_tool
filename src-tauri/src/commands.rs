use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;
use tauri::{AppHandle, Manager, State};

static TMP_WRITE_SEQ: AtomicU64 = AtomicU64::new(1);

/// 原子写文件：先写同目录临时文件再 rename，避免快速保存/崩溃时产生半截 JSON 或损坏文档。
pub(crate) fn write_file_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建目录失败: {e}"))?;
    }
    let fname = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("file");
    let seq = TMP_WRITE_SEQ.fetch_add(1, Ordering::Relaxed);
    let pid = std::process::id();
    let tmp = path.with_file_name(format!(".{fname}.vsmtmp.{pid}.{seq}"));

    fs::write(&tmp, bytes).map_err(|e| format!("写入失败: {e}"))?;
    if fs::rename(&tmp, path).is_err() {
        // 极端情况下（如目标临时被占用）回退直接覆盖，随后清理临时文件
        let direct = fs::write(path, bytes);
        let _ = fs::remove_file(&tmp);
        direct.map_err(|e| format!("写入失败: {e}"))?;
    }
    Ok(())
}

/// 应用共享状态
pub struct AppState {
    pub portable: bool,
}

/// 待打开文件：single-instance 回调把路径暂存于此，前端聚焦后取走。
#[derive(Default)]
pub struct PendingFile {
    pub path: Mutex<Option<String>>,
}

/// 移动端 Intent 待打开文件：Android 通过 VIEW intent 打开 .md 文件时，
/// tao 在 onCreate/onNewIntent 中提取 content URI 并触发 RunEvent::Opened。
/// 此处暂存 URL 列表，前端 onMount 后调用 take_pending_intents 取走并逐个打开。
///
/// 冷启动时 Opened 事件早于前端监听注册，emit 的事件会丢失，
/// 故采用"暂存 + 取走"模式兜底（与 PendingFile 同思路）。
#[derive(Default)]
pub struct PendingIntents {
    pub urls: Mutex<Vec<String>>,
}

/// 数据目录：便携模式下为 exe 同级 `data/`，否则为系统 app data dir
fn data_dir(app: &AppHandle, portable: bool) -> PathBuf {
    let dir = if portable {
        std::env::current_exe()
            .ok()
            .and_then(|e| e.parent().map(|p| p.join("data")))
            .unwrap_or_else(|| PathBuf::from("data"))
    } else {
        app.path()
            .app_data_dir()
            .unwrap_or_else(|_| PathBuf::from("."))
    };
    let _ = fs::create_dir_all(&dir);
    dir
}

pub(crate) fn app_root_data_dir(app: &AppHandle, portable: bool) -> PathBuf {
    data_dir(app, portable)
}

fn recent_file_path(app: &AppHandle, portable: bool) -> PathBuf {
    data_dir(app, portable).join("recent.json")
}

/// 是否便携模式（前端可据此决定数据存放位置）
#[tauri::command]
pub fn is_portable_mode(state: State<AppState>) -> bool {
    state.portable
}

/// 返回应用数据目录
#[tauri::command]
pub fn app_data_dir(app: AppHandle, state: State<AppState>) -> Option<String> {
    Some(data_dir(&app, state.portable).to_string_lossy().into_owned())
}

/// 读取最近文件列表 JSON
#[tauri::command]
pub fn read_recent(app: AppHandle, state: State<AppState>) -> Vec<String> {
    let path = recent_file_path(&app, state.portable);
    match fs::read_to_string(&path) {
        Ok(s) => serde_json::from_str::<Vec<String>>(&s).unwrap_or_default(),
        Err(_) => Vec::new(),
    }
}

/// 写入最近文件列表 JSON
#[tauri::command]
pub fn write_recent(app: AppHandle, state: State<AppState>, list: Vec<String>) -> bool {
    let path = recent_file_path(&app, state.portable);
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    match serde_json::to_string_pretty(&list) {
        Ok(s) => write_file_atomic(&path, s.as_bytes()).is_ok(),
        Err(_) => false,
    }
}

/// 启动文件：若系统以 `vsmreader.exe "C:\path\file.md"` 形式启动本程序
/// （例如用户将 .md 关联到本程序后双击 .md），则自动打开该文件。
///
/// 在 Rust 侧直接读取文件内容一并返回，避免前端走 fs 插件时受 scope
/// 限制而静默失败（双击桌面任意路径的 .md 时尤其关键）。
///
/// 注意：此命令仅在桌面平台有意义（argv 传文件路径）。
/// 移动端通过 Intent + content URI 打开文件，不走此路径，返回 None。
#[derive(serde::Serialize)]
pub struct StartupFile {
    pub path: String,
    pub content: Option<String>,
}

/// 关联/支持启动打开的扩展名（fileAssociations 仍仅默认关联 md/markdown/mdx）
pub(crate) const STARTUP_EXTS: [&str; 16] = [
    "md", "markdown", "mdx", "txt", "epub", "mobi", "azw3", "fb2", "ipynb", "csv", "tsv", "jsonl",
    "docx", "html", "htm", "pdf",
];

/// 从命令行参数中解析出第一个真实存在且扩展名匹配的文件路径。
/// `args` 应为完整 argv（含 argv[0] 程序路径），内部会 skip(1)。
/// 设为 pub 供 single-instance 回调复用。
///
/// 移动端无 argv 文件参数，直接返回 None。
pub fn parse_md_arg(args: &[String]) -> Option<String> {
    // 移动端没有命令行文件参数语义
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = args;
        return None;
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        for arg in args.iter().skip(1) {
            let p = std::path::Path::new(arg);
            if p.is_file() {
                if let Some(ext) = p.extension().and_then(|e| e.to_str()) {
                    if STARTUP_EXTS.contains(&ext.to_lowercase().as_str()) {
                        return Some(arg.clone());
                    }
                }
            }
        }
        None
    }
}

#[tauri::command]
pub fn startup_file() -> Option<StartupFile> {
    // 移动端无 argv 文件参数
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        return None;
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let args: Vec<String> = std::env::args().collect();
        let path = parse_md_arg(&args)?;
        let ext = Path::new(&path)
            .extension()
            .and_then(|e| e.to_str())
            .map(|s| s.to_ascii_lowercase())
            .unwrap_or_default();
        let content = if matches!(ext.as_str(), "md" | "markdown" | "mdx") {
            std::fs::read_to_string(&path).ok()
        } else {
            None
        };
        Some(StartupFile { path, content })
    }
}

/// 取走（并清空）single-instance 回调暂存的待打开文件路径。
/// 前端在窗口重新获得焦点时调用，取到路径则打开该文件。
#[tauri::command]
pub fn take_pending_file(state: State<PendingFile>) -> Option<String> {
    state.path.lock().ok().and_then(|mut g| g.take())
}

/// 取走（并清空）移动端 Intent 暂存的待打开文件 URL 列表。
/// Android：用户在文件管理器/分享菜单选择 .md 用本应用打开时，
/// 系统以 VIEW/SEND intent 携带 content:// URI 启动/唤醒应用，
/// tao 解析后触发 RunEvent::Opened { urls }，lib.rs 把 URL 暂存于此。
/// 前端 onMount 后调用此命令取走 URL，再走 fs 插件读取 content URI。
#[tauri::command]
pub fn take_pending_intents(state: State<PendingIntents>) -> Vec<String> {
    state
        .urls
        .lock()
        .ok()
        .map(|mut g| g.drain(..).collect())
        .unwrap_or_default()
}

/// 读取任意路径的文本文件（绕开 fs 插件 scope 限制）。
/// 用于：打开最近文件、single-instance 二次双击打开、拖入文件等场景。
#[tauri::command]
pub fn read_text_file(path: String) -> Result<String, String> {
    fs::read_to_string(&path).map_err(|e| format!("读取失败: {e}"))
}

pub(crate) fn read_binary_file_bytes(path: &Path, max_bytes: Option<u64>) -> Result<Vec<u8>, String> {
    let meta = fs::metadata(path).map_err(|e| format!("无法读取文件信息: {e}"))?;
    if !meta.is_file() {
        return Err("目标路径不是有效文件".to_string());
    }
    let limit = max_bytes.unwrap_or(128 * 1024 * 1024);
    if meta.len() > limit {
        let mb = (limit as f64) / (1024.0 * 1024.0);
        return Err(format!("文件超过大小上限（{mb:.0} MB），暂不支持直接载入"));
    }
    fs::read(path).map_err(|e| format!("读取文件失败: {e}"))
}

/// 读取任意路径的原始二进制文件，通过 tauri::ipc::Response 零 JSON 开销返回 ArrayBuffer。
#[tauri::command]
pub fn read_binary_file(
    path: String,
    max_bytes: Option<u64>,
) -> Result<tauri::ipc::Response, String> {
    let bytes = read_binary_file_bytes(Path::new(&path), max_bytes)?;
    Ok(tauri::ipc::Response::new(bytes))
}

/// 纯 Rust RFC 4648 Base64 编码（零外部依赖）。
pub(crate) fn encode_base64(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(((bytes.len() + 2) / 3) * 4);
    for chunk in bytes.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((n >> 18) & 0x3F) as usize] as char);
        out.push(TABLE[((n >> 12) & 0x3F) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((n >> 6) & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(n & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

/// 纯 Rust RFC 4648 Base64 解码（兼容标准 `+`/`/` 与 URL-safe `-`/`_`，自动忽略空白字符）。
pub(crate) fn decode_base64(input: &str) -> Result<Vec<u8>, String> {
    fn val(b: u8) -> Option<u8> {
        match b {
            b'A'..=b'Z' => Some(b - b'A'),
            b'a'..=b'z' => Some(b - b'a' + 26),
            b'0'..=b'9' => Some(b - b'0' + 52),
            b'+' | b'-' => Some(62),
            b'/' | b'_' => Some(63),
            _ => None,
        }
    }

    let cleaned: Vec<u8> = input
        .bytes()
        .filter(|b| !b.is_ascii_whitespace())
        .collect();
    if cleaned.is_empty() {
        return Ok(Vec::new());
    }
    if cleaned.len() % 4 == 1 {
        return Err("无效的 Base64 长度".to_string());
    }

    let mut out = Vec::with_capacity((cleaned.len() / 4) * 3 + 3);
    for chunk in cleaned.chunks(4) {
        let c0 = val(chunk[0]).ok_or_else(|| "Base64 包含非法字符".to_string())?;
        let c1 = if chunk.len() > 1 {
            val(chunk[1]).ok_or_else(|| "Base64 包含非法字符".to_string())?
        } else {
            return Err("Base64 数据不完整".to_string());
        };
        out.push((c0 << 2) | (c1 >> 4));

        if chunk.len() > 2 && chunk[2] != b'=' {
            let c2 = val(chunk[2]).ok_or_else(|| "Base64 包含非法字符".to_string())?;
            out.push((c1 << 4) | (c2 >> 2));
            if chunk.len() > 3 && chunk[3] != b'=' {
                let c3 = val(chunk[3]).ok_or_else(|| "Base64 包含非法字符".to_string())?;
                out.push((c2 << 6) | c3);
            }
        } else if chunk.len() > 3 && chunk[2] == b'=' && chunk[3] != b'=' {
            return Err("Base64 填充符无效".to_string());
        }
    }
    Ok(out)
}

/// 安全读取本地光栅图片（PNG/JPG/WEBP/GIF，<= 4 MB）并返回 Data URL，拒绝 SVG 以防 XSS。
#[tauri::command]
pub fn read_image_data_url(path: String) -> Result<String, String> {
    let p = Path::new(&path);
    let meta = fs::metadata(p).map_err(|e| format!("无法读取图片文件: {e}"))?;
    if !meta.is_file() {
        return Err("目标路径不是有效图片文件".to_string());
    }
    const MAX_IMG_BYTES: u64 = 4 * 1024 * 1024;
    if meta.len() > MAX_IMG_BYTES {
        return Err("图片大小超过 4 MB 上限，请压缩后再选择".to_string());
    }
    let ext = p
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    let mime = match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        _ => return Err("仅支持 PNG / JPG / WEBP / GIF 光栅图片（不支持 SVG）".to_string()),
    };
    let bytes = fs::read(p).map_err(|e| format!("读取图片内容失败: {e}"))?;
    Ok(format!("data:{mime};base64,{}", encode_base64(&bytes)))
}

/// 读取与可执行文件同级的发行版预置 brand.json（桌面端支持，移动端返回 None）。
#[tauri::command]
pub fn read_bundled_brand() -> Option<String> {
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        return None;
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let exe = std::env::current_exe().ok()?;
        let brand_path = exe.parent()?.join("brand.json");
        let meta = fs::metadata(&brand_path).ok()?;
        if !meta.is_file() || meta.len() > 2 * 1024 * 1024 {
            return None;
        }
        fs::read_to_string(&brand_path).ok()
    }
}

/// 写入文本文件到指定路径（绕开 fs 插件 scope 限制）。
/// 用于：保存、另存为。返回写入的路径。
#[tauri::command]
pub fn write_text_file(path: String, content: String) -> Result<String, String> {
    write_file_atomic(Path::new(&path), content.as_bytes())?;
    Ok(path)
}

/// 取文件修改时间（Unix 毫秒），用于外部变动检测。文件不存在返回 null。
#[tauri::command]
pub fn file_mtime(path: String) -> Option<i64> {
    use std::time::SystemTime;
    fs::metadata(&path)
        .ok()?
        .modified()
        .ok()
        .and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
}

/// 取文件大小（字节），用于状态栏显示。文件不存在返回 null。
#[tauri::command]
pub fn file_size(path: String) -> Option<u64> {
    fs::metadata(&path).ok().map(|m| m.len())
}

/// 列出目录下的文件/子目录（一层），用于文件树浏览。
/// 返回 (name, is_dir, size) 列表，按 目录优先、字母序 排列。
///
/// 注意：移动端（Android/iOS）沙盒限制，只能列出 App 私有目录；
/// 用户共享存储需走 SAF，此命令在移动端仅用于 App 私有目录浏览。
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirEntry {
    pub name: String,
    pub is_dir: bool,
    pub size: u64,
}

#[tauri::command]
pub fn list_dir(path: String) -> Result<Vec<DirEntry>, String> {
    let mut entries: Vec<DirEntry> = Vec::new();
    let read = fs::read_dir(&path).map_err(|e| format!("读取目录失败: {e}"))?;
    for ent in read.flatten() {
        let name = ent.file_name().to_string_lossy().into_owned();
        // 跳过隐藏文件（以 . 开头）
        if name.starts_with('.') {
            continue;
        }
        let ft = ent.file_type();
        let is_dir = ft.map(|t| t.is_dir()).unwrap_or(false);
        let size = ent.metadata().map(|m| m.len()).unwrap_or(0);
        entries.push(DirEntry { name, is_dir, size });
    }
    // 目录优先，再按名称排序（不区分大小写）
    entries.sort_by(|a, b| match (a.is_dir, b.is_dir) {
        (true, false) => std::cmp::Ordering::Less,
        (false, true) => std::cmp::Ordering::Greater,
        _ => a.name.to_lowercase().cmp(&b.name.to_lowercase()),
    });
    Ok(entries)
}

/// 取指定路径的父目录（用于文件树"返回上级"）。返回规范化的绝对路径。
#[tauri::command]
pub fn parent_dir(path: String) -> Option<String> {
    let p = std::path::Path::new(&path);
    p.parent()
        .map(|x| x.to_string_lossy().into_owned())
        .filter(|s| !s.is_empty())
}

/// 写入二进制文件（用于粘贴图片保存到本地）。
#[tauri::command]
pub fn write_binary_file(path: String, data: Vec<u8>) -> Result<String, String> {
    write_file_atomic(Path::new(&path), &data)?;
    Ok(path)
}

/// 通过 Base64 原子写入二进制文件（导出 MOBI / EPUB / DOCX 等大文件时避免 Vec<u8> JSON 整数数组开销）。
#[tauri::command]
pub fn write_binary_file_base64(path: String, data_base64: String) -> Result<String, String> {
    const MAX_BASE64_LEN: usize = 350 * 1024 * 1024;
    if data_base64.len() > MAX_BASE64_LEN {
        return Err("导出数据超过大小上限（约 256 MB）".to_string());
    }
    let bytes = decode_base64(&data_base64)?;
    write_file_atomic(Path::new(&path), &bytes)?;
    Ok(path)
}

/// 删除文件（用于清理草稿）。文件不存在也返回 true（幂等）。
#[tauri::command]
pub fn delete_file(path: String) -> bool {
    match fs::remove_file(&path) {
        Ok(_) => true,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => true,
        Err(_) => false,
    }
}

pub(crate) fn create_dir_entry_at(path: &Path) -> Result<String, String> {
    let raw = path.to_string_lossy();
    if raw.trim().is_empty() {
        return Err("目录路径不能为空".to_string());
    }
    if path.exists() {
        return Err("目标名称已存在".to_string());
    }
    fs::create_dir_all(path).map_err(|e| format!("创建文件夹失败: {e}"))?;
    Ok(raw.into_owned())
}

#[tauri::command]
pub fn create_dir_entry(path: String) -> Result<String, String> {
    create_dir_entry_at(Path::new(&path))
}

pub(crate) fn create_note_file_at(path: &Path, content: Option<&str>) -> Result<String, String> {
    let raw = path.to_string_lossy();
    if raw.trim().is_empty() {
        return Err("文件路径不能为空".to_string());
    }
    if path.exists() {
        return Err("同名文件已存在，请换一个名称".to_string());
    }
    let body = match content {
        Some(c) => c.to_string(),
        None => {
            let stem = path
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("新笔记");
            format!("# {stem}\n\n")
        }
    };
    write_file_atomic(path, body.as_bytes())?;
    Ok(raw.into_owned())
}

#[tauri::command]
pub fn create_note_file(path: String, content: Option<String>) -> Result<String, String> {
    create_note_file_at(Path::new(&path), content.as_deref())
}

fn is_case_only_rename(old_path: &Path, new_path: &Path) -> bool {
    let o = old_path.to_string_lossy().replace('\\', "/");
    let n = new_path.to_string_lossy().replace('\\', "/");
    o != n && o.eq_ignore_ascii_case(&n)
}

pub(crate) fn rename_fs_entry_at(old_path: &Path, new_path: &Path) -> Result<String, String> {
    let new_raw = new_path.to_string_lossy();
    if old_path.to_string_lossy().trim().is_empty() || new_raw.trim().is_empty() {
        return Err("路径不能为空".to_string());
    }
    if !old_path.exists() {
        return Err("原文件或文件夹不存在".to_string());
    }
    if old_path == new_path {
        return Ok(new_raw.into_owned());
    }
    if new_path.exists() && !is_case_only_rename(old_path, new_path) {
        return Err("目标名称已存在，已阻止覆盖".to_string());
    }
    if let Some(parent) = new_path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建目标目录失败: {e}"))?;
    }
    fs::rename(old_path, new_path).map_err(|e| format!("重命名失败: {e}"))?;
    Ok(new_raw.into_owned())
}

#[tauri::command]
pub fn rename_fs_entry(old_path: String, new_path: String) -> Result<String, String> {
    rename_fs_entry_at(Path::new(&old_path), Path::new(&new_path))
}

fn is_filesystem_root(path: &Path) -> bool {
    if path.parent().is_none() {
        return true;
    }
    use std::path::Component;
    let mut comps = path.components();
    match (comps.next(), comps.next(), comps.next()) {
        (Some(Component::RootDir), None, None) => true,
        (Some(Component::Prefix(_)), None, None) => true,
        (Some(Component::Prefix(_)), Some(Component::RootDir), None) => true,
        _ => false,
    }
}

pub(crate) fn delete_fs_entry_at(path: &Path) -> Result<bool, String> {
    if path.to_string_lossy().trim().is_empty() {
        return Err("路径不能为空".to_string());
    }
    if is_filesystem_root(path) {
        return Err("拒绝删除根目录".to_string());
    }
    let meta = match fs::symlink_metadata(path) {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(true),
        Err(e) => return Err(format!("读取目标信息失败: {e}")),
    };
    if meta.is_dir() && !meta.file_type().is_symlink() {
        fs::remove_dir_all(path).map_err(|e| format!("删除文件夹失败: {e}"))?;
    } else {
        fs::remove_file(path).map_err(|e| format!("删除文件失败: {e}"))?;
    }
    Ok(true)
}

#[tauri::command]
pub fn delete_fs_entry(path: String) -> Result<bool, String> {
    delete_fs_entry_at(Path::new(&path))
}

/// 取当前文档所在目录（用于图片保存位置、文件树根）。
#[tauri::command]
pub fn dir_of(path: String) -> Option<String> {
    let p = std::path::Path::new(&path);
    p.parent().map(|x| x.to_string_lossy().into_owned())
}

#[derive(serde::Serialize, Debug, Clone)]
pub struct StorageStats {
    pub data_dir: String,
    pub portable: bool,
    pub ai_history_files: usize,
    pub ai_history_bytes: u64,
    pub annotation_files: usize,
    pub annotation_bytes: u64,
    pub draft_files: usize,
    pub draft_bytes: u64,
    pub total_bytes: u64,
}

#[derive(serde::Serialize, Debug, Clone, PartialEq, Eq)]
pub struct PruneResult {
    pub removed_orphans: usize,
    pub removed_overflow: usize,
    pub freed_bytes: u64,
}

fn dir_usage(dir: &Path, ext_filter: Option<&str>) -> (usize, u64) {
    let Ok(rd) = fs::read_dir(dir) else {
        return (0, 0);
    };
    let mut count = 0usize;
    let mut bytes = 0u64;
    for ent in rd.flatten() {
        let Ok(ft) = ent.file_type() else {
            continue;
        };
        if !ft.is_file() {
            continue;
        }
        if let Some(ext) = ext_filter {
            let name = ent.file_name().to_string_lossy().to_ascii_lowercase();
            if !name.ends_with(ext) {
                continue;
            }
        }
        count += 1;
        bytes += ent.metadata().map(|m| m.len()).unwrap_or(0);
    }
    (count, bytes)
}

#[tauri::command]
pub fn get_storage_stats(app: AppHandle, state: State<AppState>) -> StorageStats {
    let root = data_dir(&app, state.portable);
    let (ai_history_files, ai_history_bytes) = dir_usage(&root.join("ai_history"), Some(".json"));
    let (annotation_files, annotation_bytes) = dir_usage(&root.join("annotations"), Some(".json"));
    let (draft_files, draft_bytes) = dir_usage(&root.join("drafts"), Some(".md"));
    let (_, root_files_bytes) = dir_usage(&root, None);
    let total_bytes = root_files_bytes + ai_history_bytes + annotation_bytes + draft_bytes;

    StorageStats {
        data_dir: root.to_string_lossy().into_owned(),
        portable: state.portable,
        ai_history_files,
        ai_history_bytes,
        annotation_files,
        annotation_bytes,
        draft_files,
        draft_bytes,
        total_bytes,
    }
}

pub(crate) fn prune_ai_history_dir(
    dir: &Path,
    remove_orphans: bool,
    max_keep: usize,
) -> PruneResult {
    let mut res = PruneResult {
        removed_orphans: 0,
        removed_overflow: 0,
        freed_bytes: 0,
    };
    let Ok(rd) = fs::read_dir(dir) else {
        return res;
    };

    let mut survivors: Vec<(PathBuf, u64, u64)> = Vec::new();
    for ent in rd.flatten() {
        let path = ent.path();
        let name = ent.file_name().to_string_lossy().to_ascii_lowercase();
        if !path.is_file() || !name.ends_with(".json") {
            continue;
        }
        let size = ent.metadata().map(|m| m.len()).unwrap_or(0);
        let fallback_ts = ent
            .metadata()
            .ok()
            .and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);

        let parsed = fs::read_to_string(&path)
            .ok()
            .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok());

        let doc_path = parsed
            .as_ref()
            .and_then(|v| v.get("docPath"))
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());

        if remove_orphans {
            if let Some(dp) = doc_path.as_ref() {
                if !Path::new(dp).exists() {
                    if fs::remove_file(&path).is_ok() {
                        res.removed_orphans += 1;
                        res.freed_bytes += size;
                        continue;
                    }
                }
            }
        }

        let updated_at = parsed
            .as_ref()
            .and_then(|v| v.get("updatedAt"))
            .and_then(|v| v.as_u64())
            .unwrap_or(fallback_ts);

        survivors.push((path, updated_at, size));
    }

    if max_keep > 0 && survivors.len() > max_keep {
        survivors.sort_by(|a, b| b.1.cmp(&a.1));
        for (old_path, _ts, size) in survivors.into_iter().skip(max_keep) {
            if fs::remove_file(&old_path).is_ok() {
                res.removed_overflow += 1;
                res.freed_bytes += size;
            }
        }
    }

    res
}

#[tauri::command]
pub fn prune_ai_cache(
    app: AppHandle,
    state: State<AppState>,
    remove_orphans: Option<bool>,
    max_keep: Option<usize>,
) -> PruneResult {
    let dir = data_dir(&app, state.portable).join("ai_history");
    prune_ai_history_dir(
        &dir,
        remove_orphans.unwrap_or(true),
        max_keep.unwrap_or(200),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn write_file_atomic_overwrites_cleanly_without_leftover_tmp() {
        let tmp = std::env::temp_dir().join("vsmreader_atomic_write_test");
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();

        let target = tmp.join("ai.json");
        write_file_atomic(&target, br#"{"v":1}"#).unwrap();
        write_file_atomic(&target, br#"{"v":2,"ok":true}"#).unwrap();

        let content = fs::read_to_string(&target).unwrap();
        assert_eq!(content, r#"{"v":2,"ok":true}"#);

        let entries: Vec<_> = fs::read_dir(&tmp)
            .unwrap()
            .flatten()
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(entries, vec!["ai.json".to_string()]);

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn prune_ai_history_dir_removes_orphans_and_trims_oldest_lru() {
        let tmp = std::env::temp_dir().join("vsmreader_prune_test");
        let _ = fs::remove_dir_all(&tmp);
        let hist_dir = tmp.join("ai_history");
        fs::create_dir_all(&hist_dir).unwrap();

        let real_doc = tmp.join("real_doc.md");
        fs::write(&real_doc, "# Live Doc\n").unwrap();
        let real_doc_str = real_doc.to_string_lossy().replace('\\', "/");

        // Orphan entry pointing to missing doc
        fs::write(
            hist_dir.join("orphan.json"),
            r#"{"docPath":"Z:/__missing_vsmreader_doc__.md","updatedAt":9000}"#,
        )
        .unwrap();
        // Three valid entries with increasing updatedAt
        fs::write(
            hist_dir.join("old.json"),
            format!(r#"{{"docPath":"{real_doc_str}","updatedAt":100}}"#),
        )
        .unwrap();
        fs::write(
            hist_dir.join("mid.json"),
            format!(r#"{{"docPath":"{real_doc_str}","updatedAt":200}}"#),
        )
        .unwrap();
        fs::write(
            hist_dir.join("new.json"),
            format!(r#"{{"docPath":"{real_doc_str}","updatedAt":300}}"#),
        )
        .unwrap();

        let res = prune_ai_history_dir(&hist_dir, true, 2);
        assert_eq!(res.removed_orphans, 1);
        assert_eq!(res.removed_overflow, 1);
        assert!(res.freed_bytes > 0);
        assert!(!hist_dir.join("orphan.json").exists());
        assert!(!hist_dir.join("old.json").exists());
        assert!(hist_dir.join("mid.json").exists());
        assert!(hist_dir.join("new.json").exists());

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn encode_base64_matches_rfc4648_vectors() {
        assert_eq!(encode_base64(b""), "");
        assert_eq!(encode_base64(b"f"), "Zg==");
        assert_eq!(encode_base64(b"fo"), "Zm8=");
        assert_eq!(encode_base64(b"foo"), "Zm9v");
        assert_eq!(encode_base64(b"foobar"), "Zm9vYmFy");
    }

    #[test]
    fn decode_base64_matches_rfc4648_and_handles_urlsafe_and_whitespace() {
        assert_eq!(decode_base64("").unwrap(), b"");
        assert_eq!(decode_base64("Zg==").unwrap(), b"f");
        assert_eq!(decode_base64("Zm8=").unwrap(), b"fo");
        assert_eq!(decode_base64("Zm9v").unwrap(), b"foo");
        assert_eq!(decode_base64("Zm9v\nYmFy").unwrap(), b"foobar");
        assert_eq!(decode_base64("Zm9v").unwrap(), b"foo");
        assert_eq!(decode_base64("-_8").unwrap(), vec![0xfb, 0xff]);
        assert!(decode_base64("abcde").is_err());
        assert!(decode_base64("Z=AA").is_err());
    }

    #[test]
    fn read_image_data_url_accepts_png_and_rejects_svg() {
        let tmp = std::env::temp_dir().join("vsmreader_img_test");
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();

        let png = tmp.join("qr.png");
        fs::write(&png, b"\x89PNG\r\n\x1a\n").unwrap();
        let data_url = read_image_data_url(png.to_string_lossy().into_owned()).unwrap();
        assert!(data_url.starts_with("data:image/png;base64,"));

        let svg = tmp.join("bad.svg");
        fs::write(&svg, b"<svg></svg>").unwrap();
        assert!(read_image_data_url(svg.to_string_lossy().into_owned()).is_err());

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn parse_md_arg_accepts_ebooks_office_and_pdf() {
        let tmp = std::env::temp_dir().join("vsmreader_parse_arg_test");
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();

        for name in [
            "book.epub",
            "novel.mobi",
            "kf8.azw3",
            "report.docx",
            "lab.ipynb",
            "paper.pdf",
            "data.csv",
            "story.txt",
        ] {
            let p = tmp.join(name);
            fs::write(&p, b"test").unwrap();
            let args = vec!["vsmreader.exe".to_string(), p.to_string_lossy().into_owned()];
            assert_eq!(parse_md_arg(&args), Some(p.to_string_lossy().into_owned()));
        }

        let unsupported = tmp.join("archive.bin");
        fs::write(&unsupported, b"test").unwrap();
        let args = vec![
            "vsmreader.exe".to_string(),
            unsupported.to_string_lossy().into_owned(),
        ];
        assert_eq!(parse_md_arg(&args), None);

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn read_binary_file_bytes_enforces_limit_and_returns_raw_bytes() {
        let tmp = std::env::temp_dir().join("vsmreader_bin_read_test");
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();

        let p = tmp.join("sample.bin");
        fs::write(&p, b"\x00\x01\x02\xffBOOKMOBI").unwrap();
        let got = read_binary_file_bytes(&p, Some(64)).unwrap();
        assert_eq!(got, b"\x00\x01\x02\xffBOOKMOBI");
        assert!(read_binary_file_bytes(&p, Some(4)).is_err());

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn fs_tree_ops_create_rename_delete_and_guard_overwrites() {
        let tmp = std::env::temp_dir().join("vsmreader_tree_ops_test");
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();

        let sub = tmp.join("notes");
        create_dir_entry_at(&sub).unwrap();
        assert!(sub.is_dir());
        assert!(create_dir_entry_at(&sub).is_err());

        let note_a = sub.join("alpha.md");
        create_note_file_at(&note_a, None).unwrap();
        assert_eq!(fs::read_to_string(&note_a).unwrap(), "# alpha\n\n");
        // Reject overwrite
        assert!(create_note_file_at(&note_a, Some("overwrite")).is_err());

        let note_b = sub.join("beta.md");
        create_note_file_at(&note_b, Some("keep")).unwrap();
        // Rename onto existing target must fail
        assert!(rename_fs_entry_at(&note_a, &note_b).is_err());

        let note_c = sub.join("gamma.md");
        rename_fs_entry_at(&note_a, &note_c).unwrap();
        assert!(!note_a.exists());
        assert!(note_c.exists());

        // Delete file & directory
        assert!(delete_fs_entry_at(&note_c).unwrap());
        assert!(!note_c.exists());
        assert!(delete_fs_entry_at(&sub).unwrap());
        assert!(!sub.exists());

        // Refuse filesystem root deletion
        #[cfg(windows)]
        assert!(delete_fs_entry_at(Path::new("C:\\")).is_err());
        #[cfg(not(windows))]
        assert!(delete_fs_entry_at(Path::new("/")).is_err());

        let _ = fs::remove_dir_all(&tmp);
    }
}
