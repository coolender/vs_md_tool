pub mod models;

pub use models::{
    AppendQueueRequest, NativeTtsAvailability, NativeTtsSnapshot, NativeVoiceInfo,
    NativeVoicesResponse, SetRateRequest, SetSleepDeadlineRequest, StartQueueRequest, StepRequest,
    TruncateQueueRequest,
};

use tauri::{
    plugin::{Builder, TauriPlugin},
    Manager, Runtime,
};

#[cfg(mobile)]
use tauri::plugin::PluginHandle;

#[cfg(target_os = "android")]
const PLUGIN_IDENTIFIER: &str = "com.vsmreader.nativetts";

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_native_tts);

#[cfg(mobile)]
pub struct NativeTts<R: Runtime>(PluginHandle<R>);

#[cfg(not(mobile))]
pub struct NativeTts<R: Runtime>(std::marker::PhantomData<fn() -> R>);

#[cfg(mobile)]
impl<R: Runtime> NativeTts<R> {
    pub async fn is_available(&self) -> Result<NativeTtsAvailability, String> {
        self.0
            .run_mobile_plugin_async("isAvailable", serde_json::json!({}))
            .await
            .map_err(|e| e.to_string())
    }

    pub async fn list_voices(&self) -> Result<NativeVoicesResponse, String> {
        self.0
            .run_mobile_plugin_async("listVoices", serde_json::json!({}))
            .await
            .map_err(|e| e.to_string())
    }

    pub async fn start_queue(&self, req: StartQueueRequest) -> Result<NativeTtsSnapshot, String> {
        let normalized = models::normalize_start_request(req);
        if normalized.segments.is_empty() {
            return Err("朗读队列为空".into());
        }
        self.0
            .run_mobile_plugin_async("startQueue", normalized)
            .await
            .map_err(|e| e.to_string())
    }

    pub async fn append_queue(&self, req: AppendQueueRequest) -> Result<NativeTtsSnapshot, String> {
        let cleaned = AppendQueueRequest {
            segments: models::normalize_append_segments(req.segments),
            subtitle: req.subtitle,
        };
        if cleaned.segments.is_empty() {
            return self.get_state().await;
        }
        self.0
            .run_mobile_plugin_async("appendQueue", cleaned)
            .await
            .map_err(|e| e.to_string())
    }

    pub async fn truncate_queue(
        &self,
        req: TruncateQueueRequest,
    ) -> Result<NativeTtsSnapshot, String> {
        self.0
            .run_mobile_plugin_async("truncateQueue", req)
            .await
            .map_err(|e| e.to_string())
    }

    pub async fn pause(&self) -> Result<NativeTtsSnapshot, String> {
        self.0
            .run_mobile_plugin_async("pause", serde_json::json!({}))
            .await
            .map_err(|e| e.to_string())
    }

    pub async fn resume(&self) -> Result<NativeTtsSnapshot, String> {
        self.0
            .run_mobile_plugin_async("resume", serde_json::json!({}))
            .await
            .map_err(|e| e.to_string())
    }

    pub async fn stop(&self) -> Result<NativeTtsSnapshot, String> {
        self.0
            .run_mobile_plugin_async("stop", serde_json::json!({}))
            .await
            .map_err(|e| e.to_string())
    }

    pub async fn step(&self, req: StepRequest) -> Result<NativeTtsSnapshot, String> {
        self.0
            .run_mobile_plugin_async("step", req)
            .await
            .map_err(|e| e.to_string())
    }

    pub async fn set_rate(&self, req: SetRateRequest) -> Result<NativeTtsSnapshot, String> {
        let cleaned = SetRateRequest {
            rate: models::clamp_tts_rate(req.rate),
        };
        self.0
            .run_mobile_plugin_async("setRate", cleaned)
            .await
            .map_err(|e| e.to_string())
    }

    pub async fn set_sleep_deadline(
        &self,
        req: SetSleepDeadlineRequest,
    ) -> Result<NativeTtsSnapshot, String> {
        let cleaned = SetSleepDeadlineRequest {
            sleep_deadline_ms: req.sleep_deadline_ms.filter(|&v| v > 0),
        };
        self.0
            .run_mobile_plugin_async("setSleepDeadline", cleaned)
            .await
            .map_err(|e| e.to_string())
    }

    pub async fn get_state(&self) -> Result<NativeTtsSnapshot, String> {
        self.0
            .run_mobile_plugin_async("getState", serde_json::json!({}))
            .await
            .map_err(|e| e.to_string())
    }

    pub async fn register_listener(
        &self,
        event: String,
        handler: tauri::ipc::Channel<serde_json::Value>,
    ) -> Result<(), String> {
        self.0
            .run_mobile_plugin_async(
                "registerListener",
                serde_json::json!({ "event": event, "handler": handler }),
            )
            .await
            .map_err(|e| e.to_string())
    }

