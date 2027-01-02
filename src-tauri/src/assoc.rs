//! Windows 分级无损文件关联（当前用户级 HKCU\Software\Classes，无需管理员权限）。
//!
//! 设计原则：
//! 1. 默认仍只推荐关联 Markdown（.md/.markdown/.mdx），绝不自动写注册表或强抢 Office/浏览器默认程序。
//! 2. 按场景分 4 组，由用户在「设置」中按需勾选：
//!    - md:             .md / .markdown / .mdx  （ProgID: VsMReader.md，主关联 + 打开方式）
//!    - ebook:          .epub / .mobi / .azw3 / .fb2（ProgID: VsMReader.ebook，主关联 + 打开方式）
//!    - data:           .ipynb / .jsonl / .tsv  （ProgID: VsMReader.data，主关联 + 打开方式）
//!    - common_open_with: .txt / .csv / .pdf / .docx / .html / .htm（ProgID: VsMReader.doc）
//!      默认 **仅加入右键「打开方式」**（OpenWithProgids + OpenWithList + Applications\vsmreader.exe），
//!      不动原系统默认双击；仅当 txt_primary == true 时，才额外将 .txt 设为主关联。
//! 3. 无损卫生：
//!    - 改写 .ext 默认值前，若原值为非空的非 VsMReader ProgID，则备份至 `VsMReaderPrevProgId`。
//!    - 取消关联时 **严禁** 删除整个 `.ext` 注册表键（避免误删系统的 `ShellNew` 或其他软件项），
//!      仅清理 VsMReader.* 自身的值与子键，并无损还原备份的 `VsMReaderPrevProgId`。

use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tauri::AppHandle;

const PROG_MD: &str = "VsMReader.md";
const PROG_EBOOK: &str = "VsMReader.ebook";
const PROG_DATA: &str = "VsMReader.data";
const PROG_DOC: &str = "VsMReader.doc";

const EXTS_MD: &[&str] = &["md", "markdown", "mdx"];
const EXTS_EBOOK: &[&str] = &["epub", "mobi", "azw3", "fb2"];
const EXTS_DATA: &[&str] = &["ipynb", "jsonl", "tsv"];
const EXTS_COMMON: &[&str] = &["txt", "csv", "pdf", "docx", "html", "htm"];

const EXE_NAME: &str = "vsmreader.exe";
#[cfg(any(windows, test))]
const PREV_PROG_ID_VALUE: &str = "VsMReaderPrevProgId";

#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AssocConfig {
    pub md: bool,
    pub ebook: bool,
    pub data: bool,
    pub common_open_with: bool,
    pub txt_primary: bool,
}

fn exe_path() -> Option<PathBuf> {
    std::env::current_exe().ok()
}

fn open_command() -> Option<String> {
    let exe = exe_path()?;
    Some(format!("\"{}\" \"%1\"", exe.to_string_lossy()))
}

#[cfg(any(windows, test))]
#[derive(Debug, Clone, PartialEq, Eq)]
enum DefaultRestoreAction {
    Keep,
    Restore(String),
    Clear,
}

#[cfg(any(windows, test))]
fn plan_default_restore(
    current_default: &str,
    expected_prog: &str,
    prev_backup: Option<&str>,
) -> DefaultRestoreAction {
    if !current_default.trim().eq_ignore_ascii_case(expected_prog.trim()) {
        return DefaultRestoreAction::Keep;
    }
    if let Some(prev) = prev_backup {
        let p = prev.trim();
        if !p.is_empty() && !p.starts_with("VsMReader.") {
            return DefaultRestoreAction::Restore(p.to_string());
        }
    }
    DefaultRestoreAction::Clear
}

#[cfg(windows)]
fn open_classes_write() -> Option<winreg::RegKey> {
    use winreg::enums::*;
    use winreg::RegKey;

    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    match hkcu.open_subkey_with_flags("Software\\Classes", KEY_READ | KEY_WRITE) {
        Ok(k) => Some(k),
        Err(_) => hkcu.create_subkey("Software\\Classes").ok().map(|(k, _)| k),
    }
}

