use serde::Serialize;
use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

#[derive(Serialize, Debug, Clone)]
pub struct ExternalToolInfo {
    pub id: String,
    pub name: String,
    pub kind: String, // "cli" | "ide" | "terminal"
    pub available: bool,
    pub resolved_path: String,
}

struct ToolSpec {
    id: &'static str,
    name: &'static str,
    kind: &'static str,
    bin: &'static str,
}

const TOOL_SPECS: &[ToolSpec] = &[
    ToolSpec { id: "claude", name: "Claude Code", kind: "cli", bin: "claude" },
    ToolSpec { id: "codex", name: "Codex CLI", kind: "cli", bin: "codex" },
    ToolSpec { id: "gemini", name: "Gemini CLI", kind: "cli", bin: "gemini" },
    ToolSpec { id: "opencode", name: "OpenCode", kind: "cli", bin: "opencode" },
    ToolSpec { id: "cursor", name: "Cursor", kind: "ide", bin: "cursor" },
    ToolSpec { id: "vscode", name: "VS Code", kind: "ide", bin: "code" },
    ToolSpec { id: "terminal", name: "系统终端", kind: "terminal", bin: "wt" },
];

fn find_in_path(names: &[&str]) -> Option<PathBuf> {
    let path_var = env::var_os("PATH")?;
    for dir in env::split_paths(&path_var) {
        for name in names {
            let cand = dir.join(name);
            if cand.is_file() {
                return Some(cand);
            }
        }
    }
    None
}

#[cfg(target_os = "windows")]
fn find_executable_for_spec(spec: &ToolSpec) -> Option<PathBuf> {
    if spec.id == "terminal" {
        if let Some(p) = find_in_path(&["wt.exe", "pwsh.exe", "powershell.exe"]) {
            return Some(p);
        }
        if let Some(local) = env::var_os("LOCALAPPDATA") {
            let wt = PathBuf::from(local).join("Microsoft").join("WindowsApps").join("wt.exe");
            if wt.is_file() {
                return Some(wt);
            }
        }
        let sys_ps = PathBuf::from(r"C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe");
        if sys_ps.is_file() {
            return Some(sys_ps);
        }
        return None;
    }

    let bin = spec.bin;
    let exe_name = format!("{bin}.exe");
    let cmd_name = format!("{bin}.cmd");
    let bat_name = format!("{bin}.bat");
    if let Some(p) = find_in_path(&[&exe_name, &cmd_name, &bat_name, bin]) {
        return Some(p);
    }

    if let Some(appdata) = env::var_os("APPDATA") {
        let npm_cmd = PathBuf::from(appdata).join("npm").join(&cmd_name);
        if npm_cmd.is_file() {
            return Some(npm_cmd);
        }
    }
    if let Some(profile) = env::var_os("USERPROFILE") {
        let local_bin = PathBuf::from(profile).join(".local").join("bin").join(&exe_name);
        if local_bin.is_file() {
            return Some(local_bin);
        }
    }
    if let Some(local) = env::var_os("LOCALAPPDATA") {
        let local_path = PathBuf::from(local);
        if spec.id == "vscode" {
            for rel in [
                "Programs\\Microsoft VS Code\\bin\\code.cmd",
                "Programs\\Microsoft VS Code\\Code.exe",
            ] {
                let p = local_path.join(rel);
                if p.is_file() {
                    return Some(p);
                }
            }
        } else if spec.id == "cursor" {
            for rel in [
                "Programs\\cursor\\resources\\app\\bin\\cursor.cmd",
                "Programs\\cursor\\Cursor.exe",
            ] {
                let p = local_path.join(rel);
                if p.is_file() {
                    return Some(p);
                }
            }
        }
    }
    None
}

