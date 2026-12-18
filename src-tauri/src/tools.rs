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
}
