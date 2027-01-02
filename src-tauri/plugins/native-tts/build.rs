const COMMANDS: &[&str] = &[
    "is_available",
    "list_voices",
    "start_queue",
    "append_queue",
    "truncate_queue",
    "pause",
    "resume",
    "stop",
    "step",
    "set_rate",
    "set_sleep_deadline",
    "get_state",
    "register_listener",
    "remove_listener",
];

#[cfg(target_os = "macos")]
fn patch_ios_info_plist() {
    let _ = tauri_plugin::mobile::update_info_plist(|dict| {
        let mut modes: Vec<plist::Value> = match dict.get("UIBackgroundModes") {
            Some(plist::Value::Array(arr)) => arr.clone(),
            _ => Vec::new(),
        };
        let has_audio = modes
            .iter()
            .any(|v| matches!(v, plist::Value::String(s) if s == "audio"));
        if !has_audio {
            modes.push(plist::Value::String("audio".into()));
        }
        dict.insert("UIBackgroundModes".into(), plist::Value::Array(modes));

        if !dict.contains_key("NSLocalNetworkUsageDescription") {
            dict.insert(
                "NSLocalNetworkUsageDescription".into(),
                plist::Value::String(
                    "VsMReader 使用局域网与同一 Wi-Fi 下的设备扫码互传书籍及连接本地 NAS WebDAV。"
                        .into(),
                ),
            );
        }

        if !dict.contains_key("ITSAppUsesNonExemptEncryption") {
            dict.insert(
                "ITSAppUsesNonExemptEncryption".into(),
                plist::Value::Boolean(false),
            );
        }
        if !dict.contains_key("UIFileSharingEnabled") {
            dict.insert("UIFileSharingEnabled".into(), plist::Value::Boolean(true));
        }
        if !dict.contains_key("LSSupportsOpeningDocumentsInPlace") {
            dict.insert(
                "LSSupportsOpeningDocumentsInPlace".into(),
                plist::Value::Boolean(true),
            );
        }
    });
}

fn main() {
    tauri_plugin::Builder::new(COMMANDS)
        .android_path("android")
        .ios_path("ios")
        .build();

    #[cfg(target_os = "macos")]
    patch_ios_info_plist();
}
