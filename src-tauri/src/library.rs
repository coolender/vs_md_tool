use std::fs;
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;
use tauri::{AppHandle, State};

use crate::commands::{
    app_root_data_dir, decode_base64, read_binary_file_bytes, write_file_atomic, AppState,
    STARTUP_EXTS,
};

const MAX_LIBRARY_FILE_BYTES: usize = 128 * 1024 * 1024;
const MAX_SCAN_DEPTH: usize = 6;
const MAX_TITLE_SCAN_BYTES: u64 = 256 * 1024;

#[derive(serde::Serialize, serde::Deserialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LibraryItem {
    pub path: String,
    pub rel_path: String,
    pub name: String,
    pub title: String,
    pub ext: String,
    pub size: u64,
    pub modified_ms: u64,
}

pub(crate) fn ensure_library_dir(base_data_dir: &Path) -> Result<PathBuf, String> {
    let dir = base_data_dir.join("library");
    fs::create_dir_all(&dir).map_err(|e| format!("创建本地书架目录失败: {e}"))?;
    Ok(dir)
}

fn is_supported_ext(ext: &str) -> bool {
    STARTUP_EXTS.contains(&ext.to_ascii_lowercase().as_str())
}

pub(crate) fn sanitize_library_filename(raw_name: &str) -> Result<String, String> {
    let trimmed = raw_name.trim();
    if trimmed.is_empty() {
        return Err("文件名不能为空".to_string());
    }
    let tail = trimmed
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or(trimmed)
        .trim();
    if tail.is_empty() || tail == "." || tail == ".." {
        return Err("非法文件名".to_string());
    }
    let mut cleaned = String::with_capacity(tail.len());
    for ch in tail.chars() {
        if ch.is_control() {
            continue;
        }
        if matches!(ch, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') {
            cleaned.push('_');
        } else {
            cleaned.push(ch);
        }
    }
    let cleaned = cleaned.trim().trim_end_matches('.').to_string();
    if cleaned.is_empty() || cleaned == "." || cleaned == ".." || cleaned.starts_with('.') {
        return Err("不支持隐藏文件或非法文件名".to_string());
    }
    let ext = Path::new(&cleaned)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    if !is_supported_ext(&ext) {
        return Err(format!(
            "暂不支持导入 .{ext} 格式（支持 md/txt/epub/mobi/azw3/fb2/pdf/docx/ipynb/csv/tsv/jsonl/html）"
        ));
    }
    Ok(cleaned)
}

pub(crate) fn sanitize_library_subdir(raw_sub: Option<&str>) -> Result<PathBuf, String> {
    let Some(raw) = raw_sub else {
        return Ok(PathBuf::new());
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(PathBuf::new());
    }
    let norm = trimmed.replace('\\', "/");
    if norm.starts_with('/') {
        return Err("子目录不能使用绝对路径".to_string());
    }
    let mut out = PathBuf::new();
    for seg in norm.split('/') {
        if seg.is_empty() || seg == "." {
            continue;
        }
        if seg == ".." || seg.contains(':') || seg.starts_with('.') {
            return Err("子目录包含非法路径段".to_string());
        }
        if seg
            .chars()
            .any(|c| c.is_control() || matches!(c, '<' | '>' | '"' | '|' | '?' | '*'))
        {
            return Err("子目录包含非法字符".to_string());
        }
        let p = Path::new(seg);
        let mut comps = p.components();
        match (comps.next(), comps.next()) {
            (Some(Component::Normal(_)), None) => out.push(seg),
            _ => return Err("子目录包含非法路径组件".to_string()),
        }
    }
    Ok(out)
}

fn file_modified_ms(meta: &fs::Metadata) -> u64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn extract_item_title(path: &Path, name: &str, ext: &str, size: u64) -> String {
    let fallback = Path::new(name)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(name)
        .to_string();
    if matches!(ext, "md" | "markdown" | "mdx") && size <= MAX_TITLE_SCAN_BYTES {
        if let Ok(content) = fs::read_to_string(path) {
            for line in content.lines().take(25) {
                let t = line.trim();
                if let Some(rest) = t.strip_prefix("# ") {
                    let clean = rest.trim();
                    if !clean.is_empty() {
                        return clean.to_string();
                    }
                }
            }
        }
    }
    fallback
}

fn build_library_item(lib_root: &Path, full_path: &Path) -> Result<LibraryItem, String> {
    let meta = fs::metadata(full_path).map_err(|e| format!("读取文件信息失败: {e}"))?;
    let name = full_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("file")
        .to_string();
    let ext = full_path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    let size = meta.len();
    let modified_ms = file_modified_ms(&meta);
    let rel_path = full_path
        .strip_prefix(lib_root)
        .map(|p| p.to_string_lossy().replace('\\', "/"))
        .unwrap_or_else(|_| name.clone());
    let title = extract_item_title(full_path, &name, &ext, size);
    Ok(LibraryItem {
        path: full_path.to_string_lossy().replace('\\', "/"),
        rel_path,
        name,
        title,
        ext,
        size,
        modified_ms,
    })
}

