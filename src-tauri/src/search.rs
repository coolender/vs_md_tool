use serde::Serialize;
use std::fs;
use std::path::Path;

const MAX_FILE_BYTES: u64 = 2 * 1024 * 1024;
const MAX_DEPTH: usize = 8;

const SKIP_DIRS: &[&str] = &[
    "node_modules",
    "target",
    "dist",
    "build",
    "out",
    "__pycache__",
    "venv",
    "env",
    "site-packages",
    "vendor",
    "coverage",
    "__snapshots__",
];

const MD_EXTS: &[&str] = &["md", "markdown", "mdx", "txt"];
const CODE_EXTS: &[&str] = &[
    "py", "rs", "ts", "tsx", "js", "jsx", "svelte", "go", "java", "c", "cpp", "h", "hpp", "cs",
    "yaml", "yml", "toml", "json", "sql", "sh", "ps1", "ini", "cfg", "conf", "proto", "vue",
    "rb", "php", "kt", "swift", "lua", "r", "bat", "cmd",
];

#[derive(Serialize)]
pub struct SearchHit {
    pub path: String,
    pub rel_path: String,
    pub line: usize,
    pub snippet: String,
    pub heading: String,
}

#[derive(Serialize)]
pub struct WorkspaceFile {
    pub path: String,
    pub rel_path: String,
    pub title: String,
    pub size: u64,
    pub is_code: bool,
}

fn is_skipped_dir(name: &str) -> bool {
    name.starts_with('.') || SKIP_DIRS.iter().any(|d| d.eq_ignore_ascii_case(name))
}

pub(crate) fn is_sensitive_file(name: &str) -> bool {
    if name.starts_with('.') {
        return true;
    }
    let lower = name.to_ascii_lowercase();
    for ext in [
        ".env", ".pem", ".key", ".p12", ".pfx", ".jks", ".keystore", ".kdbx", ".ppk", ".ovpn",
    ] {
        if lower.ends_with(ext) {
            return true;
        }
    }
    if lower.contains(".env.") {
        return true;
    }
    if lower.starts_with("id_rsa")
        || lower.starts_with("id_ed25519")
        || lower.starts_with("id_ecdsa")
        || lower.starts_with("id_dsa")
        || matches!(
            lower.as_str(),
            "authorized_keys" | "known_hosts" | "htpasswd" | "kubeconfig" | "master.key"
        )
    {
        return true;
    }

    let is_config_ext = [
        ".json",
        ".yaml",
        ".yml",
        ".toml",
        ".ini",
        ".cfg",
        ".conf",
        ".txt",
        ".properties",
    ]
    .iter()
    .any(|ext| lower.ends_with(ext));

    if is_config_ext {
        if matches!(
            lower.as_str(),
            "auth.json" | "token.json" | "tokens.json" | "credentials.json"
        ) {
            return true;
        }
        for pat in [
            "secret",
            "credential",
            "passwd",
            "password",
            "private_key",
            "privatekey",
            "apikey",
            "api_key",
            "service_account",
            "service-account",
            "vault",
            "kubeconfig",
        ] {
            if lower.contains(pat) {
                return true;
            }
        }
    }

    false
}

fn classify_ext(path: &Path, include_code: bool) -> Option<bool> {
    let ext = path.extension()?.to_str()?.to_ascii_lowercase();
    if MD_EXTS.contains(&ext.as_str()) {
        return Some(false);
    }
    if include_code && CODE_EXTS.contains(&ext.as_str()) {
        return Some(true);
    }
    None
}

