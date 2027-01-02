use serde::{Deserialize, Serialize};

pub const MIN_TTS_RATE: f32 = 0.6;
pub const MAX_TTS_RATE: f32 = 2.0;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NativeTtsAvailability {
    pub available: bool,
    pub platform: String,
    pub supports_background: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NativeVoiceInfo {
    pub id: String,
    pub name: String,
    pub lang: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NativeVoicesResponse {
    pub voices: Vec<NativeVoiceInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartQueueRequest {
    #[serde(default)]
    pub segments: Vec<String>,
    #[serde(default)]
    pub start_index: usize,
    #[serde(default = "default_rate")]
    pub rate: f32,
    #[serde(default)]
    pub voice_id: Option<String>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub subtitle: Option<String>,
    #[serde(default)]
    pub sleep_deadline_ms: Option<i64>,
}

fn default_rate() -> f32 {
    1.0
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppendQueueRequest {
    #[serde(default)]
    pub segments: Vec<String>,
    #[serde(default)]
    pub subtitle: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TruncateQueueRequest {
    pub max_length: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StepRequest {
    pub delta: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetRateRequest {
    pub rate: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetSleepDeadlineRequest {
    #[serde(default)]
    pub sleep_deadline_ms: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NativeTtsSnapshot {
    pub available: bool,
    pub playing: bool,
    pub paused: bool,
    pub current_index: usize,
    pub total_segments: usize,
    pub current_text: String,
    pub rate: f32,
    pub status: String,
    #[serde(default)]
    pub error: Option<String>,
}

impl NativeTtsSnapshot {
    pub fn unavailable() -> Self {
        Self {
            available: false,
            playing: false,
            paused: false,
            current_index: 0,
            total_segments: 0,
            current_text: String::new(),
            rate: 1.0,
            status: "unavailable".into(),
            error: None,
        }
    }
}

pub fn clamp_tts_rate(rate: f32) -> f32 {
    if !rate.is_finite() {
        return 1.0;
    }
    let clamped = rate.clamp(MIN_TTS_RATE, MAX_TTS_RATE);
    (clamped * 100.0).round() / 100.0
}

pub fn normalize_start_request(mut req: StartQueueRequest) -> StartQueueRequest {
    req.segments = req
        .segments
        .into_iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    req.rate = clamp_tts_rate(req.rate);
    if req.segments.is_empty() {
        req.start_index = 0;
    } else if req.start_index >= req.segments.len() {
        req.start_index = req.segments.len() - 1;
    }
    req.voice_id = req
        .voice_id
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty());
    req.title = req
        .title
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty());
    req.subtitle = req
        .subtitle
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty());
    req.sleep_deadline_ms = req.sleep_deadline_ms.filter(|&v| v > 0);
    req
}

pub fn normalize_append_segments(segments: Vec<String>) -> Vec<String> {
    segments
        .into_iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect()
}