fn scan_dir_recursive(lib_root: &Path, dir: &Path, depth: usize, out: &mut Vec<LibraryItem>) {
    if depth > MAX_SCAN_DEPTH {
        return;
    }
    let Ok(rd) = fs::read_dir(dir) else {
        return;
    };
    for ent in rd.flatten() {
        let name = ent.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') {
            continue;
        }
        let path = ent.path();
        let Ok(ft) = ent.file_type() else {
            continue;
        };
        if ft.is_dir() {
            scan_dir_recursive(lib_root, &path, depth + 1, out);
        } else if ft.is_file() {
            let ext = path
                .extension()
                .and_then(|e| e.to_str())
                .map(|s| s.to_ascii_lowercase())
                .unwrap_or_default();
            if !is_supported_ext(&ext) {
                continue;
            }
            if let Ok(item) = build_library_item(lib_root, &path) {
                out.push(item);
            }
        }
    }
}

pub(crate) fn scan_library_dir(lib_root: &Path) -> Result<Vec<LibraryItem>, String> {
    fs::create_dir_all(lib_root).map_err(|e| format!("初始化书架目录失败: {e}"))?;
    let mut items = Vec::new();
    scan_dir_recursive(lib_root, lib_root, 0, &mut items);
    items.sort_by(|a, b| {
        b.modified_ms
            .cmp(&a.modified_ms)
            .then_with(|| a.rel_path.to_lowercase().cmp(&b.rel_path.to_lowercase()))
    });
    Ok(items)
}

fn path_is_inside(candidate: &Path, root: &Path) -> bool {
    let c = fs::canonicalize(candidate).unwrap_or_else(|_| candidate.to_path_buf());
    let r = fs::canonicalize(root).unwrap_or_else(|_| root.to_path_buf());
    c.starts_with(&r)
}

fn bytes_match_file(path: &Path, incoming: &[u8]) -> bool {
    let Ok(meta) = fs::metadata(path) else {
        return false;
    };
    if !meta.is_file() || meta.len() != incoming.len() as u64 {
        return false;
    }
    fs::read(path)
        .map(|existing| existing == incoming)
        .unwrap_or(false)
}

fn next_available_path(target_dir: &Path, clean_name: &str) -> PathBuf {
    let p = Path::new(clean_name);
    let stem = p
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(clean_name);
    let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("");
    for idx in 2..=9999 {
        let candidate_name = if ext.is_empty() {
            format!("{stem} ({idx})")
        } else {
            format!("{stem} ({idx}).{ext}")
        };
        let candidate = target_dir.join(candidate_name);
        if !candidate.exists() {
            return candidate;
        }
    }
    target_dir.join(clean_name)
}

pub(crate) fn import_bytes_into_library(
    lib_root: &Path,
    file_name: &str,
    bytes: &[u8],
    sub_dir: Option<&str>,
    overwrite: bool,
) -> Result<LibraryItem, String> {
    if bytes.len() > MAX_LIBRARY_FILE_BYTES {
        return Err("文件超过 128 MB 上限，无法收入本地书架".to_string());
    }
    let clean_name = sanitize_library_filename(file_name)?;
    let clean_sub = sanitize_library_subdir(sub_dir)?;
    let target_dir = if clean_sub.as_os_str().is_empty() {
        lib_root.to_path_buf()
    } else {
        lib_root.join(clean_sub)
    };
    fs::create_dir_all(&target_dir).map_err(|e| format!("创建书架子目录失败: {e}"))?;

    let initial_target = target_dir.join(&clean_name);
    let final_target = if initial_target.exists() && !overwrite {
        if bytes_match_file(&initial_target, bytes) {
            return build_library_item(lib_root, &initial_target);
        }
        next_available_path(&target_dir, &clean_name)
    } else {
        initial_target
    };

    write_file_atomic(&final_target, bytes)?;
    build_library_item(lib_root, &final_target)
}

pub(crate) fn import_path_into_library(
    lib_root: &Path,
    source_path: &Path,
    sub_dir: Option<&str>,
    overwrite: bool,
) -> Result<LibraryItem, String> {
    fs::create_dir_all(lib_root).map_err(|e| format!("初始化书架目录失败: {e}"))?;
    if !source_path.is_file() {
        return Err("源文件不存在或不是有效文件".to_string());
    }
    if path_is_inside(source_path, lib_root) {
        return build_library_item(lib_root, source_path);
    }
    let file_name = source_path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| "无法识别源文件名".to_string())?;
    let bytes = read_binary_file_bytes(source_path, Some(MAX_LIBRARY_FILE_BYTES as u64))?;
    import_bytes_into_library(lib_root, file_name, &bytes, sub_dir, overwrite)
}

