mod ai;
mod assoc;
mod commands;
mod git;
mod lan_drop;
mod library;
mod search;
mod tools;
mod webdav;

// Emitter 提供 emit() 方法，桌面（single-instance 回调）与移动端
// （RunEvent::Opened 转发 intent URL）都需要。所有平台统一引入。
use tauri::Emitter;
// Manager trait 提供 manage() / get_webview_window() / state() 等方法，所有平台都需要。
use tauri::Manager;

/// 检测是否为便携模式：exe 同级目录存在 `portable.txt` 时，
/// 将应用数据（最近文件、设置）存放在 exe 所在目录而非 %APPDATA%。
#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn is_portable(app: &tauri::App) -> bool {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            return dir.join("portable.txt").exists();
        }
    }
    let _ = app;
    false
}

/// 移动端没有"便携模式"概念，数据始终存于 App 私有目录。
#[cfg(any(target_os = "android", target_os = "ios"))]
fn is_portable(_app: &tauri::App) -> bool {
    false
}

#[cfg(windows)]
mod win_focus {
    const SW_SHOW: i32 = 5;
    const SW_RESTORE: i32 = 9;

    #[link(name = "user32")]
    extern "system" {
        fn IsIconic(hwnd: isize) -> i32;
        fn IsWindowVisible(hwnd: isize) -> i32;
        fn ShowWindow(hwnd: isize, n_cmd_show: i32) -> i32;
        fn BringWindowToTop(hwnd: isize) -> i32;
        fn SetForegroundWindow(hwnd: isize) -> i32;
        fn GetForegroundWindow() -> isize;
        fn GetWindowThreadProcessId(hwnd: isize, lpdw_process_id: *mut u32) -> u32;
        fn AttachThreadInput(id_attach: u32, id_attach_to: u32, f_attach: i32) -> i32;
        fn SetActiveWindow(hwnd: isize) -> isize;
        fn SetFocus(hwnd: isize) -> isize;
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn GetCurrentThreadId() -> u32;
    }

    pub fn is_window_foreground(hwnd_raw: isize) -> bool {
        if hwnd_raw == 0 {
            return false;
        }
        unsafe { GetForegroundWindow() == hwnd_raw }
    }

    /// 同步恢复最小化/隐藏窗口并请求 Windows 前台激活，必要时通过 AttachThreadInput 兜底。
    pub fn force_foreground_windows(hwnd_raw: isize) -> bool {
        if hwnd_raw == 0 {
            return false;
        }
        unsafe {
            if IsIconic(hwnd_raw) != 0 {
                let _ = ShowWindow(hwnd_raw, SW_RESTORE);
            } else if IsWindowVisible(hwnd_raw) == 0 {
                let _ = ShowWindow(hwnd_raw, SW_SHOW);
            }

            let _ = BringWindowToTop(hwnd_raw);
            let _ = SetForegroundWindow(hwnd_raw);

            if GetForegroundWindow() == hwnd_raw {
                return true;
            }

            let fg_hwnd = GetForegroundWindow();
            let fg_tid = if fg_hwnd != 0 {
                GetWindowThreadProcessId(fg_hwnd, std::ptr::null_mut())
            } else {
                0
            };
            let cur_tid = GetCurrentThreadId();
            let attached = if fg_tid != 0 && fg_tid != cur_tid {
                AttachThreadInput(fg_tid, cur_tid, 1) != 0
            } else {
                false
            };

            let _ = BringWindowToTop(hwnd_raw);
            let _ = SetForegroundWindow(hwnd_raw);
            let _ = SetActiveWindow(hwnd_raw);
            let _ = SetFocus(hwnd_raw);

            if attached {
                let _ = AttachThreadInput(fg_tid, cur_tid, 0);
            }

            GetForegroundWindow() == hwnd_raw
        }
    }
}

