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

// ==================== 知识图谱与 Vault 体检扫描 ====================

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
pub struct VaultTaskItem {
    pub line: usize,
    pub done: bool,
    pub text: String,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
pub struct VaultLinkRef {
    pub raw_target: String,
    pub line: usize,
    pub kind: String, // "wikilink" | "mdlink"
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
pub struct VaultNoteMeta {
    pub path: String,
    pub rel_path: String,
    pub title: String,
    pub size: u64,
    pub words: usize,
    pub tags: Vec<String>,
    pub headings: Vec<String>,
    pub tasks: Vec<VaultTaskItem>,
    pub outgoing: Vec<VaultLinkRef>,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
pub struct VaultGraphEdge {
    pub source_rel: String,
    pub target_rel: String,
    pub kind: String, // "wikilink" | "mdlink"
    pub line: usize,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
pub struct VaultBrokenLink {
    pub source_path: String,
    pub source_rel: String,
    pub raw_target: String,
    pub line: usize,
    pub kind: String, // "wikilink" | "mdlink"
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
pub struct VaultGraphScan {
    pub root: String,
    pub notes: Vec<VaultNoteMeta>,
    pub edges: Vec<VaultGraphEdge>,
    pub broken_links: Vec<VaultBrokenLink>,
    pub orphan_rel_paths: Vec<String>,
    pub total_tasks: usize,
    pub done_tasks: usize,
}

fn is_tag_char(c: char) -> bool {
    c.is_alphanumeric()
        || c == '_'
        || c == '-'
        || c == '/'
        || ('\u{4e00}'..='\u{9fff}').contains(&c)
}

fn is_tag_start_char(c: char) -> bool {
    c.is_alphanumeric() || c == '_' || ('\u{4e00}'..='\u{9fff}').contains(&c)
}

fn is_hex_color(tag: &str) -> bool {
    matches!(tag.len(), 3 | 4 | 6 | 8) && tag.bytes().all(|b| b.is_ascii_hexdigit())
}

fn push_unique_tag(tags: &mut Vec<String>, raw: &str) {
    let cleaned = raw
        .trim()
        .trim_start_matches('#')
        .trim_matches(|c: char| matches!(c, '"' | '\'' | ',' | ';' | '.' | ')'));
    if cleaned.is_empty() || cleaned.chars().count() > 32 {
        return;
    }
    if cleaned.chars().all(|c| c.is_ascii_digit()) {
        return;
    }
    if is_hex_color(cleaned) && !cleaned.chars().any(|c| ('\u{4e00}'..='\u{9fff}').contains(&c)) {
        return;
    }
    if !tags.iter().any(|t| t.eq_ignore_ascii_case(cleaned)) {
        tags.push(cleaned.to_string());
    }
}

fn extract_frontmatter_tags(lines: &[&str]) -> (usize, Vec<String>) {
    let mut tags = Vec::new();
    if lines.first().map(|l| l.trim()) != Some("---") {
        return (0, tags);
    }
    let mut end_idx = 0usize;
    for (i, line) in lines.iter().enumerate().skip(1).take(60) {
        let t = line.trim();
        if t == "---" || t == "..." {
            end_idx = i + 1;
            break;
        }
    }
    if end_idx == 0 {
        return (0, tags);
    }
    let mut in_tags_list = false;
    for line in &lines[1..end_idx - 1] {
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix("tags:") {
            let val = rest.trim();
            if val.is_empty() {
                in_tags_list = true;
            } else {
                in_tags_list = false;
                let inner = val.trim_start_matches('[').trim_end_matches(']');
                for part in inner.split([',', '，']) {
                    push_unique_tag(&mut tags, part);
                }
            }
            continue;
        }
        if in_tags_list {
            if let Some(item) = trimmed.strip_prefix("- ") {
                push_unique_tag(&mut tags, item);
            } else if !trimmed.is_empty() && !trimmed.starts_with('#') {
                in_tags_list = false;
            }
        }
    }
    (end_idx, tags)
}

fn extract_inline_tags_from_line(line: &str, tags: &mut Vec<String>) {
    let chars: Vec<char> = line.chars().collect();
    let mut i = 0usize;
    let mut in_code = false;
    let mut paren_depth = 0usize;
    let mut in_wiki = false;

    while i < chars.len() {
        let c = chars[i];
        if c == '`' {
            in_code = !in_code;
            i += 1;
            continue;
        }
        if in_code {
            i += 1;
            continue;
        }
        if c == '[' && i + 1 < chars.len() && chars[i + 1] == '[' {
            in_wiki = true;
            i += 2;
            continue;
        }
        if in_wiki && c == ']' && i + 1 < chars.len() && chars[i + 1] == ']' {
            in_wiki = false;
            i += 2;
            continue;
        }
        if c == '(' && i > 0 && chars[i - 1] == ']' {
            paren_depth += 1;
            i += 1;
            continue;
        }
        if paren_depth > 0 {
            if c == '(' {
                paren_depth += 1;
            } else if c == ')' {
                paren_depth -= 1;
            }
            i += 1;
            continue;
        }
        if in_wiki {
            i += 1;
            continue;
        }
        if c == '#' {
            let prev_ok = i == 0
                || chars[i - 1].is_whitespace()
                || matches!(chars[i - 1], '(' | '（' | '[' | '，' | '。' | '；' | '：' | '|' | ',');
            if prev_ok && i + 1 < chars.len() && is_tag_start_char(chars[i + 1]) {
                let start = i + 1;
                let mut end = start;
                while end < chars.len() && is_tag_char(chars[end]) && end - start < 32 {
                    end += 1;
                }
                let tag: String = chars[start..end].iter().collect();
                push_unique_tag(tags, &tag);
                i = end;
                continue;
            }
        }
        i += 1;
    }
}

fn is_md_like_target(path_part: &str) -> bool {
    let lower = path_part.to_ascii_lowercase();
    if lower.ends_with(".md")
        || lower.ends_with(".markdown")
        || lower.ends_with(".mdx")
        || lower.ends_with(".txt")
    {
        return true;
    }
    let fname = path_part.rsplit(['/', '\\']).next().unwrap_or(path_part);
    !fname.is_empty() && !fname.contains('.')
}

fn extract_wikilinks_from_line(line: &str, line_no: usize, out: &mut Vec<VaultLinkRef>) {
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
                out.push(VaultLinkRef {
                    raw_target: doc_part.to_string(),
                    line: line_no,
                    kind: "wikilink".to_string(),
                });
            }
        }
        rest = &after[end + 2..];
    }
}

fn extract_mdlinks_from_line(line: &str, line_no: usize, out: &mut Vec<VaultLinkRef>) {
    let mut rest = line;
    while let Some(open) = rest.find("](") {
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
            let external = lower.starts_with("http://")
                || lower.starts_with("https://")
                || lower.starts_with("mailto:")
                || lower.starts_with("data:")
                || lower.starts_with("blob:")
                || lower.starts_with("tel:")
                || lower.starts_with("javascript:");
            if !raw_href.is_empty() && !raw_href.starts_with('#') && !external {
                let path_only = raw_href
                    .split('#')
                    .next()
                    .unwrap_or(raw_href)
                    .split('?')
                    .next()
                    .unwrap_or(raw_href)
                    .trim();
                if !path_only.is_empty() && is_md_like_target(path_only) {
                    out.push(VaultLinkRef {
                        raw_target: path_only.to_string(),
                        line: line_no,
                        kind: "mdlink".to_string(),
                    });
                }
            }
        }
        rest = &after[close + 1..];
    }
}

fn parse_task_line(line: &str, line_no: usize) -> Option<VaultTaskItem> {
    let t = line.trim_start();
    let (done, rest) = if let Some(r) = t.strip_prefix("- [ ] ").or_else(|| t.strip_prefix("* [ ] ")) {
        (false, r)
    } else if let Some(r) = t
        .strip_prefix("- [x] ")
        .or_else(|| t.strip_prefix("- [X] "))
        .or_else(|| t.strip_prefix("* [x] "))
        .or_else(|| t.strip_prefix("* [X] "))
    {
        (true, r)
    } else {
        return None;
    };
    let text = rest.trim();
    if text.is_empty() {
        return None;
    }
    Some(VaultTaskItem {
        line: line_no,
        done,
        text: truncate_chars(text, 180),
    })
}

fn count_note_words(content: &str) -> usize {
    let mut cjk = 0usize;
    let mut in_word = false;
    let mut ascii_words = 0usize;
    for c in content.chars() {
        if ('\u{4e00}'..='\u{9fff}').contains(&c) {
            cjk += 1;
            in_word = false;
        } else if c.is_alphanumeric() {
            if !in_word {
                ascii_words += 1;
                in_word = true;
            }
        } else {
            in_word = false;
        }
    }
    cjk + ascii_words
}

pub fn scan_knowledge_graph_in_dir(
    root: &Path,
    max_files: usize,
) -> Result<VaultGraphScan, String> {
    if !root.is_dir() {
        return Err("目录不存在".to_string());
    }
    let canon_root = fs::canonicalize(root).unwrap_or_else(|_| root.to_path_buf());
    let limit = max_files.clamp(1, 600);
    let mut files = Vec::new();
    collect_files(root, root, 0, false, limit, &mut files);

    let mut notes = Vec::with_capacity(files.len());
    let mut total_tasks = 0usize;
    let mut done_tasks = 0usize;

    for (path, rel_path, size, _is_code) in files {
        // 防止符号链接越界读取目录外文件
        if let Ok(canon_file) = fs::canonicalize(&path) {
            if !canon_file.starts_with(&canon_root) {
                continue;
            }
        }
        let Ok(content) = fs::read_to_string(&path) else {
            continue;
        };
        let lines: Vec<&str> = content.lines().collect();
        let (body_start, mut tags) = extract_frontmatter_tags(&lines);
        let fallback_name = path
            .file_name()
            .map(|n| strip_md_extension(&n.to_string_lossy()).to_string())
            .unwrap_or_else(|| rel_path.clone());
        let title = extract_first_h1(&content, &fallback_name);

        let mut headings = Vec::new();
        let mut tasks = Vec::new();
        let mut outgoing = Vec::new();
        let mut in_fence = false;

        for (idx, line) in lines.iter().enumerate().skip(body_start) {
            let line_no = idx + 1;
            let trim_start = line.trim_start();
            if trim_start.starts_with("```") || trim_start.starts_with("~~~") {
                in_fence = !in_fence;
                continue;
            }
            if in_fence {
                continue;
            }
            // 提取 #..### 标题
            if trim_start.starts_with('#') {
                let hashes = trim_start.chars().take_while(|&c| c == '#').count();
                if (1..=3).contains(&hashes) {
                    let after = &trim_start[hashes..];
                    if after.starts_with(' ') || after.starts_with('\t') {
                        let h = after.trim();
                        if !h.is_empty() && headings.len() < 40 {
                            headings.push(truncate_chars(h, 80));
                        }
                        continue;
                    }
                }
            }
            extract_inline_tags_from_line(line, &mut tags);
            extract_wikilinks_from_line(line, line_no, &mut outgoing);
            extract_mdlinks_from_line(line, line_no, &mut outgoing);
            if let Some(task) = parse_task_line(line, line_no) {
                total_tasks += 1;
                if task.done {
                    done_tasks += 1;
                }
                if tasks.len() < 40 {
                    tasks.push(task);
                }
            }
        }

        notes.push(VaultNoteMeta {
            path: path.to_string_lossy().into_owned(),
            rel_path,
            title,
            size,
            words: count_note_words(&content),
            tags,
            headings,
            tasks,
            outgoing,
        });
    }

    // 建立大小写不敏感索引，用于解析 [[WikiLink]] 与相对 Markdown 链接
    let mut by_rel_stem: std::collections::HashMap<String, usize> = std::collections::HashMap::new();
    let mut by_stem: std::collections::HashMap<String, Vec<usize>> = std::collections::HashMap::new();
    let mut by_clean_path: std::collections::HashMap<String, usize> = std::collections::HashMap::new();

    for (i, n) in notes.iter().enumerate() {
        let rel_norm = normalize_slash_lower(&n.rel_path);
        let rel_stem = strip_md_extension(&rel_norm).to_string();
        by_rel_stem.insert(rel_stem.clone(), i);
        let stem = rel_stem.rsplit('/').next().unwrap_or(&rel_stem).to_string();
        by_stem.entry(stem).or_default().push(i);
        let clean_abs = clean_lex_path(Path::new(&n.path)).to_string_lossy().replace('\\', "/");
        by_clean_path.insert(
            if cfg!(windows) { clean_abs.to_ascii_lowercase() } else { clean_abs },
            i,
        );
    }

    let mut edges: Vec<VaultGraphEdge> = Vec::new();
    let mut edge_seen: std::collections::HashSet<(usize, usize, String)> = std::collections::HashSet::new();
    let mut broken_links: Vec<VaultBrokenLink> = Vec::new();
    let mut in_deg = vec![0usize; notes.len()];
    let mut out_deg = vec![0usize; notes.len()];

    for (src_idx, note) in notes.iter().enumerate() {
        let src_path = Path::new(&note.path);
        let src_dir = src_path.parent().unwrap_or(root);
        let src_rel_dir = Path::new(&note.rel_path)
            .parent()
            .map(|p| normalize_slash_lower(&p.to_string_lossy()))
            .unwrap_or_default();

        for link in &note.outgoing {
            let resolved: Option<usize> = if link.kind == "wikilink" {
                let norm = normalize_slash_lower(&link.raw_target);
                let norm_no_ext = strip_md_extension(&norm).trim_start_matches("./");
                if let Some(&idx) = by_rel_stem.get(norm_no_ext) {
                    Some(idx)
                } else if !src_rel_dir.is_empty() && !norm_no_ext.contains('/') {
                    let same_dir_key = format!("{src_rel_dir}/{norm_no_ext}");
                    by_rel_stem.get(&same_dir_key).copied().or_else(|| {
                        by_stem.get(norm_no_ext).and_then(|v| v.first().copied())
                    })
                } else {
                    by_stem.get(norm_no_ext).and_then(|v| v.first().copied())
                }
            } else {
                let clean_rel = link.raw_target.trim_start_matches("file:///");
                let candidate = if Path::new(clean_rel).is_absolute() {
                    clean_lex_path(Path::new(clean_rel))
                } else {
                    clean_lex_path(&src_dir.join(clean_rel))
                };
                let cand_str = candidate.to_string_lossy().replace('\\', "/");
                let cand_key = if cfg!(windows) {
                    cand_str.to_ascii_lowercase()
                } else {
                    cand_str
                };
                by_clean_path
                    .get(&cand_key)
                    .copied()
                    .or_else(|| {
                        let with_md = format!("{cand_key}.md");
                        by_clean_path.get(&with_md).copied()
                    })
                    .or_else(|| {
                        let rel_guess = normalize_slash_lower(clean_rel);
                        let rel_stem = strip_md_extension(&rel_guess).trim_start_matches("./");
                        by_rel_stem.get(rel_stem).copied()
                    })
            };

            match resolved {
                Some(dst_idx) => {
                    if dst_idx == src_idx {
                        continue;
                    }
                    let key = (src_idx, dst_idx, link.kind.clone());
                    if edge_seen.insert(key) {
                        out_deg[src_idx] += 1;
                        in_deg[dst_idx] += 1;
                        edges.push(VaultGraphEdge {
                            source_rel: note.rel_path.clone(),
                            target_rel: notes[dst_idx].rel_path.clone(),
                            kind: link.kind.clone(),
                            line: link.line,
                        });
                    }
                }
                None => {
                    broken_links.push(VaultBrokenLink {
                        source_path: note.path.clone(),
                        source_rel: note.rel_path.clone(),
                        raw_target: link.raw_target.clone(),
                        line: link.line,
                        kind: link.kind.clone(),
                    });
                }
            }
        }
    }

    let orphan_rel_paths = if notes.len() > 1 {
        notes
            .iter()
            .enumerate()
            .filter(|(i, _)| in_deg[*i] == 0 && out_deg[*i] == 0)
            .map(|(_, n)| n.rel_path.clone())
            .collect()
    } else {
        Vec::new()
    };

    Ok(VaultGraphScan {
        root: root.to_string_lossy().into_owned(),
        notes,
        edges,
        broken_links,
        orphan_rel_paths,
        total_tasks,
        done_tasks,
    })
}

#[tauri::command]
pub fn scan_knowledge_graph(
    dir: String,
    max_files: Option<usize>,
) -> Result<VaultGraphScan, String> {
    let limit = max_files.unwrap_or(300).clamp(1, 600);
    scan_knowledge_graph_in_dir(Path::new(&dir), limit)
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

    #[test]
    fn scans_knowledge_graph_tags_tasks_edges_broken_orphans_and_skips_secrets() {
        let tmp = std::env::temp_dir().join("vsmreader_graph_scan_test");
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(tmp.join("sub")).unwrap();

        fs::write(
            tmp.join("Hub.md"),
            "---\ntags: [架构, AI]\n---\n# 知识中心\n关联 [[sub/Guide|指南]] 与 [缺失](./Missing.md) 以及 [[GhostNote]]。\n正文标签 #核心方案 不含 `#ff0000` 和 [锚点](#sec1)。\n- [x] 完成调研\n- [ ] 整理规范\n```md\n[[ShouldIgnore]] #IgnoreTag\n- [ ] 忽略代码块待办\n```\n",
        )
        .unwrap();

        fs::write(
            tmp.join("sub").join("Guide.md"),
            "# 实战指南\n返回 [[Hub]]，图片忽略 ![pic](../logo.png)。\n标签 #实战/进阶\n* [ ] 补全示例\n",
        )
        .unwrap();

        fs::write(tmp.join("Alone.md"), "# 孤岛笔记\n暂时没有连边。\n").unwrap();
        fs::write(tmp.join(".env.local"), "API_KEY=should_never_appear").unwrap();
        fs::write(tmp.join("secrets.yaml"), "token: hidden").unwrap();

        let scan = scan_knowledge_graph_in_dir(&tmp, 100).unwrap();
        let rels: Vec<&str> = scan.notes.iter().map(|n| n.rel_path.as_str()).collect();
        assert_eq!(scan.notes.len(), 3);
        assert!(!rels.contains(&".env.local"));
        assert!(!rels.contains(&"secrets.yaml"));

        let hub = scan.notes.iter().find(|n| n.rel_path == "Hub.md").unwrap();
        assert_eq!(hub.title, "知识中心");
        assert!(hub.tags.iter().any(|t| t == "架构"));
        assert!(hub.tags.iter().any(|t| t == "AI"));
        assert!(hub.tags.iter().any(|t| t == "核心方案"));
        assert!(!hub.tags.iter().any(|t| t.eq_ignore_ascii_case("ff0000")));
        assert!(!hub.tags.iter().any(|t| t.eq_ignore_ascii_case("IgnoreTag")));
        assert!(!hub.tags.iter().any(|t| t.eq_ignore_ascii_case("sec1")));
        assert_eq!(hub.tasks.len(), 2);

        assert_eq!(scan.total_tasks, 3);
        assert_eq!(scan.done_tasks, 1);
        assert_eq!(scan.edges.len(), 2);
        assert!(scan
            .edges
            .iter()
            .any(|e| e.source_rel == "Hub.md" && e.target_rel == "sub/Guide.md"));
        assert!(scan
            .edges
            .iter()
            .any(|e| e.source_rel == "sub/Guide.md" && e.target_rel == "Hub.md"));
        assert_eq!(scan.broken_links.len(), 2);
        assert!(scan
            .broken_links
            .iter()
            .any(|b| b.raw_target == "GhostNote" && b.kind == "wikilink"));
        assert!(scan
            .broken_links
            .iter()
            .any(|b| b.raw_target == "./Missing.md" && b.kind == "mdlink"));
        assert_eq!(scan.orphan_rel_paths, vec!["Alone.md".to_string()]);

        let _ = fs::remove_dir_all(&tmp);
    }
}