#[cfg(all(unix, not(any(target_os = "android", target_os = "ios"))))]
fn find_executable_for_spec(spec: &ToolSpec) -> Option<PathBuf> {
    if spec.id == "terminal" {
        if cfg!(target_os = "macos") {
            let app = PathBuf::from("/System/Applications/Utilities/Terminal.app");
            if app.exists() {
                return Some(app);
            }
        }
        return find_in_path(&["x-terminal-emulator", "gnome-terminal", "konsole", "xfce4-terminal", "kitty", "alacritty"]);
    }
    if let Some(p) = find_in_path(&[spec.bin]) {
        return Some(p);
    }
    if let Some(home) = env::var_os("HOME") {
        let home_dir = PathBuf::from(home);
        for candidate in [
            home_dir.join(".local/bin").join(spec.bin),
            home_dir.join(".npm-global/bin").join(spec.bin),
            PathBuf::from("/opt/homebrew/bin").join(spec.bin),
            PathBuf::from("/usr/local/bin").join(spec.bin),
        ] {
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    if cfg!(target_os = "macos") {
        if spec.id == "vscode" {
            let p = PathBuf::from("/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code");
            if p.is_file() {
                return Some(p);
            }
        } else if spec.id == "cursor" {
            let p = PathBuf::from("/Applications/Cursor.app/Contents/Resources/app/bin/cursor");
            if p.is_file() {
                return Some(p);
            }
        }
    }
    None
}

#[cfg(any(target_os = "android", target_os = "ios"))]
fn find_executable_for_spec(_spec: &ToolSpec) -> Option<PathBuf> {
    None
}

#[cfg(target_os = "windows")]
fn find_windows_terminal() -> Option<PathBuf> {
    if let Some(p) = find_in_path(&["wt.exe"]) {
        return Some(p);
    }
    if let Some(local) = env::var_os("LOCALAPPDATA") {
        let wt = PathBuf::from(local).join("Microsoft").join("WindowsApps").join("wt.exe");
        if wt.is_file() {
            return Some(wt);
        }
    }
    None
}

pub(crate) fn ps_single_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', "''"))
}

pub(crate) fn build_windows_ps1_script(
    tool_id: &str,
    exe_path: &str,
    work_dir: &str,
    extra_dirs: &[String],
    prompt_file: Option<&str>,
    read_only: bool,
) -> String {
    let title = if read_only {
        format!("VsMReader [READ-ONLY] - {tool_id}")
    } else {
        format!("VsMReader - {tool_id}")
    };
    let banner = if extra_dirs.is_empty() {
        format!("VsMReader -> {tool_id} ({work_dir})")
    } else {
        format!("VsMReader -> {tool_id} ({work_dir} +{} 关联目录)", extra_dirs.len())
    };
    let mut lines = vec![
        "[Console]::InputEncoding = [System.Text.Encoding]::UTF8".to_string(),
        "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8".to_string(),
        format!("$Host.UI.RawUI.WindowTitle = {}", ps_single_quote(&title)),
        format!("Set-Location -LiteralPath {}", ps_single_quote(work_dir)),
        format!("Write-Host {} -ForegroundColor Cyan", ps_single_quote(&banner)),
    ];
    if read_only {
        lines.push(
            "Write-Host '[READ-ONLY 只读分析模式] 禁止修改或删除源码文件' -ForegroundColor Yellow"
                .to_string(),
        );
    }

    let exe_q = ps_single_quote(exe_path);
    let has_prompt = prompt_file.is_some();
    if let Some(pf) = prompt_file {
        lines.push(format!(
            "$prompt = Get-Content -Raw -Encoding UTF8 -LiteralPath {}",
            ps_single_quote(pf)
        ));
    }

    match tool_id {
        "claude" => {
            let mut flags = Vec::new();
            if read_only {
                flags.push("--permission-mode plan".to_string());
            }
            for d in extra_dirs {
                flags.push(format!("--add-dir {}", ps_single_quote(d)));
            }
            let flag_str = if flags.is_empty() {
                String::new()
            } else {
                format!(" {}", flags.join(" "))
            };
            if has_prompt {
                lines.push(format!(
                    "if ($prompt -and $prompt.Trim()) {{ & {exe_q}{flag_str} $prompt }} else {{ & {exe_q}{flag_str} }}"
                ));
            } else {
                lines.push(format!("& {exe_q}{flag_str}"));
            }
        }
        "codex" => {
            let ro_flag = if read_only { " --sandbox read-only" } else { "" };
            if has_prompt {
                lines.push(format!(
                    "if ($prompt -and $prompt.Trim()) {{ & {exe_q}{ro_flag} $prompt }} else {{ & {exe_q}{ro_flag} }}"
                ));
            } else {
                lines.push(format!("& {exe_q}{ro_flag}"));
            }
        }
        "gemini" => {
            if has_prompt {
                lines.push(format!("if ($prompt -and $prompt.Trim()) {{ & {exe_q} -i $prompt }} else {{ & {exe_q} }}"));
            } else {
                lines.push(format!("& {exe_q}"));
            }
        }
        "opencode" => {
            if has_prompt {
                lines.push(format!("if ($prompt -and $prompt.Trim()) {{ & {exe_q} --prompt $prompt }} else {{ & {exe_q} }}"));
            } else {
                lines.push(format!("& {exe_q}"));
            }
        }
        _ => {
            lines.push(format!("& {exe_q}"));
        }
    }

    lines.join("\r\n")
}

#[tauri::command]
pub fn detect_coding_tools() -> Vec<ExternalToolInfo> {
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        return Vec::new();
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        TOOL_SPECS
            .iter()
            .map(|spec| {
                let resolved = find_executable_for_spec(spec);
                ExternalToolInfo {
                    id: spec.id.to_string(),
                    name: spec.name.to_string(),
                    kind: spec.kind.to_string(),
                    available: resolved.is_some(),
                    resolved_path: resolved
                        .map(|p| p.to_string_lossy().into_owned())
                        .unwrap_or_default(),
                }
            })
            .collect()
    }
}