    pub async fn remove_listener(&self, event: String, channel_id: u64) -> Result<(), String> {
        self.0
            .run_mobile_plugin_async(
                "removeListener",
                serde_json::json!({ "event": event, "channelId": channel_id }),
            )
            .await
            .map_err(|e| e.to_string())
    }
}

#[cfg(not(mobile))]
impl<R: Runtime> NativeTts<R> {
    pub fn desktop_availability() -> NativeTtsAvailability {
        NativeTtsAvailability {
            available: false,
            platform: std::env::consts::OS.to_string(),
            supports_background: false,
        }
    }

    pub async fn is_available(&self) -> Result<NativeTtsAvailability, String> {
        Ok(Self::desktop_availability())
    }

    pub async fn list_voices(&self) -> Result<NativeVoicesResponse, String> {
        Ok(NativeVoicesResponse { voices: Vec::new() })
    }

    pub async fn start_queue(&self, _req: StartQueueRequest) -> Result<NativeTtsSnapshot, String> {
        Ok(NativeTtsSnapshot::unavailable())
    }

    pub async fn append_queue(&self, _req: AppendQueueRequest) -> Result<NativeTtsSnapshot, String> {
        Ok(NativeTtsSnapshot::unavailable())
    }

    pub async fn truncate_queue(
        &self,
        _req: TruncateQueueRequest,
    ) -> Result<NativeTtsSnapshot, String> {
        Ok(NativeTtsSnapshot::unavailable())
    }

    pub async fn pause(&self) -> Result<NativeTtsSnapshot, String> {
        Ok(NativeTtsSnapshot::unavailable())
    }

    pub async fn resume(&self) -> Result<NativeTtsSnapshot, String> {
        Ok(NativeTtsSnapshot::unavailable())
    }

    pub async fn stop(&self) -> Result<NativeTtsSnapshot, String> {
        Ok(NativeTtsSnapshot::unavailable())
    }

    pub async fn step(&self, _req: StepRequest) -> Result<NativeTtsSnapshot, String> {
        Ok(NativeTtsSnapshot::unavailable())
    }

    pub async fn set_rate(&self, _req: SetRateRequest) -> Result<NativeTtsSnapshot, String> {
        Ok(NativeTtsSnapshot::unavailable())
    }

    pub async fn set_sleep_deadline(
        &self,
        _req: SetSleepDeadlineRequest,
    ) -> Result<NativeTtsSnapshot, String> {
        Ok(NativeTtsSnapshot::unavailable())
    }

    pub async fn get_state(&self) -> Result<NativeTtsSnapshot, String> {
        Ok(NativeTtsSnapshot::unavailable())
    }

    pub async fn register_listener(
        &self,
        _event: String,
        _handler: tauri::ipc::Channel<serde_json::Value>,
    ) -> Result<(), String> {
        Ok(())
    }

    pub async fn remove_listener(&self, _event: String, _channel_id: u64) -> Result<(), String> {
        Ok(())
    }
}

pub trait NativeTtsExt<R: Runtime> {
    fn native_tts(&self) -> &NativeTts<R>;
}

impl<R: Runtime, T: Manager<R>> NativeTtsExt<R> for T {
    fn native_tts(&self) -> &NativeTts<R> {
        self.state::<NativeTts<R>>().inner()
    }
}

mod commands {
    use super::*;
    use tauri::{AppHandle, Runtime};

    #[tauri::command]
    pub async fn is_available<R: Runtime>(
        app: AppHandle<R>,
    ) -> Result<NativeTtsAvailability, String> {
        app.native_tts().is_available().await
    }

    #[tauri::command]
    pub async fn list_voices<R: Runtime>(
        app: AppHandle<R>,
    ) -> Result<NativeVoicesResponse, String> {
        app.native_tts().list_voices().await
    }

    #[tauri::command]
    pub async fn start_queue<R: Runtime>(
        app: AppHandle<R>,
        payload: StartQueueRequest,
    ) -> Result<NativeTtsSnapshot, String> {
        app.native_tts().start_queue(payload).await
    }

    #[tauri::command]
    pub async fn append_queue<R: Runtime>(
        app: AppHandle<R>,
        payload: AppendQueueRequest,
    ) -> Result<NativeTtsSnapshot, String> {
        app.native_tts().append_queue(payload).await
    }

    #[tauri::command]
    pub async fn truncate_queue<R: Runtime>(
        app: AppHandle<R>,
        payload: TruncateQueueRequest,
    ) -> Result<NativeTtsSnapshot, String> {
        app.native_tts().truncate_queue(payload).await
    }

    #[tauri::command]
    pub async fn pause<R: Runtime>(app: AppHandle<R>) -> Result<NativeTtsSnapshot, String> {
        app.native_tts().pause().await
    }

    #[tauri::command]
    pub async fn resume<R: Runtime>(app: AppHandle<R>) -> Result<NativeTtsSnapshot, String> {
        app.native_tts().resume().await
    }

    #[tauri::command]
    pub async fn stop<R: Runtime>(app: AppHandle<R>) -> Result<NativeTtsSnapshot, String> {
        app.native_tts().stop().await
    }

