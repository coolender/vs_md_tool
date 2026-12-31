use serde::Serialize;
use std::collections::HashMap;
use std::path::Path;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use std::fs;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use std::process::Command;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use std::sync::atomic::{AtomicU64, Ordering};

#[cfg(not(any(target_os = "android", target_os = "ios")))]
const EMPTY_TREE_HASH: &str = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
#[cfg(not(any(target_os = "android", target_os = "ios")))]
const MAX_CONTENT_BYTES: usize = 2 * 1024 * 1024;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
static COMMIT_TMP_SEQ: AtomicU64 = AtomicU64::new(1);

#[derive(Serialize, Debug, Clone, Default)]
pub struct GitRepoInfo {
    pub is_repo: bool,
    pub repo_root: String,
    pub branch: String,
    pub head_short: String,
    pub head_subject: String,
    pub staged_count: usize,
    pub modified_count: usize,
    pub untracked_count: usize,
    pub ahead: usize,
    pub behind: usize,
}

#[derive(Serialize, Debug, Clone)]
pub struct GitFileStatus {
    pub rel_path: String,
    pub orig_path: Option<String>,
    pub abs_path: String,
    pub index_status: String,
    pub worktree_status: String,
    pub staged: bool,
    pub unstaged: bool,
    /// "modified" | "added" | "deleted" | "renamed" | "copied" | "untracked" | "conflict"
    pub kind: String,
    pub is_sensitive: bool,
}

#[derive(Serialize, Debug, Clone)]
pub struct GitCommitItem {
    pub hash: String,
    pub short_hash: String,
    pub author: String,
    pub date: String,
    pub relative_date: String,
    pub refs: String,
    pub subject: String,
}

#[derive(Serialize, Debug, Clone)]
pub struct GitRefItem {
    pub name: String,
    /// "branch" | "remote" | "tag"
    pub kind: String,
    pub short_hash: String,
    pub subject: String,
    pub date: String,
}

#[derive(Serialize, Debug, Clone)]
pub struct GitDiffFileStat {
    pub path: String,
    pub additions: usize,
    pub deletions: usize,
    pub status: String,
    pub is_sensitive: bool,
}

#[derive(Serialize, Debug, Clone)]
pub struct GitDiffPayload {
    pub repo_root: String,
    pub old_label: String,
    pub new_label: String,
    pub unified_patch: String,
    pub old_content: String,
    pub new_content: String,
    pub files: Vec<GitDiffFileStat>,
    pub total_additions: usize,
    pub total_deletions: usize,
    pub truncated: bool,
}

#[derive(Serialize, Debug, Clone)]
pub struct GitBlameLine {
    pub line: usize,
    pub commit_hash: String,
    pub short_hash: String,
    pub author: String,
    pub date: String,
    pub summary: String,
    pub is_uncommitted: bool,
}

/// 校验 Git revision 参数，防止 flag 注入与控制字符。
pub(crate) fn validate_git_rev(rev: &str) -> Result<String, String> {
    let trimmed = rev.trim();
    if trimmed.is_empty() {
        return Err("Git 版本标识不能为空".to_string());
    }
    if trimmed.len() > 200 {
        return Err("Git 版本标识过长".to_string());
    }
    if trimmed.starts_with('-') {
        return Err("Git 版本标识不能以 '-' 开头".to_string());
    }
    if trimmed
        .chars()
        .any(|c| c == '\0' || c == '\r' || c == '\n' || c.is_control() || c.is_whitespace())
    {
        return Err("Git 版本标识包含非法字符".to_string());
    }
    if trimmed.contains("..") {
        return Err("单个 Git 版本标识不能包含 '..'".to_string());
    }
    Ok(trimmed.to_string())
}

/// 判断路径是否属于敏感文件（.env*、密钥、凭证等），不把锁文件误标为敏感凭证。
fn is_sensitive_repo_path(rel_path: &str) -> bool {
    let cleaned = rel_path.trim().trim_matches('"').replace('\\', "/");
    if cleaned.is_empty() {
        return false;
    }
    let segments: Vec<&str> = cleaned.split('/').filter(|s| !s.is_empty()).collect();
    if segments
        .iter()
        .any(|s| s.to_ascii_lowercase().starts_with(".env"))
    {
        return true;
    }
    let file_name = segments.last().copied().unwrap_or(cleaned.as_str());
    crate::search::is_sensitive_file(file_name)
}

/// 将绝对路径或相对路径规范化为仓库内相对 POSIX 路径，并拒绝逃逸与 '-' 开头参数。
pub(crate) fn resolve_repo_rel_path(repo_root: &Path, file_path: &str) -> Result<String, String> {
    let raw = file_path.trim().trim_matches('"');
    if raw.is_empty() {
        return Err("文件路径不能为空".to_string());
    }
    if raw.chars().any(|c| c == '\0' || c == '\r' || c == '\n') {
        return Err("文件路径包含非法控制字符".to_string());
    }

    let root_norm = repo_root
        .to_string_lossy()
        .replace('\\', "/")
        .trim_end_matches('/')
        .to_string();
    let raw_norm = raw.replace('\\', "/");

    let candidate = if cfg!(target_os = "windows") {
        let root_lower = root_norm.to_ascii_lowercase();
        let raw_lower = raw_norm.to_ascii_lowercase();
        if raw_lower == root_lower {
            return Err("路径指向仓库根目录而非具体文件".to_string());
        } else if raw_lower.starts_with(&format!("{root_lower}/")) {
            raw_norm[root_norm.len() + 1..].to_string()
        } else if raw_norm.contains(':') || raw_norm.starts_with('/') {
            return Err("文件不在当前 Git 仓库内".to_string());
        } else {
            raw_norm
        }
    } else if raw_norm == root_norm {
        return Err("路径指向仓库根目录而非具体文件".to_string());
    } else if raw_norm.starts_with(&format!("{root_norm}/")) {
        raw_norm[root_norm.len() + 1..].to_string()
    } else if raw_norm.starts_with('/') {
        return Err("文件不在当前 Git 仓库内".to_string());
    } else {
        raw_norm
    };

    let mut parts: Vec<&str> = Vec::new();
    for seg in candidate.split('/') {
        if seg.is_empty() || seg == "." {
            continue;
        }
        if seg == ".." {
            return Err("文件路径不允许包含 '..' 越界段".to_string());
        }
        parts.push(seg);
    }
    if parts.is_empty() {
        return Err("无效的仓库相对路径".to_string());
    }
    let rel = parts.join("/");
    if rel.starts_with('-') {
        return Err("文件路径不能以 '-' 开头".to_string());
    }
    Ok(rel)
}