#[tauri::command]
pub fn launch_coding_tool(
    tool_id: String,
    work_dir: String,
    prompt: String,
    doc_path: Option<String>,
    read_only: Option<bool>,
    extra_dirs: Option<Vec<String>>,
) -> Result<String, String> {
    let ro = read_only.unwrap_or(true);
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = (tool_id, work_dir, prompt, doc_path, ro, extra_dirs);
        return Err("移动端不支持拉起本地编程工具".to_string());
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let spec = TOOL_SPECS
            .iter()
            .find(|s| s.id == tool_id)
            .ok_or_else(|| format!("不支持的编程工具: {tool_id}"))?;

        let dir_path = Path::new(&work_dir);
        if !dir_path.is_dir() {
            return Err(format!("工作目录不存在: {work_dir}"));
        }

        let norm_key = |p: &str| p.trim().replace('\\', "/").trim_end_matches('/').to_ascii_lowercase();
        let primary_key = norm_key(&work_dir);
        let mut seen_keys = std::collections::HashSet::new();
        seen_keys.insert(primary_key);
        let mut valid_extras: Vec<String> = Vec::new();
        for d in extra_dirs.unwrap_or_default() {
            let trimmed = d.trim();
            if trimmed.is_empty() || !Path::new(trimmed).is_dir() {
                continue;
            }
            let k = norm_key(trimmed);
            if seen_keys.insert(k) {
                valid_extras.push(trimmed.to_string());
            }
        }

        let exe_path = find_executable_for_spec(spec)
            .ok_or_else(|| format!("未检测到 {}，请先安装并确认已加入 PATH", spec.name))?;
        let exe_str = exe_path.to_string_lossy().into_owned();

        let prompt_file_str = if !prompt.trim().is_empty() {
            let pf = env::temp_dir().join("vsmreader_handoff_prompt.txt");
            fs::write(&pf, prompt.as_bytes()).map_err(|e| format!("写入上下文提示词失败: {e}"))?;
            Some(pf.to_string_lossy().into_owned())
        } else {
            None
        };

        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x08000000;

            match spec.kind {
                "cli" => {
                    let script = build_windows_ps1_script(
                        spec.id,
                        &exe_str,
                        &work_dir,
                        &valid_extras,
                        prompt_file_str.as_deref(),
                        ro,
                    );
                    let script_path = env::temp_dir().join("vsmreader_launch.ps1");
                    let mut bytes = Vec::with_capacity(script.len() + 3);
                    bytes.extend_from_slice(&[0xEF, 0xBB, 0xBF]);
                    bytes.extend_from_slice(script.as_bytes());
                    fs::write(&script_path, &bytes)
                        .map_err(|e| format!("写入启动脚本失败: {e}"))?;
                    let script_str = script_path.to_string_lossy().into_owned();

                    if let Some(wt_exe) = find_windows_terminal() {
                        Command::new(&wt_exe)
                            .args([
                                "-d",
                                &work_dir,
                                "powershell.exe",
                                "-NoExit",
                                "-ExecutionPolicy",
                                "Bypass",
                                "-File",
                                &script_str,
                            ])
                            .spawn()
                            .map_err(|e| format!("启动 {} 失败: {e}", spec.name))?;
                    } else {
                        let win_title = if ro {
                            format!("VsMReader [READ-ONLY] - {}", spec.name)
                        } else {
                            format!("VsMReader - {}", spec.name)
                        };
                        Command::new("cmd")
                            .args([
                                "/C",
                                "start",
                                &win_title,
                                "/D",
                                &work_dir,
                                "powershell.exe",
                                "-NoExit",
                                "-ExecutionPolicy",
                                "Bypass",
                                "-File",
                                &script_str,
                            ])
                            .creation_flags(CREATE_NO_WINDOW)
                            .spawn()
                            .map_err(|e| format!("启动 {} 失败: {e}", spec.name))?;
                    }
                }
                "ide" => {
                    let mut ide_args = vec![work_dir.clone()];
                    ide_args.extend(valid_extras.iter().cloned());
                    if let Some(dp) = doc_path.as_ref().filter(|p| Path::new(p).is_file()) {
                        ide_args.push(dp.clone());
                    }
                    let lower = exe_str.to_ascii_lowercase();
                    if lower.ends_with(".cmd") || lower.ends_with(".bat") {
                        let mut cmd_args = vec!["/C".to_string(), exe_str.clone()];
                        cmd_args.extend(ide_args);
                        Command::new("cmd")
                            .args(&cmd_args)
                            .creation_flags(CREATE_NO_WINDOW)
                            .spawn()
                            .map_err(|e| format!("启动 {} 失败: {e}", spec.name))?;
                    } else {
                        Command::new(&exe_path)
                            .args(&ide_args)
                            .spawn()
                            .map_err(|e| format!("启动 {} 失败: {e}", spec.name))?;
                    }
                }
                _ => {
                    if let Some(wt_exe) = find_windows_terminal() {
                        Command::new(&wt_exe)
                            .args(["-d", &work_dir])
                            .spawn()
                            .map_err(|e| format!("启动终端失败: {e}"))?;
                    } else {
                        Command::new("cmd")
                            .args([
                                "/C",
                                "start",
                                "VsMReader Terminal",
                                "/D",
                                &work_dir,
                                "powershell.exe",
                                "-NoExit",
                            ])
                            .creation_flags(CREATE_NO_WINDOW)
                            .spawn()
                            .map_err(|e| format!("启动终端失败: {e}"))?;
                    }
                }
            }
        }

        #[cfg(all(unix, not(any(target_os = "android", target_os = "ios"))))]
        {
            match spec.kind {
                "ide" => {
                    let mut ide_args = vec![work_dir.clone()];
                    ide_args.extend(valid_extras.iter().cloned());
                    if let Some(dp) = doc_path.as_ref().filter(|p| Path::new(p).is_file()) {
                        ide_args.push(dp.clone());
                    }
                    Command::new(&exe_path)
                        .args(&ide_args)
                        .spawn()
                        .map_err(|e| format!("启动 {} 失败: {e}", spec.name))?;
                }
                "terminal" => {
                    if cfg!(target_os = "macos") {
                        Command::new("open")
                            .args(["-a", "Terminal", &work_dir])
                            .spawn()
                            .map_err(|e| format!("启动终端失败: {e}"))?;
                    } else {
                        Command::new(&exe_path)
                            .current_dir(&work_dir)
                            .spawn()
                            .map_err(|e| format!("启动终端失败: {e}"))?;
                    }
                }
                _ => {
                    let pf_arg = prompt_file_str.as_deref().unwrap_or("");
                    let mut claude_flags = Vec::new();
                    if ro {
                        claude_flags.push("--permission-mode plan".to_string());
                    }
                    for d in &valid_extras {
                        claude_flags.push(format!("--add-dir {}", ps_single_quote(d)));
                    }
                    let ro_claude = if claude_flags.is_empty() {
                        String::new()
                    } else {
                        format!(" {}", claude_flags.join(" "))
                    };
                    let ro_codex = if ro { " --sandbox read-only" } else { "" };
                    let prompt_cmd = match spec.id {
                        "claude" => format!("{exe_str}{ro_claude} \"$(cat {pf_arg})\""),
                        "codex" => format!("{exe_str}{ro_codex} \"$(cat {pf_arg})\""),
                        "gemini" => format!("{exe_str} -i \"$(cat {pf_arg})\""),
                        "opencode" => format!("{exe_str} --prompt \"$(cat {pf_arg})\""),
                        _ => exe_str.clone(),
                    };
                    let no_prompt_cmd = match spec.id {
                        "claude" => format!("{exe_str}{ro_claude}"),
                        "codex" => format!("{exe_str}{ro_codex}"),
                        _ => exe_str.clone(),
                    };
                    let shell_cmd = if prompt_file_str.is_some() {
                        format!("cd {} && {prompt_cmd}", ps_single_quote(&work_dir))
                    } else {
                        format!("cd {} && {no_prompt_cmd}", ps_single_quote(&work_dir))
                    };
                    if cfg!(target_os = "macos") {
                        let escaped = shell_cmd.replace('\\', "\\\\").replace('"', "\\\"");
                        Command::new("osascript")
                            .args(["-e", &format!("tell application \"Terminal\" to do script \"{escaped}\"")])
                            .spawn()
                            .map_err(|e| format!("启动 {} 失败: {e}", spec.name))?;
                    } else if let Some(term) = find_in_path(&["x-terminal-emulator", "gnome-terminal", "konsole", "xfce4-terminal"]) {
                        Command::new(term)
                            .args(["-e", "sh", "-lc", &format!("{shell_cmd}; exec bash")])
                            .spawn()
                            .map_err(|e| format!("启动 {} 失败: {e}", spec.name))?;
                    } else {
                        return Err(format!("未找到可用的系统终端，请在 {} 中手动运行 {}", work_dir, spec.bin));
                    }
                }
            }
        }

        Ok(format!(
            "已启动 {}{}",
            spec.name,
            if ro && spec.kind == "cli" { "（只读分析模式）" } else { "" }
        ))
    }
}