#[tauri::command]
pub fn library_dir(app: AppHandle, state: State<AppState>) -> Result<String, String> {
    let dir = ensure_library_dir(&app_root_data_dir(&app, state.portable))?;
    Ok(dir.to_string_lossy().replace('\\', "/"))
}

#[tauri::command]
pub fn library_list_items(
    app: AppHandle,
    state: State<AppState>,
) -> Result<Vec<LibraryItem>, String> {
    let dir = ensure_library_dir(&app_root_data_dir(&app, state.portable))?;
    scan_library_dir(&dir)
}

#[tauri::command]
pub fn library_import_file(
    app: AppHandle,
    state: State<AppState>,
    source_path: String,
    sub_dir: Option<String>,
    overwrite: Option<bool>,
) -> Result<LibraryItem, String> {
    let dir = ensure_library_dir(&app_root_data_dir(&app, state.portable))?;
    import_path_into_library(
        &dir,
        Path::new(&source_path),
        sub_dir.as_deref(),
        overwrite.unwrap_or(false),
    )
}

#[tauri::command]
pub fn library_import_base64(
    app: AppHandle,
    state: State<AppState>,
    file_name: String,
    data_base64: String,
    sub_dir: Option<String>,
    overwrite: Option<bool>,
) -> Result<LibraryItem, String> {
    let dir = ensure_library_dir(&app_root_data_dir(&app, state.portable))?;
    let bytes = decode_base64(&data_base64)?;
    import_bytes_into_library(&dir, &file_name, &bytes, sub_dir.as_deref(), overwrite.unwrap_or(false))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!("vsmreader_library_{name}_{}", std::process::id()));
        let _ = fs::remove_dir_all(&p);
        fs::create_dir_all(&p).unwrap();
        p
    }

    #[test]
    fn sanitize_rejects_traversal_hidden_and_unsupported_ext() {
        assert_eq!(sanitize_library_filename("folder/demo:book?.epub").unwrap(), "demo_book_.epub");
        assert!(sanitize_library_filename(".hidden.md").is_err());
        assert!(sanitize_library_filename("..").is_err());
        assert!(sanitize_library_filename("malware.exe").is_err());

        assert_eq!(sanitize_library_subdir(Some("小说/科幻")).unwrap(), PathBuf::from("小说").join("科幻"));
        assert!(sanitize_library_subdir(Some("../escape")).is_err());
        assert!(sanitize_library_subdir(Some("/abs/path")).is_err());
        assert!(sanitize_library_subdir(Some("C:/win")).is_err());
        assert!(sanitize_library_subdir(Some(".git")).is_err());
    }

    #[test]
    fn import_bytes_is_idempotent_for_identical_content_and_renames_on_conflict() {
        let lib = temp_dir("conflict");
        let a = import_bytes_into_library(&lib, "guide.md", b"# Hello\nSame", None, false).unwrap();
        let b = import_bytes_into_library(&lib, "guide.md", b"# Hello\nSame", None, false).unwrap();
        assert_eq!(a.rel_path, "guide.md");
        assert_eq!(b.rel_path, "guide.md");
        assert_eq!(a.title, "Hello");

        let c = import_bytes_into_library(&lib, "guide.md", b"# Different\nBody", None, false).unwrap();
        assert_eq!(c.rel_path, "guide (2).md");
        assert_eq!(c.title, "Different");

        let _ = fs::remove_dir_all(&lib);
    }

    #[test]
    fn scan_library_dir_extracts_titles_and_skips_hidden_or_unsupported() {
        let lib = temp_dir("scan");
        fs::create_dir_all(lib.join("sub")).unwrap();
        fs::write(lib.join("sub").join("note.md"), "# 深入理解 Rust\n正文").unwrap();
        fs::write(lib.join("book.epub"), b"fake-epub").unwrap();
        fs::write(lib.join(".secret.md"), "# Hidden").unwrap();
        fs::write(lib.join("ignore.bin"), b"123").unwrap();

        let items = scan_library_dir(&lib).unwrap();
        assert_eq!(items.len(), 2);
        let note = items.iter().find(|i| i.name == "note.md").unwrap();
        assert_eq!(note.title, "深入理解 Rust");
        assert_eq!(note.rel_path, "sub/note.md");
        assert!(items.iter().any(|i| i.name == "book.epub" && i.title == "book"));

        let _ = fs::remove_dir_all(&lib);
    }
}