#[cfg(windows)]
fn register_prog_id(
    classes: &winreg::RegKey,
    prog_id: &str,
    friendly_name: &str,
    cmd: &str,
    icon_value: &str,
) -> bool {
    let Ok((prog_key, _)) = classes.create_subkey(prog_id) else {
        return false;
    };
    let _ = prog_key.set_value("", &friendly_name.to_string());
    let _ = prog_key.set_value("FriendlyTypeName", &friendly_name.to_string());
    if let Ok((icon_key, _)) = prog_key.create_subkey("DefaultIcon") {
        let _ = icon_key.set_value("", &icon_value.to_string());
    }
    if let Ok((shell_key, _)) = prog_key.create_subkey("shell") {
        let _ = shell_key.set_value("", &"open".to_string());
        if let Ok((open_key, _)) = shell_key.create_subkey("open") {
            let _ = open_key.set_value("", &"用 VsMReader 打开".to_string());
            if let Ok((cmd_key, _)) = open_key.create_subkey("command") {
                let _ = cmd_key.set_value("", &cmd.to_string());
            }
        }
    }
    true
}

#[cfg(windows)]
fn register_applications_entry(
    classes: &winreg::RegKey,
    cmd: &str,
    icon_value: &str,
    exts: &[&str],
) {
    let app_path = format!("Applications\\{EXE_NAME}");
    if let Ok((app_key, _)) = classes.create_subkey(&app_path) {
        let _ = app_key.set_value("FriendlyAppName", &"VsMReader".to_string());
        if let Ok((icon_key, _)) = app_key.create_subkey("DefaultIcon") {
            let _ = icon_key.set_value("", &icon_value.to_string());
        }
        if let Ok((open_key, _)) = app_key.create_subkey("shell\\open") {
            let _ = open_key.set_value("", &"用 VsMReader 打开".to_string());
            if let Ok((cmd_key, _)) = open_key.create_subkey("command") {
                let _ = cmd_key.set_value("", &cmd.to_string());
            }
        }
        if let Ok((st_key, _)) = app_key.create_subkey("SupportedTypes") {
            for ext in exts {
                let dot = format!(".{ext}");
                let _ = st_key.set_value(&dot, &"".to_string());
            }
        }
    }
}

#[cfg(windows)]
fn register_ext_entry(
    classes: &winreg::RegKey,
    ext: &str,
    prog_id: &str,
    perceived_type: Option<&str>,
    set_primary: bool,
) {
    let dot = format!(".{ext}");
    let Ok((ext_key, _)) = classes.create_subkey(&dot) else {
        return;
    };

    if set_primary {
        let existing: String = ext_key.get_value("").unwrap_or_default();
        if !existing.trim().is_empty() && !existing.trim().starts_with("VsMReader.") {
            let has_backup: bool = ext_key
                .get_value::<String, _>(PREV_PROG_ID_VALUE)
                .map(|s| !s.trim().is_empty())
                .unwrap_or(false);
            if !has_backup {
                let _ = ext_key.set_value(PREV_PROG_ID_VALUE, &existing);
            }
        }
        let _ = ext_key.set_value("", &prog_id.to_string());
    }

    if let Some(pt) = perceived_type {
        let existing_pt: String = ext_key.get_value("PerceivedType").unwrap_or_default();
        if existing_pt.trim().is_empty() {
            let _ = ext_key.set_value("PerceivedType", &pt.to_string());
        }
    }

    if let Ok((owl, _)) = ext_key.create_subkey("OpenWithList") {
        let _ = owl.create_subkey(EXE_NAME);
    }
    if let Ok((owp, _)) = ext_key.create_subkey("OpenWithProgids") {
        set_reg_none_value(&owp, prog_id);
    }
}

#[cfg(windows)]
fn unregister_ext_entry(classes: &winreg::RegKey, ext: &str, prog_id: &str, restore_default_only: bool) {
    use winreg::enums::*;

    let dot = format!(".{ext}");
    let Ok(ext_key) = classes.open_subkey_with_flags(&dot, KEY_READ | KEY_WRITE) else {
        return;
    };

    let current_default: String = ext_key.get_value("").unwrap_or_default();
    let prev_backup: Option<String> = ext_key.get_value(PREV_PROG_ID_VALUE).ok();
    match plan_default_restore(&current_default, prog_id, prev_backup.as_deref()) {
        DefaultRestoreAction::Restore(prev) => {
            let _ = ext_key.set_value("", &prev);
            let _ = ext_key.delete_value(PREV_PROG_ID_VALUE);
        }
        DefaultRestoreAction::Clear => {
            let _ = ext_key.delete_value("");
            let _ = ext_key.delete_value(PREV_PROG_ID_VALUE);
        }
        DefaultRestoreAction::Keep => {
            // 若默认值已非本程序，仍清理残余备份标记
            if current_default.trim().is_empty() && prev_backup.is_some() {
                let _ = ext_key.delete_value(PREV_PROG_ID_VALUE);
            }
        }
    }

    if restore_default_only {
        return;
    }

    if let Ok(owp) = ext_key.open_subkey_with_flags("OpenWithProgids", KEY_READ | KEY_WRITE) {
        let _ = owp.delete_value(prog_id);
    }
    if let Ok(owl) = ext_key.open_subkey_with_flags("OpenWithList", KEY_READ | KEY_WRITE) {
        let _ = delete_subkey_tree(&owl, EXE_NAME);
    }
}