/// Howard Hinnant civil-from-days: 将 Unix epoch 天数转为公历 (year, month, day)。
pub(crate) fn unix_days_to_ymd(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64; // [0, 146096]
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365; // [0, 399]
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100); // [0, 365]
    let mp = (5 * doy + 2) / 153; // [0, 11]
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32; // [1, 31]
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32; // [1, 12]
    let year = if m <= 2 { y + 1 } else { y };
    (year, m, d)
}

fn format_unix_date(epoch_secs: i64) -> String {
    let days = epoch_secs.div_euclid(86_400);
    let (y, m, d) = unix_days_to_ymd(days);
    format!("{y:04}-{m:02}-{d:02}")
}

fn unquote_git_path(s: &str) -> String {
    let trimmed = s.trim();
    if trimmed.len() >= 2 && trimmed.starts_with('"') && trimmed.ends_with('"') {
        trimmed[1..trimmed.len() - 1]
            .replace("\\\"", "\"")
            .replace("\\\\", "\\")
    } else {
        trimmed.to_string()
    }
}

pub(crate) fn parse_porcelain_status(repo_root: &Path, raw: &str) -> Vec<GitFileStatus> {
    let mut out = Vec::new();
    for line in raw.lines() {
        let line = line.trim_end_matches('\r');
        if line.len() < 4 {
            continue;
        }
        let bytes = line.as_bytes();
        let x = bytes[0] as char;
        let y = bytes[1] as char;
        let path_part = &line[3..];

        let (orig_path, rel_raw) = if (x == 'R' || x == 'C' || y == 'R' || y == 'C')
            && path_part.contains(" -> ")
        {
            let (old_p, new_p) = path_part.split_once(" -> ").unwrap();
            (Some(unquote_git_path(old_p)), unquote_git_path(new_p))
        } else {
            (None, unquote_git_path(path_part))
        };

        let rel_path = rel_raw.replace('\\', "/");
        let abs_path = repo_root
            .join(rel_path.replace('/', std::path::MAIN_SEPARATOR_STR))
            .to_string_lossy()
            .into_owned();

        let (staged, unstaged, kind) = if x == '?' && y == '?' {
            (false, true, "untracked")
        } else if x == 'U' || y == 'U' || (x == 'A' && y == 'A') || (x == 'D' && y == 'D') {
            (x != ' ', y != ' ', "conflict")
        } else {
            let st = x != ' ' && x != '?';
            let un = y != ' ';
            let primary = if x != ' ' { x } else { y };
            let k = match primary {
                'A' => "added",
                'D' => "deleted",
                'R' => "renamed",
                'C' => "copied",
                _ => "modified",
            };
            (st, un, k)
        };

        let is_sensitive = is_sensitive_repo_path(&rel_path)
            || orig_path
                .as_deref()
                .map(is_sensitive_repo_path)
                .unwrap_or(false);

        out.push(GitFileStatus {
            rel_path,
            orig_path,
            abs_path,
            index_status: x.to_string(),
            worktree_status: y.to_string(),
            staged,
            unstaged,
            kind: kind.to_string(),
            is_sensitive,
        });
    }
    out
}

pub(crate) fn parse_blame_porcelain(raw: &str) -> Vec<GitBlameLine> {
    let mut cache: HashMap<String, (String, String, String, bool)> = HashMap::new();
    let mut out: Vec<GitBlameLine> = Vec::new();
    let mut cur_hash = String::new();
    let mut cur_line: usize = 0;

    for raw_line in raw.lines() {
        let line = raw_line.trim_end_matches('\r');
        if let Some(code_line) = line.strip_prefix('\t') {
            let _ = code_line;
            if !cur_hash.is_empty() && cur_line > 0 {
                let (author, date, summary, is_uncommitted) = cache
                    .get(&cur_hash)
                    .cloned()
                    .unwrap_or_else(|| (String::new(), String::new(), String::new(), false));
                let short_hash = if is_uncommitted {
                    "未提交".to_string()
                } else {
                    cur_hash.chars().take(7).collect()
                };
                out.push(GitBlameLine {
                    line: cur_line,
                    commit_hash: cur_hash.clone(),
                    short_hash,
                    author,
                    date,
                    summary,
                    is_uncommitted,
                });
            }
            cur_hash.clear();
            cur_line = 0;
            continue;
        }

        if cur_hash.is_empty() {
            let parts: Vec<&str> = line.split_whitespace().collect();
            if parts.len() >= 3
                && parts[0].len() >= 7
                && parts[0].chars().all(|c| c.is_ascii_hexdigit())
            {
                cur_hash = parts[0].to_string();
                cur_line = parts[2].parse::<usize>().unwrap_or(0);
                let is_uncommitted = cur_hash.chars().all(|c| c == '0');
                cache
                    .entry(cur_hash.clone())
                    .or_insert_with(|| (String::new(), String::new(), String::new(), is_uncommitted));
            }
            continue;
        }

        if let Some(val) = line.strip_prefix("author ") {
            if let Some(entry) = cache.get_mut(&cur_hash) {
                entry.0 = val.to_string();
            }
        } else if let Some(val) = line.strip_prefix("author-time ") {
            if let Ok(ts) = val.trim().parse::<i64>() {
                if let Some(entry) = cache.get_mut(&cur_hash) {
                    entry.1 = format_unix_date(ts);
                }
            }
        } else if let Some(val) = line.strip_prefix("summary ") {
            if let Some(entry) = cache.get_mut(&cur_hash) {
                entry.2 = val.to_string();
            }
        }
    }

    out
}