fn collect_files(
    root: &Path,
    dir: &Path,
    depth: usize,
    include_code: bool,
    limit: usize,
    out: &mut Vec<(std::path::PathBuf, String, u64, bool)>,
) {
    if depth > MAX_DEPTH || out.len() >= limit {
        return;
    }
    let Ok(rd) = fs::read_dir(dir) else {
        return;
    };
    let mut entries: Vec<_> = rd.flatten().collect();
    entries.sort_by_key(|e| e.file_name().to_string_lossy().to_lowercase());

    for ent in entries {
        if out.len() >= limit {
            break;
        }
        let path = ent.path();
        let name = ent.file_name().to_string_lossy().into_owned();
        let Ok(ft) = ent.file_type() else {
            continue;
        };
        if ft.is_dir() {
            if !is_skipped_dir(&name) {
                collect_files(root, &path, depth + 1, include_code, limit, out);
            }
        } else if ft.is_file() {
            if is_sensitive_file(&name) {
                continue;
            }
            let Some(is_code) = classify_ext(&path, include_code) else {
                continue;
            };
            let size = ent.metadata().map(|m| m.len()).unwrap_or(0);
            if size == 0 || size > MAX_FILE_BYTES {
                continue;
            }
            let rel = path
                .strip_prefix(root)
                .map(|p| p.to_string_lossy().replace('\\', "/"))
                .unwrap_or_else(|_| name.clone());
            out.push((path, rel, size, is_code));
        }
    }
}

fn truncate_chars(s: &str, max_chars: usize) -> String {
    let trimmed = s.trim();
    if trimmed.chars().count() <= max_chars {
        return trimmed.to_string();
    }
    let prefix: String = trimmed.chars().take(max_chars).collect();
    format!("{prefix}...")
}

#[tauri::command]
pub fn search_in_dir(
    dir: String,
    query: String,
    case_sensitive: bool,
    include_code: bool,
    max_results: Option<usize>,
) -> Result<Vec<SearchHit>, String> {
    let needle_raw = query.trim();
    if needle_raw.is_empty() {
        return Ok(Vec::new());
    }
    let root = Path::new(&dir);
    if !root.is_dir() {
        return Err("目录不存在".to_string());
    }

    let limit = max_results.unwrap_or(200).clamp(1, 500);
    let mut files = Vec::new();
    collect_files(root, root, 0, include_code, 2000, &mut files);

    let needle_lower = if case_sensitive {
        String::new()
    } else {
        needle_raw.to_lowercase()
    };

    let mut hits = Vec::new();
    for (path, rel_path, _size, is_code) in files {
        if hits.len() >= limit {
            break;
        }
        let Ok(content) = fs::read_to_string(&path) else {
            continue;
        };
        let mut current_heading = String::new();
        for (idx, line) in content.lines().enumerate() {
            if !is_code {
                let t = line.trim_start();
                if t.starts_with('#') {
                    let after = t.trim_start_matches('#');
                    if after.starts_with(' ') || after.starts_with('\t') {
                        current_heading = after.trim().to_string();
                    }
                }
            }

            let matched = if case_sensitive {
                line.contains(needle_raw)
            } else {
                line.to_lowercase().contains(&needle_lower)
            };

            if matched {
                hits.push(SearchHit {
                    path: path.to_string_lossy().into_owned(),
                    rel_path: rel_path.clone(),
                    line: idx + 1,
                    snippet: truncate_chars(line, 160),
                    heading: current_heading.clone(),
                });
                if hits.len() >= limit {
                    break;
                }
            }
        }
    }

    Ok(hits)
}

#[tauri::command]
pub fn list_workspace_files(
    dir: String,
    include_code: bool,
    max_files: Option<usize>,
) -> Result<Vec<WorkspaceFile>, String> {
    let root = Path::new(&dir);
    if !root.is_dir() {
        return Err("目录不存在".to_string());
    }

    let limit = max_files.unwrap_or(150).clamp(1, 2000);
    let mut files = Vec::new();
    collect_files(root, root, 0, include_code, limit, &mut files);

    let mut out = Vec::with_capacity(files.len());
    for (path, rel_path, size, is_code) in files {
        let file_name = path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| rel_path.clone());
        let mut title = file_name;
        if !is_code {
            if let Ok(content) = fs::read_to_string(&path) {
                for line in content.lines().take(25) {
                    let t = line.trim();
                    if let Some(rest) = t.strip_prefix("# ") {
                        let clean = rest.trim();
                        if !clean.is_empty() {
                            title = clean.to_string();
                            break;
                        }
                    }
                }
            }
        }
        out.push(WorkspaceFile {
            path: path.to_string_lossy().into_owned(),
            rel_path,
            title,
            size,
            is_code,
        });
    }

    out.sort_by(|a, b| a.rel_path.to_lowercase().cmp(&b.rel_path.to_lowercase()));
    Ok(out)
}