/// 统一恢复并聚焦主窗口：解决最小化/隐藏下 set_focus 空操作、异步状态竞态及 Windows 前台锁问题。
#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn bring_main_window_to_front(window: &tauri::WebviewWindow) {
    #[cfg(windows)]
    let hwnd_raw = window.hwnd().map(|h| h.0 as isize).unwrap_or(0);
    #[cfg(windows)]
    if hwnd_raw != 0 {
        let _ = win_focus::force_foreground_windows(hwnd_raw);
    }

    if window.is_minimized().unwrap_or(false) {
        let _ = window.unminimize();
    }
    if !window.is_visible().unwrap_or(true) {
        let _ = window.show();
    }
    let _ = window.set_focus();

    #[cfg(windows)]
    if hwnd_raw != 0 && !win_focus::is_window_foreground(hwnd_raw) {
        let _ = window.request_user_attention(Some(tauri::UserAttentionType::Informational));
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_native_tts::init());

    // 桌面专属插件：仅非移动平台注册。
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        builder = builder
            .plugin(tauri_plugin_window_state::Builder::default().build())
            .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
                // 已有实例运行时，无论是否携带 .md 参数，均先恢复并聚焦主窗口，
                // 避免双击 exe 或最小化状态下双击 .md 后任务栏图标不突出显示。
                if let Some(w) = app.get_webview_window("main") {
                    bring_main_window_to_front(&w);
                    if let Some(path) = commands::parse_md_arg(&args) {
                        let _ = w.emit("open-file-request", path);
                    }
                }
            }));
    }

    builder
        .setup(|app| {
            let portable = is_portable(app);
            app.manage(commands::AppState { portable });
            app.manage(commands::PendingFile::default());
            app.manage(commands::PendingIntents::default());
            app.manage(ai::AiStreamState::default());
            app.manage(lan_drop::LanDropState::default());
            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            if let Some(w) = app.get_webview_window("main") {
                bring_main_window_to_front(&w);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::is_portable_mode,
            commands::app_data_dir,
            commands::read_recent,
            commands::write_recent,
            commands::startup_file,
            commands::take_pending_file,
            commands::take_pending_intents,
            commands::read_text_file,
            commands::read_binary_file,
            commands::read_image_data_url,
            commands::read_bundled_brand,
            commands::write_text_file,
            commands::file_mtime,
            commands::file_size,
            commands::list_dir,
            commands::parent_dir,
            commands::write_binary_file,
            commands::write_binary_file_base64,
            commands::delete_file,
            commands::create_dir_entry,
            commands::create_note_file,
            commands::rename_fs_entry,
            commands::delete_fs_entry,
            commands::dir_of,
            commands::get_storage_stats,
            commands::prune_ai_cache,
            library::library_dir,
            library::library_list_items,
            library::library_import_file,
            library::library_import_base64,
            lan_drop::lan_drop_start,
            lan_drop::lan_drop_stop,
            lan_drop::lan_drop_status,
            lan_drop::lan_drop_pull_to_library,
            lan_drop::lan_drop_push_to_peer,
            webdav::webdav_load_config,
            webdav::webdav_save_config,
            webdav::webdav_test_connection,
            webdav::webdav_sync_now,
            assoc::register_md_association,
            assoc::is_md_association_registered,
            assoc::unregister_md_association,
            assoc::get_file_associations_status,
            assoc::apply_file_associations,
            assoc::clear_all_file_associations,
            assoc::open_windows_default_apps_settings,
            ai::ai_chat_stream,
            ai::ai_cancel_stream,
            ai::ai_chat_complete,
            ai::ai_list_models,
            ai::ai_detect_local_providers,
            ai::ai_tts_speech,
            ai::detect_cc_switch_configs,
            search::search_in_dir,
            search::list_workspace_files,
            search::read_file_lines,
            search::find_backlinks,
            search::scan_knowledge_graph,
            tools::detect_coding_tools,
            tools::launch_coding_tool,
            tools::open_file_in_ide,
            tools::get_git_diff_summary,
            git::git_repo_info,
            git::git_list_changes,
            git::git_list_commits,
            git::git_list_refs,
            git::git_get_diff,
            git::git_file_at_rev,
            git::git_file_blame,
            git::git_stage_file,
            git::git_unstage_file,
            git::git_stage_all,
            git::git_discard_file,
            git::git_commit_changes,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app_handle, event| {
            // 移动端：Android 通过 VIEW/SEND intent 打开 .md 文件时，
            // tao 在 onCreate（冷启动）或 onNewIntent（已运行）中提取
            // content URI 并触发 RunEvent::Opened { urls }。
            //
            // 冷启动时前端尚未注册事件监听，直接 emit 会丢失，故同时：
            //   1. 把 URL 暂存到 PendingIntents（前端 onMount 后 take 走）
            //   2. emit "mobile-opened" 事件（前端若已就绪则立即处理）
            // 已运行实例（onNewIntent）时前端已就绪，emit 即可生效。
            #[cfg(any(target_os = "android", target_os = "ios"))]
            {
                if let tauri::RunEvent::Opened { urls } = event {
                    let url_strings: Vec<String> =
                        urls.iter().map(|u| u.to_string()).collect();
                    if !url_strings.is_empty() {
                        // 兜底：暂存，供前端 onMount 后取走（覆盖冷启动场景）
                        if let Some(state) =
                            app_handle.try_state::<commands::PendingIntents>()
                        {
                            if let Ok(mut g) = state.urls.lock() {
                                g.extend(url_strings.clone());
                            }
                        }
                        // 即时通知：前端已就绪时立即处理（覆盖 onNewIntent 场景）
                        let _ = app_handle.emit("mobile-opened", url_strings);
                    }
                }
            }
            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            {
                let _ = app_handle;
                let _ = event;
            }
        });
}

#[cfg(all(test, windows))]
mod tests {
    use super::win_focus;

    #[test]
    fn win_focus_rejects_null_hwnd() {
        assert!(!win_focus::is_window_foreground(0));
        assert!(!win_focus::force_foreground_windows(0));
    }
}