/// 在 Cursor / VS Code 中直接打开指定源码文件并跳转到对应行号（--goto file:line:1）。
#[tauri::command]
pub fn open_file_in_ide(
    file_path: String,
    line: Option<usize>,
    ide_id: Option<String>,
    work_dir: Option<String>,
) -> Result<String, String> {
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = (file_path, line, ide_id, work_dir);
        return Err("移动端不支持拉起本地 IDE".to_string());
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let target_path = Path::new(&file_path);
        if !target_path.is_file() {
            return Err(format!("文件不存在: {file_path}"));
        }

        let spec = if let Some(ref req) = ide_id {
            let trimmed = req.trim();
            if !trimmed.is_empty() {
                let s = TOOL_SPECS
                    .iter()
                    .find(|s| s.id == trimmed && s.kind == "ide")
                    .ok_or_else(|| format!("不支持的 IDE: {trimmed}"))?;
                let exe = find_executable_for_spec(s)
                    .ok_or_else(|| format!("未检测到 {}，请先安装并确认已加入 PATH", s.name))?;
                (s, exe)
            } else {
                ["cursor", "vscode"]
                    .iter()
                    .find_map(|id| {
                        let s = TOOL_SPECS.iter().find(|spec| spec.id == *id)?;
                        let exe = find_executable_for_spec(s)?;
                        Some((s, exe))
                    })
                    .ok_or_else(|| "未检测到 Cursor 或 VS Code，请先安装并加入 PATH".to_string())?
            }
        } else {
            ["cursor", "vscode"]
                .iter()
                .find_map(|id| {
                    let s = TOOL_SPECS.iter().find(|spec| spec.id == *id)?;
                    let exe = find_executable_for_spec(s)?;
                    Some((s, exe))
                })
                .ok_or_else(|| "未检测到 Cursor 或 VS Code，请先安装并确认已加入 PATH".to_string())?
        };

        let (tool_spec, exe_path) = spec;
        let line_no = line.unwrap_or(1).max(1);
        let goto_arg = format!("{file_path}:{line_no}:1");

        let mut ide_args: Vec<String> = Vec::new();
        if let Some(dir) = work_dir.as_ref().map(|s| s.trim()).filter(|s| !s.is_empty()) {
            if Path::new(dir).is_dir() {
                ide_args.push(dir.to_string());
            }
        }
        ide_args.push("--goto".to_string());
        ide_args.push(goto_arg);

        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x08000000;
            let exe_str = exe_path.to_string_lossy().into_owned();
            let lower = exe_str.to_ascii_lowercase();
            if lower.ends_with(".cmd") || lower.ends_with(".bat") {
                let mut cmd_args = vec!["/C".to_string(), exe_str];
                cmd_args.extend(ide_args);
                Command::new("cmd")
                    .args(&cmd_args)
                    .creation_flags(CREATE_NO_WINDOW)
                    .spawn()
                    .map_err(|e| format!("启动 {} 失败: {e}", tool_spec.name))?;
            } else {
                Command::new(&exe_path)
                    .args(&ide_args)
                    .spawn()
                    .map_err(|e| format!("启动 {} 失败: {e}", tool_spec.name))?;
            }
        }

        #[cfg(all(unix, not(any(target_os = "android", target_os = "ios"))))]
        {
            Command::new(&exe_path)
                .args(&ide_args)
                .spawn()
                .map_err(|e| format!("启动 {} 失败: {e}", tool_spec.name))?;
        }

        let name = target_path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or(file_path.as_str());
        Ok(format!("已在 {} 中打开 {name}:{line_no}", tool_spec.name))
    }
}