#[cfg(windows)]
fn is_prog_registered(classes: &winreg::RegKey, prog_id: &str, expected_cmd: &str) -> bool {
    let Ok(cmd_key) = classes.open_subkey(format!("{prog_id}\\shell\\open\\command")) else {
        return false;
    };
    let Ok(val): std::io::Result<String> = cmd_key.get_value("") else {
        return false;
    };
    val.trim().eq_ignore_ascii_case(expected_cmd.trim())
}

#[cfg(windows)]
fn is_ext_primary_registered(classes: &winreg::RegKey, ext: &str, prog_id: &str) -> bool {
    let Ok(ext_key) = classes.open_subkey(format!(".{ext}")) else {
        return false;
    };
    let val: String = ext_key.get_value("").unwrap_or_default();
    val.trim().eq_ignore_ascii_case(prog_id)
}

#[cfg(windows)]
fn set_reg_none_value(key: &winreg::RegKey, name: &str) {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;

    const REG_NONE_RAW: u32 = 0;

    let name_w: Vec<u16> = OsStr::new(name)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let hkey = key.raw_handle();
    unsafe {
        extern "system" {
            fn RegSetValueExW(
                hkey: isize,
                lpvaluename: *const u16,
                reserved: u32,
                dwtype: u32,
                lpdata: *const u8,
                cbdata: u32,
            ) -> i32;
        }
        let _ = RegSetValueExW(hkey, name_w.as_ptr(), 0, REG_NONE_RAW, std::ptr::null(), 0);
    }
}

#[cfg(windows)]
fn notify_shell_assoc_changed() {
    const SHCNE_ASSOCCHANGED: u32 = 0x0800_0000;
    const SHCNF_IDLIST: u32 = 0x0000;
    unsafe {
        extern "system" {
            fn SHChangeNotify(
                weventid: u32,
                uflags: u32,
                dwitem1: *const std::ffi::c_void,
                dwitem2: *const std::ffi::c_void,
            );
        }
        SHChangeNotify(
            SHCNE_ASSOCCHANGED,
            SHCNF_IDLIST,
            std::ptr::null(),
            std::ptr::null(),
        );
    }
}

#[cfg(windows)]
fn delete_subkey_tree(parent: &winreg::RegKey, path: &str) -> std::io::Result<()> {
    use winreg::enums::*;
    if let Ok(sub) = parent.open_subkey_with_flags(path, KEY_READ) {
        let names = sub.enum_keys().filter_map(Result::ok).collect::<Vec<_>>();
        for n in names {
            let child_path = format!("{path}\\{n}");
            let _ = delete_subkey_tree(parent, &child_path);
        }
    }
    parent.delete_subkey(path)
}

#[cfg(windows)]
fn sync_supported_types(classes: &winreg::RegKey, config: &AssocConfig, cmd: &str, icon_value: &str) {
    let mut supported: Vec<&str> = Vec::new();
    if config.md {
        supported.extend_from_slice(EXTS_MD);
    }
    if config.ebook {
        supported.extend_from_slice(EXTS_EBOOK);
    }
    if config.data {
        supported.extend_from_slice(EXTS_DATA);
    }
    if config.common_open_with {
        supported.extend_from_slice(EXTS_COMMON);
    } else if config.txt_primary {
        supported.push("txt");
    }

    let app_path = format!("Applications\\{EXE_NAME}");
    if supported.is_empty() {
        let _ = delete_subkey_tree(classes, &app_path);
    } else {
        let _ = delete_subkey_tree(classes, &format!("{app_path}\\SupportedTypes"));
        register_applications_entry(classes, cmd, icon_value, &supported);
    }
}