fn parse_diff_git_header_path(header: &str) -> String {
    let rest = header.trim_start_matches("diff --git ").trim();
    if let Some((_a, b)) = rest.split_once(" b/") {
        return unquote_git_path(b);
    }
    let parts: Vec<&str> = rest.split_whitespace().collect();
    if let Some(last) = parts.last() {
        return unquote_git_path(last.trim_start_matches("b/"));
    }
    unquote_git_path(rest)
}

pub(crate) fn parse_diff_file_stats(patch: &str) -> Vec<GitDiffFileStat> {
    let mut stats: Vec<GitDiffFileStat> = Vec::new();
    let mut current: Option<GitDiffFileStat> = None;
    let mut in_hunk = false;

    for raw_line in patch.lines() {
        let line = raw_line.trim_end_matches('\r');
        if line.starts_with("diff --git ") {
            if let Some(item) = current.take() {
                stats.push(item);
            }
            let path = parse_diff_git_header_path(line);
            let is_sensitive = is_sensitive_repo_path(&path);
            current = Some(GitDiffFileStat {
                path,
                additions: 0,
                deletions: 0,
                status: "modified".to_string(),
                is_sensitive,
            });
            in_hunk = false;
            continue;
        }
        let Some(item) = current.as_mut() else {
            continue;
        };
        if !in_hunk {
            if line.starts_with("new file mode ") {
                item.status = "added".to_string();
            } else if line.starts_with("deleted file mode ") {
                item.status = "deleted".to_string();
            } else if line.starts_with("rename from ") {
                item.status = "renamed".to_string();
            } else if line.starts_with("@@ ") {
                in_hunk = true;
            }
            continue;
        }
        if line.starts_with('+') && !line.starts_with("+++ ") {
            item.additions += 1;
        } else if line.starts_with('-') && !line.starts_with("--- ") {
            item.deletions += 1;
        } else if line.starts_with("@@ ") {
            // stay in hunk
        }
    }
    if let Some(item) = current {
        stats.push(item);
    }
    stats
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn run_git_raw(dir: &Path, args: &[&str]) -> Result<Vec<u8>, String> {
    let mut cmd = Command::new("git");
    cmd.arg("-C")
        .arg(dir)
        .arg("-c")
        .arg("core.quotepath=false")
        .args(args);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let output = cmd
        .output()
        .map_err(|e| format!("无法执行 git 命令（请确认已安装 git）: {e}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        return Err(if !stderr.is_empty() {
            stderr
        } else if !stdout.is_empty() {
            stdout
        } else {
            format!("git 命令失败: {:?}", args)
        });
    }
    Ok(output.stdout)
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn run_git(dir: &Path, args: &[&str]) -> Result<String, String> {
    let bytes = run_git_raw(dir, args)?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn run_git_trimmed(dir: &Path, args: &[&str]) -> Result<String, String> {
    Ok(run_git(dir, args)?.trim().to_string())
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn get_repo_root(dir: &str) -> Result<std::path::PathBuf, String> {
    let p = Path::new(dir);
    if !p.exists() {
        return Err(format!("目录不存在: {dir}"));
    }
    let check_dir = if p.is_file() {
        p.parent().ok_or_else(|| "无法确定父目录".to_string())?
    } else {
        p
    };
    let root = run_git_trimmed(check_dir, &["rev-parse", "--show-toplevel"])
        .map_err(|_| "当前目录不是 Git 仓库或未安装 git".to_string())?;
    Ok(std::path::PathBuf::from(root))
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn has_head_commit(root: &Path) -> bool {
    run_git_trimmed(root, &["rev-parse", "--verify", "HEAD"]).is_ok()
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn read_blob_at_spec(root: &Path, spec: &str) -> String {
    match run_git_raw(root, &["show", spec]) {
        Ok(bytes) if bytes.len() <= MAX_CONTENT_BYTES && !bytes.contains(&0) => {
            String::from_utf8_lossy(&bytes).into_owned()
        }
        _ => String::new(),
    }
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn read_disk_text(path: &Path) -> String {
    let Ok(meta) = fs::metadata(path) else {
        return String::new();
    };
    if !meta.is_file() || meta.len() as usize > MAX_CONTENT_BYTES {
        return String::new();
    }
    let Ok(bytes) = fs::read(path) else {
        return String::new();
    };
    if bytes.contains(&0) {
        return String::new();
    }
    String::from_utf8_lossy(&bytes).into_owned()
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn synthesize_untracked_patch(rel_path: &str, content: &str) -> String {
    let lines: Vec<&str> = content.lines().collect();
    let count = lines.len();
    let mut out = vec![
        format!("diff --git a/{rel_path} b/{rel_path}"),
        "new file mode 100644".to_string(),
        "--- /dev/null".to_string(),
        format!("+++ b/{rel_path}"),
        format!("@@ -0,0 +1,{count} @@"),
    ];
    for line in lines {
        out.push(format!("+{line}"));
    }
    out.join("\n")
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn parse_ahead_behind(root: &Path) -> (usize, usize) {
    let Ok(out) = run_git_trimmed(
        root,
        &["rev-list", "--left-right", "--count", "@{u}...HEAD"],
    ) else {
        return (0, 0);
    };
    let mut parts = out.split_whitespace();
    let behind = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
    let ahead = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
    (ahead, behind)
}

#[tauri::command]
pub fn git_repo_info(dir: String) -> Result<GitRepoInfo, String> {
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = dir;
        return Ok(GitRepoInfo::default());
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let Ok(root) = get_repo_root(&dir) else {
            return Ok(GitRepoInfo::default());
        };
        let repo_root = root.to_string_lossy().replace('\\', "/");
        let branch = run_git_trimmed(&root, &["rev-parse", "--abbrev-ref", "HEAD"])
            .unwrap_or_else(|_| "HEAD".to_string());
        let head_short =
            run_git_trimmed(&root, &["rev-parse", "--short", "HEAD"]).unwrap_or_default();
        let head_subject =
            run_git_trimmed(&root, &["log", "-1", "--format=%s"]).unwrap_or_default();
        let status_raw =
            run_git(&root, &["status", "--porcelain=v1", "-uall"]).unwrap_or_default();
        let changes = parse_porcelain_status(&root, &status_raw);
        let staged_count = changes.iter().filter(|c| c.staged).count();
        let untracked_count = changes.iter().filter(|c| c.kind == "untracked").count();
        let modified_count = changes
            .iter()
            .filter(|c| c.unstaged && c.kind != "untracked")
            .count();
        let (ahead, behind) = parse_ahead_behind(&root);

        Ok(GitRepoInfo {
            is_repo: true,
            repo_root,
            branch,
            head_short,
            head_subject,
            staged_count,
            modified_count,
            untracked_count,
            ahead,
            behind,
        })
    }
}

#[tauri::command]
pub fn git_list_changes(dir: String) -> Result<Vec<GitFileStatus>, String> {
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = dir;
        return Err("移动端不支持本地 Git 命令".to_string());
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let root = get_repo_root(&dir)?;
        let raw = run_git(&root, &["status", "--porcelain=v1", "-uall"])?;
        Ok(parse_porcelain_status(&root, &raw))
    }
}

#[tauri::command]
pub fn git_list_commits(
    dir: String,
    file_path: Option<String>,
    limit: Option<usize>,
    search: Option<String>,
) -> Result<Vec<GitCommitItem>, String> {
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = (dir, file_path, limit, search);
        return Err("移动端不支持本地 Git 命令".to_string());
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let root = get_repo_root(&dir)?;
        if !has_head_commit(&root) {
            return Ok(Vec::new());
        }
        let max_items = limit.unwrap_or(60).clamp(1, 200);
        let needle = search
            .as_deref()
            .map(|s| s.trim().to_lowercase())
            .filter(|s| !s.is_empty());
        let fetch_limit = if needle.is_some() { 300 } else { max_items };
        let fetch_str = fetch_limit.to_string();

        let mut args: Vec<String> = vec![
            "log".to_string(),
            "-n".to_string(),
            fetch_str,
            "--date=short".to_string(),
            "--format=%H%x1f%h%x1f%an%x1f%ad%x1f%ar%x1f%D%x1f%s%x1e".to_string(),
        ];

        if let Some(ref fp) = file_path {
            let trimmed = fp.trim();
            if !trimmed.is_empty() {
                let rel = resolve_repo_rel_path(&root, trimmed)?;
                args.push("--follow".to_string());
                args.push("--".to_string());
                args.push(rel);
            }
        }

        let arg_refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
        let raw = run_git(&root, &arg_refs)?;
        let mut items = Vec::new();
        for rec in raw.split('\x1e') {
            let rec = rec.trim_matches(|c| c == '\n' || c == '\r');
            if rec.is_empty() {
                continue;
            }
            let fields: Vec<&str> = rec.split('\x1f').collect();
            if fields.len() < 7 {
                continue;
            }
            let item = GitCommitItem {
                hash: fields[0].trim().to_string(),
                short_hash: fields[1].trim().to_string(),
                author: fields[2].trim().to_string(),
                date: fields[3].trim().to_string(),
                relative_date: fields[4].trim().to_string(),
                refs: fields[5].trim().to_string(),
                subject: fields[6].trim().to_string(),
            };
            if let Some(ref q) = needle {
                let hay = format!(
                    "{} {} {} {} {}",
                    item.hash, item.short_hash, item.author, item.refs, item.subject
                )
                .to_lowercase();
                if !hay.contains(q) {
                    continue;
                }
            }
            items.push(item);
            if items.len() >= max_items {
                break;
            }
        }
        Ok(items)
    }
}

#[tauri::command]
pub fn git_list_refs(dir: String) -> Result<Vec<GitRefItem>, String> {
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = dir;
        return Err("移动端不支持本地 Git 命令".to_string());
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let root = get_repo_root(&dir)?;
        let raw = run_git(
            &root,
            &[
                "for-each-ref",
                "--sort=-creatordate",
                "--count=120",
                "--format=%(refname)%1f%(refname:short)%1f%(objectname:short)%1f%(creatordate:short)%1f%(subject)%1e",
                "refs/heads",
                "refs/remotes",
                "refs/tags",
            ],
        )
        .unwrap_or_default();

        let mut out = Vec::new();
        for rec in raw.split('\x1e') {
            let rec = rec.trim_matches(|c| c == '\n' || c == '\r');
            if rec.is_empty() {
                continue;
            }
            let fields: Vec<&str> = rec.split('\x1f').collect();
            if fields.len() < 5 {
                continue;
            }
            let full = fields[0].trim();
            if full.starts_with("refs/remotes/") && full.ends_with("/HEAD") {
                continue;
            }
            let kind = if full.starts_with("refs/tags/") {
                "tag"
            } else if full.starts_with("refs/remotes/") {
                "remote"
            } else {
                "branch"
            };
            out.push(GitRefItem {
                name: fields[1].trim().to_string(),
                kind: kind.to_string(),
                short_hash: fields[2].trim().to_string(),
                date: fields[3].trim().to_string(),
                subject: fields[4].trim().to_string(),
            });
        }
        Ok(out)
    }
}

#[tauri::command]
pub fn git_get_diff(
    dir: String,
    mode: String,
    base_rev: Option<String>,
    target_rev: Option<String>,
    file_path: Option<String>,
    max_chars: Option<usize>,
    sanitize_for_ai: Option<bool>,
) -> Result<GitDiffPayload, String> {
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = (
            dir,
            mode,
            base_rev,
            target_rev,
            file_path,
            max_chars,
            sanitize_for_ai,
        );
        return Err("移动端不支持本地 Git 命令".to_string());
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let root = get_repo_root(&dir)?;
        let repo_root = root.to_string_lossy().replace('\\', "/");
        let rel_opt = match file_path.as_deref().map(|s| s.trim()).filter(|s| !s.is_empty()) {
            Some(fp) => Some(resolve_repo_rel_path(&root, fp)?),
            None => None,
        };
        let has_head = has_head_commit(&root);
        let sanitize = sanitize_for_ai.unwrap_or(false);
        let limit = max_chars.unwrap_or(120_000).clamp(2_000, 300_000);

        let old_label;
        let new_label;
        let mut raw_patch = String::new();
        let mut old_content = String::new();
        let mut new_content = String::new();

        match mode.trim() {
            "working" => {
                old_label = if has_head {
                    "HEAD".to_string()
                } else {
                    "空仓库".to_string()
                };
                new_label = "工作区".to_string();
                let mut is_untracked = false;
                if let Some(ref rel) = rel_opt {
                    let st = run_git(&root, &["status", "--porcelain=v1", "--", rel])
                        .unwrap_or_default();
                    if st.starts_with("?? ") {
                        is_untracked = true;
                    }
                }
                if is_untracked {
                    if let Some(ref rel) = rel_opt {
                        let abs = root.join(rel.replace('/', std::path::MAIN_SEPARATOR_STR));
                        new_content = read_disk_text(&abs);
                        raw_patch = synthesize_untracked_patch(rel, &new_content);
                    }
                } else {
                    let mut args = vec!["diff".to_string(), "--unified=3".to_string()];
                    if has_head {
                        args.push("HEAD".to_string());
                    } else {
                        args.push(EMPTY_TREE_HASH.to_string());
                    }
                    if let Some(ref rel) = rel_opt {
                        args.push("--".to_string());
                        args.push(rel.clone());
                    }
                    let refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
                    raw_patch = run_git(&root, &refs).unwrap_or_default();
                    if let Some(ref rel) = rel_opt {
                        if has_head {
                            old_content = read_blob_at_spec(&root, &format!("HEAD:{rel}"));
                        }
                        let abs = root.join(rel.replace('/', std::path::MAIN_SEPARATOR_STR));
                        new_content = read_disk_text(&abs);
                    }
                }
            }
            "unstaged" => {
                old_label = "暂存区".to_string();
                new_label = "工作区".to_string();
                let mut args = vec!["diff".to_string(), "--unified=3".to_string()];
                if let Some(ref rel) = rel_opt {
                    args.push("--".to_string());
                    args.push(rel.clone());
                }
                let refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
                raw_patch = run_git(&root, &refs).unwrap_or_default();
                if let Some(ref rel) = rel_opt {
                    old_content = read_blob_at_spec(&root, &format!(":{rel}"));
                    if old_content.is_empty() && has_head {
                        old_content = read_blob_at_spec(&root, &format!("HEAD:{rel}"));
                    }
                    let abs = root.join(rel.replace('/', std::path::MAIN_SEPARATOR_STR));
                    new_content = read_disk_text(&abs);
                }
            }
            "staged" => {
                old_label = if has_head {
                    "HEAD".to_string()
                } else {
                    "空仓库".to_string()
                };
                new_label = "暂存区".to_string();
                let mut args = vec![
                    "diff".to_string(),
                    "--cached".to_string(),
                    "--unified=3".to_string(),
                ];
                if let Some(ref rel) = rel_opt {
                    args.push("--".to_string());
                    args.push(rel.clone());
                }
                let refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
                raw_patch = run_git(&root, &refs).unwrap_or_default();
                if let Some(ref rel) = rel_opt {
                    if has_head {
                        old_content = read_blob_at_spec(&root, &format!("HEAD:{rel}"));
                    }
                    new_content = read_blob_at_spec(&root, &format!(":{rel}"));
                }
            }
            "commit" => {
                let rev = validate_git_rev(base_rev.as_deref().unwrap_or("HEAD"))?;
                old_label = format!("{rev}~1");
                new_label = rev.clone();
                let mut args = vec![
                    "show".to_string(),
                    "--format=medium".to_string(),
                    "--unified=3".to_string(),
                    rev.clone(),
                ];
                if let Some(ref rel) = rel_opt {
                    args.push("--".to_string());
                    args.push(rel.clone());
                }
                let refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
                raw_patch = run_git(&root, &refs)?;
                if let Some(ref rel) = rel_opt {
                    old_content = read_blob_at_spec(&root, &format!("{rev}~1:{rel}"));
                    new_content = read_blob_at_spec(&root, &format!("{rev}:{rel}"));
                }
            }
            "range" => {
                let base = validate_git_rev(
                    base_rev
                        .as_deref()
                        .ok_or_else(|| "跨版本 Diff 需要指定基准版本 base_rev".to_string())?,
                )?;
                let target_trimmed = target_rev.as_deref().unwrap_or("").trim();
                let vs_workdir =
                    target_trimmed.is_empty() || target_trimmed.eq_ignore_ascii_case("WORKDIR");
                if vs_workdir {
                    old_label = base.clone();
                    new_label = "工作区".to_string();
                    let mut args = vec![
                        "diff".to_string(),
                        "--unified=3".to_string(),
                        base.clone(),
                    ];
                    if let Some(ref rel) = rel_opt {
                        args.push("--".to_string());
                        args.push(rel.clone());
                    }
                    let refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
                    raw_patch = run_git(&root, &refs)?;
                    if let Some(ref rel) = rel_opt {
                        old_content = read_blob_at_spec(&root, &format!("{base}:{rel}"));
                        let abs = root.join(rel.replace('/', std::path::MAIN_SEPARATOR_STR));
                        new_content = read_disk_text(&abs);
                    }
                } else {
                    let target = validate_git_rev(target_trimmed)?;
                    old_label = base.clone();
                    new_label = target.clone();
                    let range_spec = format!("{base}..{target}");
                    let mut args = vec![
                        "diff".to_string(),
                        "--unified=3".to_string(),
                        range_spec,
                    ];
                    if let Some(ref rel) = rel_opt {
                        args.push("--".to_string());
                        args.push(rel.clone());
                    }
                    let refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
                    raw_patch = run_git(&root, &refs)?;
                    if let Some(ref rel) = rel_opt {
                        old_content = read_blob_at_spec(&root, &format!("{base}:{rel}"));
                        new_content = read_blob_at_spec(&root, &format!("{target}:{rel}"));
                    }
                }
            }
            other => {
                return Err(format!("不支持的 Diff 模式: {other}"));
            }
        }

        if sanitize {
            if let Some(ref rel) = rel_opt {
                if crate::tools::is_excluded_from_git_ai(rel) {
                    raw_patch.clear();
                    old_content.clear();
                    new_content.clear();
                }
            }
        }

        let mut files = parse_diff_file_stats(&raw_patch);
        if sanitize {
            files.retain(|f| !crate::tools::is_excluded_from_git_ai(&f.path));
        }
        let total_additions: usize = files.iter().map(|f| f.additions).sum();
        let total_deletions: usize = files.iter().map(|f| f.deletions).sum();

        let filtered = if sanitize {
            crate::tools::filter_safe_git_patch(&raw_patch, usize::MAX)
        } else {
            raw_patch.trim().to_string()
        };

        let (unified_patch, truncated) = if filtered.chars().count() > limit {
            let prefix: String = filtered.chars().take(limit).collect();
            (format!("{prefix}\n... (diff 已截断)"), true)
        } else {
            (filtered, false)
        };

        Ok(GitDiffPayload {
            repo_root,
            old_label,
            new_label,
            unified_patch,
            old_content,
            new_content,
            files,
            total_additions,
            total_deletions,
            truncated,
        })
    }
}

#[tauri::command]
pub fn git_file_at_rev(dir: String, rev: String, file_path: String) -> Result<String, String> {
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = (dir, rev, file_path);
        return Err("移动端不支持本地 Git 命令".to_string());
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let root = get_repo_root(&dir)?;
        let safe_rev = validate_git_rev(&rev)?;
        let rel = resolve_repo_rel_path(&root, &file_path)?;
        let spec = format!("{safe_rev}:{rel}");
        let bytes = run_git_raw(&root, &["show", &spec])?;
        if bytes.len() > MAX_CONTENT_BYTES {
            return Err("该历史版本文件超过 2 MB，暂不支持直接预览".to_string());
        }
        if bytes.contains(&0) {
            return Err("该历史版本为二进制文件，暂不支持文本预览".to_string());
        }
        Ok(String::from_utf8_lossy(&bytes).into_owned())
    }
}

#[tauri::command]
pub fn git_file_blame(
    dir: String,
    file_path: String,
    max_lines: Option<usize>,
) -> Result<Vec<GitBlameLine>, String> {
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = (dir, file_path, max_lines);
        return Err("移动端不支持本地 Git 命令".to_string());
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let root = get_repo_root(&dir)?;
        let rel = resolve_repo_rel_path(&root, &file_path)?;
        let limit = max_lines.unwrap_or(1500).clamp(1, 3000);
        let range = format!("1,{limit}");
        let raw = run_git(
            &root,
            &["blame", "--line-porcelain", "-L", &range, "--", &rel],
        )?;
        Ok(parse_blame_porcelain(&raw))
    }
}

#[tauri::command]
pub fn git_stage_file(dir: String, file_path: String) -> Result<(), String> {
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = (dir, file_path);
        return Err("移动端不支持本地 Git 命令".to_string());
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let root = get_repo_root(&dir)?;
        let rel = resolve_repo_rel_path(&root, &file_path)?;
        run_git(&root, &["add", "--", &rel])?;
        Ok(())
    }
}