#[tauri::command]
pub fn read_file_lines(path: String, start_line: usize, end_line: usize) -> Result<String, String> {
    let content = fs::read_to_string(&path).map_err(|e| format!("读取失败: {e}"))?;
    let s = start_line.max(1);
    let e = end_line.max(s).min(s + 119);
    let mut lines_out = Vec::new();
    for (idx, line) in content.lines().enumerate() {
        let ln = idx + 1;
        if ln < s {
            continue;
        }
        if ln > e {
            break;
        }
        lines_out.push(format!("{ln}: {line}"));
    }
    Ok(lines_out.join("\n"))
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
pub struct BacklinkHit {
    pub path: String,
    pub rel_path: String,
    pub title: String,
    pub line: usize,
    pub snippet: String,
    pub kind: String, // "wikilink" | "mdlink"
}

fn strip_md_extension(name: &str) -> &str {
    let lower = name.to_ascii_lowercase();
    for ext in [".markdown", ".mdx", ".md", ".txt"] {
        if lower.ends_with(ext) && name.len() > ext.len() {
            return &name[..name.len() - ext.len()];
        }
    }
    name
}

fn normalize_slash_lower(s: &str) -> String {
    s.replace('\\', "/").trim().to_ascii_lowercase()
}

fn clean_lex_path(path: &Path) -> std::path::PathBuf {
    let mut out = std::path::PathBuf::new();
    for comp in path.components() {
        match comp {
            std::path::Component::CurDir => {}
            std::path::Component::ParentDir => {
                out.pop();
            }
            c => out.push(c.as_os_str()),
        }
    }
    out
}

fn same_target_path(a: &Path, b: &Path) -> bool {
    let ca = clean_lex_path(a).to_string_lossy().replace('\\', "/");
    let cb = clean_lex_path(b).to_string_lossy().replace('\\', "/");
    if cfg!(windows) {
        ca.eq_ignore_ascii_case(&cb)
    } else {
        ca == cb
    }
}

fn extract_first_h1(content: &str, fallback: &str) -> String {
    for line in content.lines().take(25) {
        let t = line.trim();
        if let Some(rest) = t.strip_prefix("# ") {
            let clean = rest.trim();
            if !clean.is_empty() {
                return clean.to_string();
            }
        }
    }
    fallback.to_string()
}

fn line_matches_wikilink(line: &str, target_stem: &str, target_rel_stem: &str) -> bool {
    let mut rest = line;
    while let Some(start) = rest.find("[[") {
        let is_embed = start > 0 && rest.as_bytes()[start - 1] == b'!';
        let after = &rest[start + 2..];
        let Some(end) = after.find("]]") else {
            break;
        };
        if !is_embed {
            let inner = &after[..end];
            let link_part = inner.split('|').next().unwrap_or(inner).trim();
            let doc_part = link_part.split('#').next().unwrap_or(link_part).trim();
            if !doc_part.is_empty() {
                let norm = normalize_slash_lower(doc_part);
                let norm_no_ext = strip_md_extension(&norm).trim_start_matches("./");
                if norm_no_ext == target_stem || norm_no_ext == target_rel_stem {
                    return true;
                }
            }
        }
        rest = &after[end + 2..];
    }
    false
}

fn line_matches_mdlink(
    line: &str,
    source_dir: &Path,
    target_path: &Path,
    target_name_lower: &str,
) -> bool {
    let mut rest = line;
    while let Some(open) = rest.find("](") {
        // 跳过图片链接 `![...](...)`
        let prefix = &rest[..open];
        let is_image = prefix
            .rfind('[')
            .map(|b| b > 0 && prefix.as_bytes()[b - 1] == b'!')
            .unwrap_or(false);
        let after = &rest[open + 2..];
        let Some(close) = after.find(')') else {
            break;
        };
        if !is_image {
            let raw_href = after[..close]
                .trim()
                .trim_start_matches('<')
                .trim_end_matches('>')
                .split_whitespace()
                .next()
                .unwrap_or("");
            let lower = raw_href.to_ascii_lowercase();
            if !raw_href.is_empty()
                && !raw_href.starts_with('#')
                && !lower.starts_with("http://")
                && !lower.starts_with("https://")
                && !lower.starts_with("mailto:")
            {
                let path_only = raw_href
                    .split('#')
                    .next()
                    .unwrap_or(raw_href)
                    .split('?')
                    .next()
                    .unwrap_or(raw_href);
                if !path_only.is_empty() {
                    let clean_rel = path_only.trim_start_matches("file:///");
                    let candidate = if Path::new(clean_rel).is_absolute() {
                        clean_lex_path(Path::new(clean_rel))
                    } else {
                        clean_lex_path(&source_dir.join(clean_rel))
                    };
                    if same_target_path(&candidate, target_path) {
                        return true;
                    }
                    if let Some(fname) = candidate.file_name().and_then(|n| n.to_str()) {
                        if fname.eq_ignore_ascii_case(target_name_lower)
                            && same_target_path(
                                source_dir,
                                target_path.parent().unwrap_or(source_dir),
                            )
                        {
                            return true;
                        }
                    }
                }
            }
        }
        rest = &after[close + 1..];
    }
    false
}

pub fn find_backlinks_in_dir(
    root: &Path,
    target_path: &Path,
    limit: usize,
) -> Result<Vec<BacklinkHit>, String> {
    if !root.is_dir() {
        return Err("目录不存在".to_string());
    }

    let target_name = target_path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let target_name_lower = target_name.to_ascii_lowercase();
    let target_stem = strip_md_extension(&target_name_lower).to_string();
    if target_stem.is_empty() {
        return Ok(Vec::new());
    }

    let target_rel_stem = target_path
        .strip_prefix(root)
        .ok()
        .map(|p| {
            let s = p.to_string_lossy().replace('\\', "/").to_ascii_lowercase();
            strip_md_extension(&s).to_string()
        })
        .unwrap_or_else(|| target_stem.clone());

    let mut files = Vec::new();
    collect_files(root, root, 0, false, 600, &mut files);

    let mut hits = Vec::new();
    for (path, rel_path, _size, _is_code) in files {
        if hits.len() >= limit {
            break;
        }
        if same_target_path(&path, target_path) {
            continue;
        }
        let Ok(content) = fs::read_to_string(&path) else {
            continue;
        };
        let fallback_name = path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| rel_path.clone());
        let title = extract_first_h1(&content, &fallback_name);
        let source_dir = path.parent().unwrap_or(root);
        let mut in_fence = false;

        for (idx, line) in content.lines().enumerate() {
            let trim_start = line.trim_start();
            if trim_start.starts_with("```") || trim_start.starts_with("~~~") {
                in_fence = !in_fence;
                continue;
            }
            if in_fence {
                continue;
            }

            let kind = if line_matches_wikilink(line, &target_stem, &target_rel_stem) {
                Some("wikilink")
            } else if line_matches_mdlink(line, source_dir, target_path, &target_name_lower) {
                Some("mdlink")
            } else {
                None
            };

            if let Some(k) = kind {
                hits.push(BacklinkHit {
                    path: path.to_string_lossy().into_owned(),
                    rel_path: rel_path.clone(),
                    title: title.clone(),
                    line: idx + 1,
                    snippet: truncate_chars(line, 160),
                    kind: k.to_string(),
                });
                if hits.len() >= limit {
                    break;
                }
            }
        }
    }

    Ok(hits)
}

