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

        dict.entry("NSLocalNetworkUsageDescription".into())
            .or_insert_with(|| {
                plist::Value::String(
                    "VsMReader 使用局域网与同一 Wi-Fi 下的设备扫码互传书籍及连接本地 NAS WebDAV。"
                        .into(),
                )
            });

        dict.entry("ITSAppUsesNonExemptEncryption".into())
            .or_insert(plist::Value::Boolean(false));
        dict.entry("UIFileSharingEnabled".into())
            .or_insert(plist::Value::Boolean(true));
        dict.entry("LSSupportsOpeningDocumentsInPlace".into())
            .or_insert(plist::Value::Boolean(true));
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