#[tauri::command]
pub fn git_unstage_file(dir: String, file_path: String) -> Result<(), String> {
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = (dir, file_path);
        return Err("移动端不支持本地 Git 命令".to_string());
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let root = get_repo_root(&dir)?;
        let rel = resolve_repo_rel_path(&root, &file_path)?;
        if has_head_commit(&root) {
            run_git(&root, &["reset", "HEAD", "--", &rel])?;
        } else {
            run_git(&root, &["rm", "--cached", "--", &rel])?;
        }
        Ok(())
    }
}

#[tauri::command]
pub fn git_stage_all(dir: String) -> Result<usize, String> {
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = dir;
        return Err("移动端不支持本地 Git 命令".to_string());
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let root = get_repo_root(&dir)?;
        let raw = run_git(&root, &["status", "--porcelain=v1", "-uall"])?;
        let changes = parse_porcelain_status(&root, &raw);
        let mut count = 0usize;
        for ch in changes {
            if !ch.unstaged {
                continue;
            }
            if crate::tools::is_excluded_from_git_ai(&ch.rel_path) {
                continue;
            }
            if run_git(&root, &["add", "--", &ch.rel_path]).is_ok() {
                count += 1;
            }
        }
        Ok(count)
    }
}

#[tauri::command]
pub fn git_discard_file(dir: String, file_path: String) -> Result<(), String> {
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = (dir, file_path);
        return Err("移动端不支持本地 Git 命令".to_string());
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let root = get_repo_root(&dir)?;
        let rel = resolve_repo_rel_path(&root, &file_path)?;
        let st = run_git(&root, &["status", "--porcelain=v1", "--", &rel]).unwrap_or_default();
        if st.starts_with("?? ") {
            return Err("未跟踪的新文件请直接在文件管理器中确认删除，不支持自动丢弃".to_string());
        }
        run_git(&root, &["checkout", "--", &rel])?;
        Ok(())
    }
}