#[tauri::command]
pub fn find_backlinks(
    dir: String,
    target_path: String,
    max_results: Option<usize>,
) -> Result<Vec<BacklinkHit>, String> {
    let limit = max_results.unwrap_or(150).clamp(1, 500);
    find_backlinks_in_dir(Path::new(&dir), Path::new(&target_path), limit)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_wikilinks_and_markdown_links_and_skips_fenced_code() {
        let tmp = std::env::temp_dir().join("vsmreader_backlinks_test");
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(tmp.join("sub")).unwrap();

        let target = tmp.join("TargetNote.md");
        fs::write(&target, "# Target Note\nHello\n").unwrap();

        let source_a = tmp.join("Index.md");
        fs::write(
            &source_a,
            "# 索引页\n这里引用 [[TargetNote|目标]]。\n```md\n[[TargetNote]] 应该被忽略\n```\n",
        )
        .unwrap();

        let source_b = tmp.join("sub").join("Child.md");
        fs::write(
            &source_b,
            "# 子笔记\n查看 [详细说明](../TargetNote.md#section)。\n忽略 ![img](../TargetNote.md)\n",
        )
        .unwrap();

        let hits = find_backlinks_in_dir(&tmp, &target, 50).unwrap();
        assert_eq!(hits.len(), 2);
        assert!(hits.iter().any(|h| h.kind == "wikilink" && h.title == "索引页" && h.line == 2));
        assert!(hits.iter().any(|h| h.kind == "mdlink" && h.title == "子笔记" && h.line == 2));

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn skips_sensitive_secret_and_env_files_while_keeping_normal_code() {
        assert!(is_sensitive_file(".env.local"));
        assert!(is_sensitive_file("secrets.yaml"));
        assert!(is_sensitive_file("db_credentials.json"));
        assert!(is_sensitive_file("id_rsa"));
        assert!(is_sensitive_file("prod.key"));
        assert!(!is_sensitive_file("auth_middleware.ts"));
        assert!(!is_sensitive_file("token_bucket.py"));
        assert!(!is_sensitive_file("app_config.yaml"));
        assert!(!is_sensitive_file("db_helper.py"));

        let tmp = std::env::temp_dir().join("vsmreader_sensitive_filter_test");
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();

        fs::write(tmp.join(".env.local"), "API_KEY=secret123").unwrap();
        fs::write(tmp.join("secrets.yaml"), "db_pass: secret123").unwrap();
        fs::write(tmp.join("db_credentials.json"), "{\"password\":\"secret123\"}").unwrap();
        fs::write(tmp.join("id_rsa"), "PRIVATE KEY secret123").unwrap();
        fs::write(tmp.join("prod.key"), "PRIVATE KEY secret123").unwrap();

        fs::write(tmp.join("sample_module.py"), "# safe python secret123 note\n").unwrap();
        fs::write(tmp.join("auth_middleware.ts"), "export const secret123 = false;\n").unwrap();
        fs::write(tmp.join("app_config.yaml"), "mode: secret123\n").unwrap();

        let listed = list_workspace_files(tmp.to_string_lossy().into_owned(), true, Some(50)).unwrap();
        let names: Vec<&str> = listed.iter().map(|f| f.rel_path.as_str()).collect();
        assert!(!names.contains(&".env.local"));
        assert!(!names.contains(&"secrets.yaml"));
        assert!(!names.contains(&"db_credentials.json"));
        assert!(!names.contains(&"id_rsa"));
        assert!(!names.contains(&"prod.key"));
        assert!(names.contains(&"sample_module.py"));
        assert!(names.contains(&"auth_middleware.ts"));
        assert!(names.contains(&"app_config.yaml"));

        let hits = search_in_dir(
            tmp.to_string_lossy().into_owned(),
            "secret123".to_string(),
            false,
            true,
            Some(50),
        )
        .unwrap();
        let hit_files: Vec<&str> = hits.iter().map(|h| h.rel_path.as_str()).collect();
        assert!(!hit_files.contains(&"secrets.yaml"));
        assert!(!hit_files.contains(&"db_credentials.json"));
        assert!(hit_files.contains(&"sample_module.py"));
        assert!(hit_files.contains(&"auth_middleware.ts"));
        assert!(hit_files.contains(&"app_config.yaml"));

        let _ = fs::remove_dir_all(&tmp);
    }
}