/// 读取当前 Windows 多格式关联状态
#[tauri::command]
pub fn get_file_associations_status() -> AssocConfig {
    #[cfg(windows)]
    {
        use winreg::enums::*;
        use winreg::RegKey;

        let Some(expected_cmd) = open_command() else {
            return AssocConfig::default();
        };
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let Ok(classes) = hkcu.open_subkey_with_flags("Software\\Classes", KEY_READ) else {
            return AssocConfig::default();
        };

        let md = is_prog_registered(&classes, PROG_MD, &expected_cmd);
        let ebook = is_prog_registered(&classes, PROG_EBOOK, &expected_cmd);
        let data = is_prog_registered(&classes, PROG_DATA, &expected_cmd);
        let doc_prog = is_prog_registered(&classes, PROG_DOC, &expected_cmd);
        let txt_primary = doc_prog && is_ext_primary_registered(&classes, "txt", PROG_DOC);
        let common_open_with = doc_prog
            && classes
                .open_subkey("Applications\\vsmreader.exe\\SupportedTypes")
                .and_then(|k| k.get_value::<String, _>(".pdf"))
                .is_ok();

        AssocConfig {
            md,
            ebook,
            data,
            common_open_with,
            txt_primary,
        }
    }
    #[cfg(not(windows))]
    {
        AssocConfig::default()
    }
}

/// 按分组应用文件关联（无损保留其他软件项与 .txt ShellNew）
#[tauri::command]
pub fn apply_file_associations(config: AssocConfig) -> Result<AssocConfig, String> {
    #[cfg(windows)]
    {
        let Some(cmd) = open_command() else {
            return Err("无法获取当前程序路径".to_string());
        };
        let Some(exe) = exe_path() else {
            return Err("无法获取当前程序路径".to_string());
        };
        let icon_value = format!("{},0", exe.to_string_lossy());
        let Some(classes) = open_classes_write() else {
            return Err("无法打开当前用户注册表 HKCU\\Software\\Classes".to_string());
        };

        // 1. Markdown 分组（主关联 + OpenWith）
        if config.md {
            if !register_prog_id(&classes, PROG_MD, "Markdown 文档", &cmd, &icon_value) {
                return Err("写入 VsMReader.md 失败".to_string());
            }
            for ext in EXTS_MD {
                register_ext_entry(&classes, ext, PROG_MD, Some("text"), true);
            }
        } else {
            for ext in EXTS_MD {
                unregister_ext_entry(&classes, ext, PROG_MD, false);
            }
            let _ = delete_subkey_tree(&classes, PROG_MD);
        }

        // 2. 电子书分组（主关联 + OpenWith）
        if config.ebook {
            if !register_prog_id(&classes, PROG_EBOOK, "VsMReader 电子书", &cmd, &icon_value) {
                return Err("写入 VsMReader.ebook 失败".to_string());
            }
            for ext in EXTS_EBOOK {
                register_ext_entry(&classes, ext, PROG_EBOOK, None, true);
            }
        } else {
            for ext in EXTS_EBOOK {
                unregister_ext_entry(&classes, ext, PROG_EBOOK, false);
            }
            let _ = delete_subkey_tree(&classes, PROG_EBOOK);
        }

        // 3. 数据与笔记分组（主关联 + OpenWith）
        if config.data {
            if !register_prog_id(&classes, PROG_DATA, "VsMReader 数据与笔记", &cmd, &icon_value) {
                return Err("写入 VsMReader.data 失败".to_string());
            }
            for ext in EXTS_DATA {
                register_ext_entry(&classes, ext, PROG_DATA, Some("text"), true);
            }
        } else {
            for ext in EXTS_DATA {
                unregister_ext_entry(&classes, ext, PROG_DATA, false);
            }
            let _ = delete_subkey_tree(&classes, PROG_DATA);
        }

        // 4. 通用文档分组（默认仅右键「打开方式」；txt_primary 开启时才设 .txt 主关联）
        let need_doc_prog = config.common_open_with || config.txt_primary;
        if need_doc_prog {
            if !register_prog_id(&classes, PROG_DOC, "VsMReader 文档", &cmd, &icon_value) {
                return Err("写入 VsMReader.doc 失败".to_string());
            }
            if config.common_open_with {
                for ext in EXTS_COMMON {
                    let pt = if matches!(*ext, "txt" | "csv" | "html" | "htm") {
                        Some("text")
                    } else {
                        None
                    };
                    let set_primary = *ext == "txt" && config.txt_primary;
                    if *ext == "txt" && !config.txt_primary {
                        unregister_ext_entry(&classes, "txt", PROG_DOC, true);
                    }
                    register_ext_entry(&classes, ext, PROG_DOC, pt, set_primary);
                }
            } else {
                for ext in EXTS_COMMON {
                    if *ext == "txt" && config.txt_primary {
                        register_ext_entry(&classes, "txt", PROG_DOC, Some("text"), true);
                    } else {
                        unregister_ext_entry(&classes, ext, PROG_DOC, false);
                    }
                }
            }
        } else {
            for ext in EXTS_COMMON {
                unregister_ext_entry(&classes, ext, PROG_DOC, false);
            }
            let _ = delete_subkey_tree(&classes, PROG_DOC);
        }

        sync_supported_types(&classes, &config, &cmd, &icon_value);
        notify_shell_assoc_changed();
        Ok(get_file_associations_status())
    }
    #[cfg(not(windows))]
    {
        let _ = config;
        Err("仅支持 Windows 桌面端注册文件关联".to_string())
    }
}