    #[tauri::command]
    pub async fn step<R: Runtime>(
        app: AppHandle<R>,
        payload: StepRequest,
    ) -> Result<NativeTtsSnapshot, String> {
        app.native_tts().step(payload).await
    }

    #[tauri::command]
    pub async fn set_rate<R: Runtime>(
        app: AppHandle<R>,
        payload: SetRateRequest,
    ) -> Result<NativeTtsSnapshot, String> {
        app.native_tts().set_rate(payload).await
    }

    #[tauri::command]
    pub async fn set_sleep_deadline<R: Runtime>(
        app: AppHandle<R>,
        payload: SetSleepDeadlineRequest,
    ) -> Result<NativeTtsSnapshot, String> {
        app.native_tts().set_sleep_deadline(payload).await
    }

    #[tauri::command]
    pub async fn get_state<R: Runtime>(app: AppHandle<R>) -> Result<NativeTtsSnapshot, String> {
        app.native_tts().get_state().await
    }

    #[tauri::command]
    pub async fn register_listener<R: Runtime>(
        app: AppHandle<R>,
        event: String,
        handler: tauri::ipc::Channel<serde_json::Value>,
    ) -> Result<(), String> {
        app.native_tts().register_listener(event, handler).await
    }

    #[tauri::command]
    pub async fn remove_listener<R: Runtime>(
        app: AppHandle<R>,
        event: String,
        channel_id: u64,
    ) -> Result<(), String> {
        app.native_tts().remove_listener(event, channel_id).await
    }
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("native-tts")
        .invoke_handler(tauri::generate_handler![
            commands::is_available,
            commands::list_voices,
            commands::start_queue,
            commands::append_queue,
            commands::truncate_queue,
            commands::pause,
            commands::resume,
            commands::stop,
            commands::step,
            commands::set_rate,
            commands::set_sleep_deadline,
            commands::get_state,
            commands::register_listener,
            commands::remove_listener,
        ])
        .setup(|app, api| {
            #[cfg(target_os = "android")]
            let handle = api.register_android_plugin(PLUGIN_IDENTIFIER, "NativeTtsPlugin")?;
            #[cfg(target_os = "ios")]
            let handle = api.register_ios_plugin(init_plugin_native_tts)?;
            #[cfg(not(mobile))]
            let _ = api;

            app.manage(NativeTts::<R>(
                #[cfg(mobile)]
                handle,
                #[cfg(not(mobile))]
                std::marker::PhantomData,
            ));
            Ok(())
        })
        .build()
}

#[cfg(test)]
mod tests {
    use super::models::{
        clamp_tts_rate, normalize_append_segments, normalize_start_request, NativeTtsSnapshot,
        StartQueueRequest,
    };

    #[test]
    fn clamp_rate_bounds_and_nan() {
        assert_eq!(clamp_tts_rate(0.1), 0.6);
        assert_eq!(clamp_tts_rate(3.5), 2.0);
        assert_eq!(clamp_tts_rate(1.256), 1.26);
        assert_eq!(clamp_tts_rate(f32::NAN), 1.0);
        assert_eq!(clamp_tts_rate(f32::INFINITY), 1.0);
    }

    #[test]
    fn normalize_start_request_trims_and_clamps_index() {
        let raw = StartQueueRequest {
            segments: vec!["  ".into(), " 第一句 ".into(), "第二句".into(), "".into()],
            start_index: 99,
            rate: 5.0,
            voice_id: Some("  ".into()),
            title: Some("  三体 ".into()),
            subtitle: Some("".into()),
            sleep_deadline_ms: Some(-10),
        };
        let norm = normalize_start_request(raw);
        assert_eq!(norm.segments, vec!["第一句", "第二句"]);
        assert_eq!(norm.start_index, 1);
        assert_eq!(norm.rate, 2.0);
        assert_eq!(norm.voice_id, None);
        assert_eq!(norm.title.as_deref(), Some("三体"));
        assert_eq!(norm.subtitle, None);
        assert_eq!(norm.sleep_deadline_ms, None);

        assert_eq!(
            normalize_append_segments(vec![" ".into(), "续句".into()]),
            vec!["续句"]
        );
    }

    #[test]
    fn snapshot_serializes_as_camel_case_contract() {
        let snap = NativeTtsSnapshot::unavailable();
        let val = serde_json::to_value(&snap).unwrap();
        assert_eq!(val["available"], false);
        assert_eq!(val["playing"], false);
        assert_eq!(val["paused"], false);
        assert_eq!(val["currentIndex"], 0);
        assert_eq!(val["totalSegments"], 0);
        assert_eq!(val["currentText"], "");
        assert_eq!(val["status"], "unavailable");
    }

    #[cfg(not(mobile))]
    #[test]
    fn desktop_availability_reports_unsupported_background() {
        let avail = super::NativeTts::<tauri::Wry>::desktop_availability();
        assert!(!avail.available);
        assert!(!avail.supports_background);
        assert!(!avail.platform.is_empty());
    }
}