#[tauri::command]
pub fn git_commit_changes(dir: String, message: String) -> Result<String, String> {
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = (dir, message);
        return Err("移动端不支持本地 Git 命令".to_string());
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let root = get_repo_root(&dir)?;
        let msg = message.trim();
        if msg.is_empty() {
            return Err("提交信息不能为空".to_string());
        }
        let seq = COMMIT_TMP_SEQ.fetch_add(1, Ordering::Relaxed);
        let tmp = std::env::temp_dir().join(format!(
            "vsmreader_commit_msg_{}_{}.txt",
            std::process::id(),
            seq
        ));
        fs::write(&tmp, msg.as_bytes()).map_err(|e| format!("写入临时提交信息失败: {e}"))?;
        let tmp_str = tmp.to_string_lossy().into_owned();
        let commit_res = run_git(&root, &["commit", "-F", &tmp_str]);
        let _ = fs::remove_file(&tmp);
        commit_res?;
        run_git_trimmed(&root, &["log", "-1", "--oneline"])
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validate_git_rev_rejects_flags_and_control_chars() {
        assert!(validate_git_rev("HEAD").is_ok());
        assert!(validate_git_rev("HEAD~3").is_ok());
        assert!(validate_git_rev("v0.3.2").is_ok());
        assert!(validate_git_rev("feature/foo-bar").is_ok());
        assert!(validate_git_rev("").is_err());
        assert!(validate_git_rev("--upload-pack=evil").is_err());
        assert!(validate_git_rev("-p").is_err());
        assert!(validate_git_rev("a..b").is_err());
        assert!(validate_git_rev("HEAD\nfoo").is_err());
        assert!(validate_git_rev("a b").is_err());
    }

    #[test]
    fn resolve_repo_rel_path_normalizes_and_prevents_escape() {
        let root = if cfg!(windows) {
            Path::new(r"D:\repo\proj")
        } else {
            Path::new("/tmp/repo/proj")
        };
        assert_eq!(
            resolve_repo_rel_path(root, "src\\main.rs").unwrap(),
            "src/main.rs"
        );
        assert!(resolve_repo_rel_path(root, "../secret").is_err());
        assert!(resolve_repo_rel_path(root, "-rf").is_err());
        assert!(resolve_repo_rel_path(root, "").is_err());
    }

    #[test]
    fn unix_days_to_ymd_matches_known_dates() {
        assert_eq!(unix_days_to_ymd(0), (1970, 1, 1));
        assert_eq!(unix_days_to_ymd(10_957), (2000, 1, 1));
        assert_eq!(unix_days_to_ymd(19_723), (2024, 1, 1));
        assert_eq!(unix_days_to_ymd(20_454), (2026, 1, 1));
    }

    #[test]
    fn parse_porcelain_status_handles_rename_untracked_and_sensitive() {
        let root = Path::new("/repo");
        let raw = " M src/app.ts\nA  README.md\nR  old.rs -> new.rs\n?? .env.local\n";
        let list = parse_porcelain_status(root, raw);
        assert_eq!(list.len(), 4);
        assert_eq!(list[0].rel_path, "src/app.ts");
        assert!(!list[0].staged && list[0].unstaged);
        assert_eq!(list[0].kind, "modified");
        assert_eq!(list[1].rel_path, "README.md");
        assert!(list[1].staged && !list[1].unstaged);
        assert_eq!(list[1].kind, "added");
        assert_eq!(list[2].orig_path.as_deref(), Some("old.rs"));
        assert_eq!(list[2].rel_path, "new.rs");
        assert_eq!(list[2].kind, "renamed");
        assert_eq!(list[3].rel_path, ".env.local");
        assert_eq!(list[3].kind, "untracked");
        assert!(list[3].is_sensitive);
    }

    #[test]
    fn parse_blame_porcelain_uses_commit_cache() {
        let raw = "\
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa 1 1 2
author Alice
author-time 1704067200
summary init commit
\tline one
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa 2 2
\tline two
0000000000000000000000000000000000000000 3 3 1
author Not Committed Yet
author-time 1704153600
summary Version of file
\tline three
";
        let blame = parse_blame_porcelain(raw);
        assert_eq!(blame.len(), 3);
        assert_eq!(blame[0].short_hash, "aaaaaaa");
        assert_eq!(blame[0].author, "Alice");
        assert_eq!(blame[0].date, "2024-01-01");
        assert_eq!(blame[1].author, "Alice");
        assert_eq!(blame[1].summary, "init commit");
        assert!(blame[2].is_uncommitted);
        assert_eq!(blame[2].short_hash, "未提交");
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    #[test]
    fn git_lifecycle_on_temp_repo_works_end_to_end() {
        let temp_dir = std::env::temp_dir().join(format!(
            "vsmreader_git_test_{}_{}",
            std::process::id(),
            COMMIT_TMP_SEQ.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = fs::remove_dir_all(&temp_dir);
        fs::create_dir_all(&temp_dir).unwrap();
        let dir_str = temp_dir.to_string_lossy().into_owned();

        let init_ok = run_git(&temp_dir, &["init"]).is_ok();
        assert!(init_ok);
        let _ = run_git(&temp_dir, &["config", "user.name", "Test User"]);
        let _ = run_git(&temp_dir, &["config", "user.email", "test@example.com"]);

        fs::write(temp_dir.join("hello.md"), "# Title\nline 1\n").unwrap();
        fs::write(temp_dir.join(".env"), "SECRET=abc\n").unwrap();

        let staged_count = git_stage_all(dir_str.clone()).unwrap();
        assert_eq!(staged_count, 1, "git_stage_all 必须跳过 .env 等敏感文件");

        let commit_line = git_commit_changes(dir_str.clone(), "feat: initial doc".to_string()).unwrap();
        assert!(commit_line.contains("initial doc"));

        let info = git_repo_info(dir_str.clone()).unwrap();
        assert!(info.is_repo);
        assert_eq!(info.untracked_count, 1);
        assert_eq!(info.staged_count, 0);

        fs::write(temp_dir.join("hello.md"), "# Title\nline 1 updated\nline 2\n").unwrap();
        let diff = git_get_diff(
            dir_str.clone(),
            "working".to_string(),
            None,
            None,
            Some("hello.md".to_string()),
            Some(20_000),
            Some(true),
        )
        .unwrap();
        assert!(diff.unified_patch.contains("line 1 updated"));
        assert!(diff.old_content.contains("line 1"));
        assert!(diff.new_content.contains("line 2"));
        assert_eq!(diff.total_additions, 2);

        let commits = git_list_commits(
            dir_str.clone(),
            Some("hello.md".to_string()),
            Some(10),
            None,
        )
        .unwrap();
        assert_eq!(commits.len(), 1);
        let old_doc = git_file_at_rev(
            dir_str.clone(),
            commits[0].hash.clone(),
            "hello.md".to_string(),
        )
        .unwrap();
        assert_eq!(old_doc, "# Title\nline 1\n");

        let blame = git_file_blame(dir_str.clone(), "hello.md".to_string(), Some(50)).unwrap();
        assert!(blame.len() >= 2);
        assert!(blame.iter().any(|b| b.is_uncommitted));

        let _ = fs::remove_dir_all(&temp_dir);
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    #[test]
    fn git_list_refs_includes_remote_and_skips_head_and_range_vs_workdir_works() {
        let temp_dir = std::env::temp_dir().join(format!(
            "vsmreader_git_refs_test_{}_{}",
            std::process::id(),
            COMMIT_TMP_SEQ.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = fs::remove_dir_all(&temp_dir);
        fs::create_dir_all(&temp_dir).unwrap();
        let dir_str = temp_dir.to_string_lossy().into_owned();

        run_git(&temp_dir, &["init"]).unwrap();
        let _ = run_git(&temp_dir, &["config", "user.name", "Test User"]);
        let _ = run_git(&temp_dir, &["config", "user.email", "test@example.com"]);

        fs::write(temp_dir.join("app.py"), "x = 1\n").unwrap();
        git_stage_all(dir_str.clone()).unwrap();
        git_commit_changes(dir_str.clone(), "feat: v1".to_string()).unwrap();
        let c1 = git_list_commits(dir_str.clone(), Some("app.py".to_string()), Some(5), None).unwrap()[0].hash.clone();

        run_git(&temp_dir, &["tag", "v1.0"]).unwrap();
        run_git(&temp_dir, &["update-ref", "refs/remotes/origin/main", &c1]).unwrap();
        run_git(&temp_dir, &["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main"]).unwrap();

        fs::write(temp_dir.join("app.py"), "x = 2\ny = 3\n").unwrap();
        git_stage_all(dir_str.clone()).unwrap();
        git_commit_changes(dir_str.clone(), "feat: v2".to_string()).unwrap();

        let refs = git_list_refs(dir_str.clone()).unwrap();
        assert!(refs.iter().any(|r| r.kind == "branch"));
        assert!(refs.iter().any(|r| r.kind == "tag" && r.name == "v1.0"));
        assert!(refs.iter().any(|r| r.kind == "remote" && r.name == "origin/main"));
        assert!(!refs.iter().any(|r| r.name == "origin/HEAD"));

        // Working tree is clean against HEAD, yet range c1 -> WORKDIR must show the diff
        let working = git_get_diff(
            dir_str.clone(),
            "working".to_string(),
            None,
            None,
            Some("app.py".to_string()),
            Some(20_000),
            Some(false),
        )
        .unwrap();
        assert!(working.unified_patch.trim().is_empty());

        let vs_local = git_get_diff(
            dir_str.clone(),
            "range".to_string(),
            Some(c1),
            Some("WORKDIR".to_string()),
            Some("app.py".to_string()),
            Some(20_000),
            Some(false),
        )
        .unwrap();
        assert!(vs_local.unified_patch.contains("-x = 1"));
        assert!(vs_local.unified_patch.contains("+x = 2"));
        assert_eq!(vs_local.old_content, "x = 1\n");
        assert_eq!(vs_local.new_content, "x = 2\ny = 3\n");

        let _ = fs::remove_dir_all(&temp_dir);
    }
}