/// 清除全部 VsMReader 文件关联（无损还原备份，恢复绿色无痕）
#[tauri::command]
pub fn clear_all_file_associations() -> bool {
    apply_file_associations(AssocConfig::default()).is_ok()
}

/// 打开 Windows「设置 → 应用 → 默认应用」页面
#[tauri::command]
pub fn open_windows_default_apps_settings() -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        std::process::Command::new("cmd")
            .args(["/C", "start", "", "ms-settings:defaultapps"])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .is_ok()
    }
    #[cfg(not(windows))]
    {
        false
    }
}

/// 兼容旧接口：注册 Markdown 关联（保留其它已选分组状态）
#[tauri::command]
pub fn register_md_association(_app: AppHandle) -> bool {
    let mut cfg = get_file_associations_status();
    cfg.md = true;
    apply_file_associations(cfg).is_ok()
}

/// 兼容旧接口：检查当前是否已注册为 .md 的关联程序
#[tauri::command]
pub fn is_md_association_registered() -> bool {
    get_file_associations_status().md
}

/// 兼容旧接口：仅取消 Markdown 关联（保留其它已选分组状态）
#[tauri::command]
pub fn unregister_md_association() -> bool {
    let mut cfg = get_file_associations_status();
    cfg.md = false;
    apply_file_associations(cfg).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn assoc_extension_groups_are_disjoint() {
        let mut seen = HashSet::new();
        for group in [EXTS_MD, EXTS_EBOOK, EXTS_DATA, EXTS_COMMON] {
            for ext in group {
                assert!(
                    seen.insert(*ext),
                    "扩展名 .{ext} 在多个关联分组中重复出现"
                );
            }
        }
        assert!(seen.contains("md"));
        assert!(seen.contains("epub"));
        assert!(seen.contains("mobi"));
        assert!(seen.contains("ipynb"));
        assert!(seen.contains("txt"));
        assert!(seen.contains("pdf"));
    }

    #[test]
    fn plan_default_restore_handles_backup_and_foreign_owners() {
        // 他人程序占有时保持不动
        assert_eq!(
            plan_default_restore("txtfile", PROG_DOC, Some("OtherApp.txt")),
            DefaultRestoreAction::Keep
        );
        // 本程序占有时优先还原备份
        assert_eq!(
            plan_default_restore(PROG_DOC, PROG_DOC, Some("txtfilelegacy")),
            DefaultRestoreAction::Restore("txtfilelegacy".to_string())
        );
        // 无备份或备份指向自身时清空默认值（而非删除整个 .ext 键）
        assert_eq!(
            plan_default_restore(PROG_DOC, PROG_DOC, None),
            DefaultRestoreAction::Clear
        );
        assert_eq!(
            plan_default_restore(PROG_DOC, PROG_DOC, Some(PROG_DOC)),
            DefaultRestoreAction::Clear
        );
        assert_eq!(PREV_PROG_ID_VALUE, "VsMReaderPrevProgId");
    }
}