#[derive(Serialize, Debug, Clone)]
pub struct GitDiffSummary {
    pub repo_root: String,
    pub branch: String,
    pub working_clean: bool,
    pub status_short: String,
    pub diff_stat: String,
    pub diff_patch: String,
    pub recent_commits: String,
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn run_git_capture(dir: &Path, args: &[&str]) -> Result<String, String> {
    let mut cmd = Command::new("git");
    cmd.arg("-C").arg(dir).args(args);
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
    Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

pub(crate) fn is_excluded_from_git_ai(rel_path: &str) -> bool {
    let cleaned = rel_path.trim().trim_matches('"').replace('\\', "/");
    if cleaned.is_empty() {
        return false;
    }
    let segments: Vec<&str> = cleaned.split('/').filter(|s| !s.is_empty()).collect();
    if segments.iter().any(|s| s.to_ascii_lowercase().starts_with(".env")) {
        return true;
    }
    let file_name = segments.last().copied().unwrap_or(cleaned.as_str());
    if crate::search::is_sensitive_file(file_name) {
        return true;
    }
    let lower = file_name.to_ascii_lowercase();
    matches!(
        lower.as_str(),
        "pnpm-lock.yaml"
            | "package-lock.json"
            | "yarn.lock"
            | "cargo.lock"
            | "poetry.lock"
            | "uv.lock"
    )
}

fn parse_diff_git_paths(header: &str) -> (String, String) {
    let rest = header.trim_start_matches("diff --git ").trim();
    if let Some((a, b)) = rest.split_once(" b/") {
        let path_a = a.trim().trim_matches('"').trim_start_matches("a/").to_string();
        let path_b = b.trim().trim_matches('"').to_string();
        return (path_a, path_b);
    }
    let parts: Vec<&str> = rest.split_whitespace().collect();
    if parts.len() >= 2 {
        let path_a = parts[0].trim_matches('"').trim_start_matches("a/").to_string();
        let path_b = parts[1].trim_matches('"').trim_start_matches("b/").to_string();
        return (path_a, path_b);
    }
    (rest.to_string(), rest.to_string())
}

pub(crate) fn filter_safe_git_patch(raw_patch: &str, max_chars: usize) -> String {
    let mut kept_lines: Vec<&str> = Vec::new();
    let mut skipping_section = false;

    for line in raw_patch.lines() {
        if line.starts_with("diff --git ") {
            let (pa, pb) = parse_diff_git_paths(line);
            skipping_section = is_excluded_from_git_ai(&pa) || is_excluded_from_git_ai(&pb);
            if skipping_section {
                continue;
            }
        } else if skipping_section {
            continue;
        }
        kept_lines.push(line);
    }

    let joined = kept_lines.join("\n").trim().to_string();
    if joined.chars().count() <= max_chars {
        return joined;
    }
    let prefix: String = joined.chars().take(max_chars).collect();
    format!("{prefix}\n... (diff 已截断)")
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn filter_safe_git_status(raw_status: &str) -> String {
    raw_status
        .lines()
        .filter(|line| {
            let trimmed = line.trim_end();
            if trimmed.is_empty() {
                return false;
            }
            let path_part = if trimmed.len() >= 4 {
                trimmed[3..].trim()
            } else {
                trimmed.trim()
            };
            if let Some((old_p, new_p)) = path_part.split_once(" -> ") {
                !is_excluded_from_git_ai(old_p) && !is_excluded_from_git_ai(new_p)
            } else {
                !is_excluded_from_git_ai(path_part)
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}

#[tauri::command]
pub fn get_git_diff_summary(
    dir: String,
    max_chars: Option<usize>,
) -> Result<GitDiffSummary, String> {
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = (dir, max_chars);
        return Err("移动端不支持本地 Git 命令".to_string());
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let dir_path = Path::new(&dir);
        if !dir_path.is_dir() {
            return Err(format!("目录不存在: {dir}"));
        }
        let repo_root = run_git_capture(dir_path, &["rev-parse", "--show-toplevel"])
            .map_err(|_| "当前目录不是 Git 仓库或未安装 git".to_string())?;
        let root_path = Path::new(&repo_root);
        let branch = run_git_capture(root_path, &["rev-parse", "--abbrev-ref", "HEAD"])
            .unwrap_or_else(|_| "HEAD".to_string());
        let raw_status = run_git_capture(root_path, &["status", "--short"]).unwrap_or_default();
        let status_short = filter_safe_git_status(&raw_status);
        let working_clean = status_short.trim().is_empty();

        let (diff_stat, raw_patch) = if !working_clean {
            let stat = run_git_capture(root_path, &["diff", "HEAD", "--stat"])
                .or_else(|_| run_git_capture(root_path, &["diff", "--stat"]))
                .unwrap_or_default();
            let patch = run_git_capture(root_path, &["diff", "HEAD", "--unified=2"])
                .or_else(|_| run_git_capture(root_path, &["diff", "--unified=2"]))
                .unwrap_or_default();
            (stat, patch)
        } else {
            let head_line =
                run_git_capture(root_path, &["show", "--stat", "--oneline", "--no-patch", "HEAD"])
                    .unwrap_or_default();
            let commit_stat = run_git_capture(root_path, &["diff", "HEAD~1..HEAD", "--stat"])
                .or_else(|_| run_git_capture(root_path, &["show", "--stat", "--format=", "HEAD"]))
                .unwrap_or_default();
            let stat = match (head_line.is_empty(), commit_stat.is_empty()) {
                (false, false) => format!("{head_line}\n{commit_stat}"),
                (false, true) => head_line,
                _ => commit_stat,
            };
            let patch =
                run_git_capture(root_path, &["show", "--format=medium", "--unified=2", "HEAD"])
                    .unwrap_or_default();
            (stat, patch)
        };

        let recent_commits =
            run_git_capture(root_path, &["log", "-n", "5", "--oneline"]).unwrap_or_default();
        let limit = max_chars.unwrap_or(16000).clamp(2000, 40000);
        let diff_patch = filter_safe_git_patch(&raw_patch, limit);

        Ok(GitDiffSummary {
            repo_root,
            branch,
            working_clean,
            status_short,
            diff_stat,
            diff_patch,
            recent_commits,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ps_single_quote_escapes_internal_quotes_and_preserves_vars() {
        assert_eq!(ps_single_quote("D:\\a'b\\测试 $env"), "'D:\\a''b\\测试 $env'");
    }

    #[test]
    fn build_windows_ps1_script_handles_cli_variants_read_only_and_multi_dirs() {
        let extra = vec!["D:\\repo\\docs_dir".to_string()];
        let claude_ro = build_windows_ps1_script(
            "claude",
            "C:\\npm\\claude.cmd",
            "D:\\repo\\my_project",
            &extra,
            Some("C:\\temp\\prompt.txt"),
            true,
        );
        assert!(claude_ro.contains("[READ-ONLY]"));
        assert!(claude_ro.contains("+1 关联目录"));
        assert!(claude_ro.contains("Set-Location -LiteralPath 'D:\\repo\\my_project'"));
        assert!(claude_ro.contains("Get-Content -Raw -Encoding UTF8 -LiteralPath 'C:\\temp\\prompt.txt'"));
        assert!(claude_ro.contains("& 'C:\\npm\\claude.cmd' --permission-mode plan --add-dir 'D:\\repo\\docs_dir' $prompt"));

        let claude_rw = build_windows_ps1_script(
            "claude",
            "C:\\npm\\claude.cmd",
            "D:\\repo\\my_project",
            &[],
            Some("C:\\temp\\prompt.txt"),
            false,
        );
        assert!(!claude_rw.contains("[READ-ONLY]"));
        assert!(!claude_rw.contains("--permission-mode plan"));
        assert!(!claude_rw.contains("--add-dir"));
        assert!(claude_rw.contains("& 'C:\\npm\\claude.cmd' $prompt"));

        let codex_ro = build_windows_ps1_script(
            "codex",
            "C:\\bin\\codex.cmd",
            "D:\\repo",
            &extra,
            Some("C:\\temp\\prompt.txt"),
            true,
        );
        assert!(codex_ro.contains("& 'C:\\bin\\codex.cmd' --sandbox read-only $prompt"));
        assert!(!codex_ro.contains("--add-dir"));

        let gemini = build_windows_ps1_script(
            "gemini",
            "C:\\npm\\gemini.cmd",
            "D:\\repo",
            &[],
            Some("C:\\temp\\prompt.txt"),
            true,
        );
        assert!(gemini.contains("& 'C:\\npm\\gemini.cmd' -i $prompt"));

        let opencode = build_windows_ps1_script(
            "opencode",
            "C:\\bin\\opencode.exe",
            "D:\\repo",
            &[],
            Some("C:\\temp\\prompt.txt"),
            true,
        );
        assert!(opencode.contains("& 'C:\\bin\\opencode.exe' --prompt $prompt"));

        let no_prompt_rw = build_windows_ps1_script("codex", "C:\\bin\\codex.cmd", "D:\\repo", &[], None, false);
        assert!(!no_prompt_rw.contains("Get-Content"));
        assert!(!no_prompt_rw.contains("--sandbox read-only"));
        assert!(no_prompt_rw.contains("& 'C:\\bin\\codex.cmd'"));
    }

    #[test]
    fn launch_coding_tool_validates_tool_id_and_work_dir() {
        let err_tool = launch_coding_tool(
            "unknown_tool".to_string(),
            ".".to_string(),
            String::new(),
            None,
            None,
            None,
        )
        .unwrap_err();
        assert!(err_tool.contains("不支持的编程工具"));

        let err_dir = launch_coding_tool(
            "claude".to_string(),
            "Z:\\__nonexistent_vsmreader_dir__".to_string(),
            String::new(),
            None,
            Some(true),
            None,
        )
        .unwrap_err();
        assert!(err_dir.contains("工作目录不存在"));
    }

    #[test]
    fn git_ai_filter_excludes_sensitive_and_lock_files_and_truncates() {
        assert!(is_excluded_from_git_ai(".env"));
        assert!(is_excluded_from_git_ai("config/.env.production"));
        assert!(is_excluded_from_git_ai("secrets.yaml"));
        assert!(is_excluded_from_git_ai("pnpm-lock.yaml"));
        assert!(is_excluded_from_git_ai("src-tauri/Cargo.lock"));
        assert!(!is_excluded_from_git_ai("src/lib/ai/store.ts"));
        assert!(!is_excluded_from_git_ai("src-tauri/src/tools.rs"));

        let raw = "\
commit abc123
Author: dev

diff --git a/src/app.ts b/src/app.ts
index 111..222 100644
--- a/src/app.ts
+++ b/src/app.ts
@@ -1 +1 @@
-old
+new
diff --git a/.env b/.env
--- a/.env
+++ b/.env
+SECRET_KEY=supersecret
diff --git a/config/secrets.yaml b/config/secrets.yaml
--- a/config/secrets.yaml
+++ b/config/secrets.yaml
+token: topsecret
diff --git a/pnpm-lock.yaml b/pnpm-lock.yaml
--- a/pnpm-lock.yaml
+++ b/pnpm-lock.yaml
+huge lockfile change
diff --git a/src-tauri/Cargo.lock b/src-tauri/Cargo.lock
--- a/src-tauri/Cargo.lock
+++ b/src-tauri/Cargo.lock
+version = 2
diff --git a/src-tauri/src/tools.rs b/src-tauri/src/tools.rs
--- a/src-tauri/src/tools.rs
+++ b/src-tauri/src/tools.rs
+pub fn ok() {}
";
        let filtered = filter_safe_git_patch(raw, 4000);
        assert!(filtered.contains("src/app.ts"));
        assert!(filtered.contains("src-tauri/src/tools.rs"));
        assert!(!filtered.contains("supersecret"));
        assert!(!filtered.contains("topsecret"));
        assert!(!filtered.contains("huge lockfile change"));
        assert!(!filtered.contains("Cargo.lock"));

        let truncated = filter_safe_git_patch(&"x".repeat(200), 50);
        assert!(truncated.ends_with("... (diff 已截断)"));
    }
}
