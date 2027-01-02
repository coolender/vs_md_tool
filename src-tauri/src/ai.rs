use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, State};
use tokio::sync::watch;

/// 流式请求取消控制表（request_id -> cancel sender）
#[derive(Default)]
pub struct AiStreamState {
    pub cancels: Mutex<HashMap<String, watch::Sender<bool>>>,
}

#[derive(Deserialize)]
pub struct AiStreamRequest {
    pub request_id: String,
    pub base_url: String,
    pub api_key: String,
    pub model: String,
    pub messages: Vec<Value>,
    pub temperature: Option<f32>,
    pub max_tokens: Option<u32>,
    pub proxy_url: Option<String>,
    pub protocol: Option<String>,
    pub auth_mode: Option<String>,
    pub live_source: Option<String>,
}

#[derive(Deserialize)]
pub struct AiCompleteRequest {
    pub base_url: String,
    pub api_key: String,
    pub model: String,
    pub messages: Vec<Value>,
    pub temperature: Option<f32>,
    pub max_tokens: Option<u32>,
    pub proxy_url: Option<String>,
    pub protocol: Option<String>,
    pub auth_mode: Option<String>,
    pub live_source: Option<String>,
}

#[derive(Clone, Serialize)]
pub struct AiStreamEvent {
    pub request_id: String,
    pub kind: String, // "delta" | "done" | "error"
    pub text: String,
}

#[derive(Clone, Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DetectedCcTarget {
    pub source: String,     // "claude" | "codex"
    pub label: String,      // "Claude Code" | "Codex"
    pub mode: String,       // "proxy" | "direct"
    pub protocol: String,   // "anthropic" | "openai-responses" | "openai"
    pub auth_mode: String,  // "bearer" | "x-api-key" | "auto"
    pub base_url: String,
    pub model: String,
    pub has_api_key: bool,
    pub masked_key: String, // 脱敏展示，例如 "PROXY_MANAGED" 或 "sk-a...9f2c"
    pub api_key: String,    // 仅当用户主动点击"导入独立副本"时使用
}

#[derive(Clone, Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CcSwitchDetectResult {
    pub cc_switch_installed: bool,
    pub local_proxy_enabled: bool,
    pub targets: Vec<DetectedCcTarget>,
}

#[derive(Clone, Debug)]
struct EffectiveParams {
    base_url: String,
    api_key: String,
    model: String,
    protocol: String,
    auth_mode: String,
}

/// 判断目标 URL 是否指向本机回环地址（127.* / localhost / [::1] / ::1 / 0.0.0.0）
/// 回环地址必须强制绕过系统代理与自定义代理，防止 Clash 等软件劫持本地 CC Switch / Ollama 端口。
pub fn is_loopback_url(raw_url: &str) -> bool {
    let trimmed = raw_url.trim();
    if trimmed.is_empty() {
        return false;
    }
    let lower = trimmed.to_ascii_lowercase();
    let after_scheme = if let Some(rest) = lower.strip_prefix("http://") {
        rest
    } else if let Some(rest) = lower.strip_prefix("https://") {
        rest
    } else {
        lower.as_str()
    };

    let authority = after_scheme
        .split(&['/', '?', '#'][..])
        .next()
        .unwrap_or("");
    let host_port = authority
        .rsplit_once('@')
        .map(|(_, h)| h)
        .unwrap_or(authority);

    if host_port.starts_with('[') {
        if let Some(end) = host_port.find(']') {
            let inside = &host_port[1..end];
            return inside == "::1" || inside == "0:0:0:0:0:0:0:1";
        }
        return false;
    }
    if host_port == "::1" {
        return true;
    }

    let host = host_port.split(':').next().unwrap_or("");
    if host == "localhost" || host == "0.0.0.0" {
        return true;
    }
    if host == "127.0.0.1" {
        return true;
    }
    if let Some(rest) = host.strip_prefix("127.") {
        return !rest.is_empty() && rest.chars().all(|c| c.is_ascii_digit() || c == '.');
    }
    false
}

fn normalize_protocol(raw: Option<&str>) -> String {
    match raw.unwrap_or("openai").trim().to_ascii_lowercase().as_str() {
        "anthropic" => "anthropic".to_string(),
        "openai-responses" | "responses" => "openai-responses".to_string(),
        _ => "openai".to_string(),
    }
}

fn normalize_auth_mode(raw: Option<&str>) -> String {
    match raw.unwrap_or("auto").trim().to_ascii_lowercase().as_str() {
        "bearer" => "bearer".to_string(),
        "x-api-key" => "x-api-key".to_string(),
        _ => "auto".to_string(),
    }
}

fn normalize_chat_endpoint(base_url: &str) -> String {
    let trimmed = base_url.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return "https://api.openai.com/v1/chat/completions".to_string();
    }
    if trimmed.ends_with("/chat/completions") {
        return trimmed.to_string();
    }
    if trimmed.ends_with("/v1")
        || trimmed.ends_with("/v4")
        || trimmed.ends_with("/openai")
        || trimmed.ends_with("/compatible-mode/v1")
    {
        return format!("{trimmed}/chat/completions");
    }
    format!("{trimmed}/v1/chat/completions")
}

fn normalize_anthropic_endpoint(base_url: &str) -> String {
    let trimmed = base_url.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return "https://api.anthropic.com/v1/messages".to_string();
    }
    if trimmed.ends_with("/messages") {
        return trimmed.to_string();
    }
    if trimmed.ends_with("/v1") {
        return format!("{trimmed}/messages");
    }
    format!("{trimmed}/v1/messages")
}

fn normalize_responses_endpoint(base_url: &str) -> String {
    let trimmed = base_url.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return "https://api.openai.com/v1/responses".to_string();
    }
    if trimmed.ends_with("/responses") {
        return trimmed.to_string();
    }
    if trimmed.ends_with("/v1") || trimmed.ends_with("/openai") {
        return format!("{trimmed}/responses");
    }
    format!("{trimmed}/v1/responses")
}

fn normalize_endpoint(base_url: &str, protocol: &str) -> String {
    match protocol {
        "anthropic" => normalize_anthropic_endpoint(base_url),
        "openai-responses" => normalize_responses_endpoint(base_url),
        _ => normalize_chat_endpoint(base_url),
    }
}

#[cfg(any(target_os = "android", target_os = "ios"))]
fn mobile_rustls_config() -> Result<rustls::ClientConfig, String> {
    use std::sync::{Arc, OnceLock};

    static CFG: OnceLock<rustls::ClientConfig> = OnceLock::new();
    if let Some(cfg) = CFG.get() {
        return Ok(cfg.clone());
    }
    let _ = rustls::crypto::ring::default_provider().install_default();
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let root_store = rustls::RootCertStore {
        roots: webpki_roots::TLS_SERVER_ROOTS.to_vec(),
    };
    let mut cfg = rustls::ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .map_err(|e| format!("初始化移动端 TLS 协议失败: {e}"))?
        .with_root_certificates(root_store)
        .with_no_client_auth();
    cfg.alpn_protocols = vec![b"http/1.1".to_vec()];
    let _ = CFG.set(cfg.clone());
    Ok(cfg)
}

pub(crate) fn build_http_client(
    target_url: &str,
    proxy_url: Option<&str>,
    timeout_secs: u64,
) -> Result<reqwest::Client, String> {
    let mut builder = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(timeout_secs));
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        builder = builder.tls_backend_preconfigured(mobile_rustls_config()?);
    }
    if is_loopback_url(target_url) {
        builder = builder.no_proxy();
    } else if let Some(raw) = proxy_url {
        let p = raw.trim();
        if !p.is_empty() {
            let proxy = reqwest::Proxy::all(p).map_err(|e| format!("代理地址无效: {e}"))?;
            builder = builder.proxy(proxy);
        }
    }
    builder
        .build()
        .map_err(|e| format!("初始化 HTTP 客户端失败: {e}"))
}

fn build_client(
    target_url: &str,
    proxy_url: Option<&str>,
    timeout_secs: u64,
) -> Result<reqwest::Client, String> {
    build_http_client(target_url, proxy_url, timeout_secs)
}

fn apply_auth_headers(
    mut builder: reqwest::RequestBuilder,
    protocol: &str,
    auth_mode: &str,
    api_key: &str,
    endpoint: &str,
) -> reqwest::RequestBuilder {
    let key = api_key.trim();
    if protocol == "anthropic" {
        builder = builder.header("anthropic-version", "2023-06-01");
        if !key.is_empty() {
            match auth_mode {
                "bearer" => {
                    builder = builder.header("Authorization", format!("Bearer {key}"));
                }
                "x-api-key" => {
                    builder = builder.header("x-api-key", key);
                }
                _ => {
                    if endpoint.contains("://api.anthropic.com/") {
                        builder = builder.header("x-api-key", key);
                    } else {
                        builder = builder
                            .header("Authorization", format!("Bearer {key}"))
                            .header("x-api-key", key);
                    }
                }
            }
        }
    } else if !key.is_empty() {
        builder = builder.header("Authorization", format!("Bearer {key}"));
    }
    builder
}

fn extract_plain_text_from_content(content: &Value) -> String {
    if let Some(s) = content.as_str() {
        return s.to_string();
    }
    if let Some(arr) = content.as_array() {
        let mut parts = Vec::new();
        for item in arr {
            if item.get("type").and_then(|t| t.as_str()) == Some("text") {
                if let Some(t) = item.get("text").and_then(|v| v.as_str()) {
                    if !t.is_empty() {
                        parts.push(t.to_string());
                    }
                }
            }
        }
        return parts.join("\n");
    }
    String::new()
}

fn convert_to_anthropic_parts(content: &Value) -> Vec<Value> {
    if let Some(s) = content.as_str() {
        if s.is_empty() {
            return Vec::new();
        }
        return vec![json!({ "type": "text", "text": s })];
    }
    let Some(arr) = content.as_array() else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for item in arr {
        let kind = item.get("type").and_then(|t| t.as_str()).unwrap_or("");
        if kind == "text" {
            if let Some(text) = item.get("text").and_then(|v| v.as_str()) {
                if !text.is_empty() {
                    out.push(json!({ "type": "text", "text": text }));
                }
            }
        } else if kind == "image_url" {
            if let Some(url) = item
                .get("image_url")
                .and_then(|u| u.get("url"))
                .and_then(|v| v.as_str())
            {
                if let Some(rest) = url.strip_prefix("data:") {
                    if let Some(idx) = rest.find(";base64,") {
                        let media_type = &rest[..idx];
                        let data = &rest[idx + 8..];
                        out.push(json!({
                            "type": "image",
                            "source": {
                                "type": "base64",
                                "media_type": media_type,
                                "data": data
                            }
                        }));
                        continue;
                    }
                }
                if url.starts_with("http://") || url.starts_with("https://") {
                    out.push(json!({
                        "type": "image",
                        "source": {
                            "type": "url",
                            "url": url
                        }
                    }));
                }
            }
        }
    }
    out
}

fn build_anthropic_body(
    model: &str,
    messages: &[Value],
    stream: bool,
    temperature: Option<f32>,
    max_tokens: Option<u32>,
) -> Value {
    let mut system_parts: Vec<String> = Vec::new();
    let mut converted: Vec<(String, Vec<Value>)> = Vec::new();

    for msg in messages {
        let role = msg.get("role").and_then(|r| r.as_str()).unwrap_or("user");
        let content = msg.get("content").unwrap_or(&Value::Null);
        if role == "system" {
            let txt = extract_plain_text_from_content(content);
            if !txt.trim().is_empty() {
                system_parts.push(txt);
            }
            continue;
        }
        let target_role = if role == "assistant" {
            "assistant"
        } else {
            "user"
        };
        let parts = convert_to_anthropic_parts(content);
        if parts.is_empty() {
            continue;
        }
        if let Some((last_role, last_parts)) = converted.last_mut() {
            if last_role == target_role {
                last_parts.extend(parts);
                continue;
            }
        }
        converted.push((target_role.to_string(), parts));
    }

    if converted
        .first()
        .map(|(r, _)| r.as_str() != "user")
        .unwrap_or(false)
    {
        converted.insert(
            0,
            (
                "user".to_string(),
                vec![json!({ "type": "text", "text": "Continue." })],
            ),
        );
    }

    let anth_messages: Vec<Value> = converted
        .into_iter()
        .map(|(role, content)| json!({ "role": role, "content": content }))
        .collect();

    let mut body = json!({
        "model": model,
        "messages": anth_messages,
        "stream": stream,
        "max_tokens": max_tokens.unwrap_or(4096),
    });
    if !system_parts.is_empty() {
        body["system"] = json!(system_parts.join("\n\n"));
    }
    if let Some(t) = temperature {
        body["temperature"] = json!(t);
    }
    body
}

fn convert_to_responses_parts(role: &str, content: &Value) -> Vec<Value> {
    let text_type = if role == "assistant" {
        "output_text"
    } else {
        "input_text"
    };
    if let Some(s) = content.as_str() {
        if s.is_empty() {
            return Vec::new();
        }
        return vec![json!({ "type": text_type, "text": s })];
    }
    let Some(arr) = content.as_array() else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for item in arr {
        let kind = item.get("type").and_then(|t| t.as_str()).unwrap_or("");
        if kind == "text" {
            if let Some(text) = item.get("text").and_then(|v| v.as_str()) {
                if !text.is_empty() {
                    out.push(json!({ "type": text_type, "text": text }));
                }
            }
        } else if kind == "image_url" && role != "assistant" {
            if let Some(url) = item
                .get("image_url")
                .and_then(|u| u.get("url"))
                .and_then(|v| v.as_str())
            {
                out.push(json!({ "type": "input_image", "image_url": url }));
            }
        }
    }
    out
}

fn build_responses_body(
    model: &str,
    messages: &[Value],
    stream: bool,
    max_tokens: Option<u32>,
) -> Value {
    let mut instructions_parts: Vec<String> = Vec::new();
    let mut input: Vec<Value> = Vec::new();

    for msg in messages {
        let role = msg.get("role").and_then(|r| r.as_str()).unwrap_or("user");
        let content = msg.get("content").unwrap_or(&Value::Null);
        if role == "system" {
            let txt = extract_plain_text_from_content(content);
            if !txt.trim().is_empty() {
                instructions_parts.push(txt);
            }
            continue;
        }
        let target_role = if role == "assistant" {
            "assistant"
        } else {
            "user"
        };
        let parts = convert_to_responses_parts(target_role, content);
        if parts.is_empty() {
            continue;
        }
        input.push(json!({
            "type": "message",
            "role": target_role,
            "content": parts
        }));
    }

    let mut body = json!({
        "model": model,
        "input": input,
        "stream": stream,
    });
    if !instructions_parts.is_empty() {
        body["instructions"] = json!(instructions_parts.join("\n\n"));
    }
    // 部分推理模型（如 GPT-5 / o 系列）过小的 max_output_tokens 会导致推理耗尽无文本输出
    if let Some(m) = max_tokens {
        if m >= 256 {
            body["max_output_tokens"] = json!(m);
        }
    }
    body
}

fn build_request_body(
    protocol: &str,
    model: &str,
    messages: &[Value],
    stream: bool,
    temperature: Option<f32>,
    max_tokens: Option<u32>,
) -> Value {
    match protocol {
        "anthropic" => build_anthropic_body(model, messages, stream, temperature, max_tokens),
        "openai-responses" => build_responses_body(model, messages, stream, max_tokens),
        _ => {
            let mut body = json!({
                "model": model,
                "messages": messages,
                "stream": stream,
            });
            if let Some(t) = temperature {
                body["temperature"] = json!(t);
            }
            if let Some(m) = max_tokens {
                body["max_tokens"] = json!(m);
            }
            body
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
enum SseAction {
    Delta(String),
    Done,
    Error(String),
    Ignore,
}

fn extract_error_message(val: &Value) -> Option<String> {
    if let Some(err) = val.get("error") {
        if let Some(msg) = err.get("message").and_then(|m| m.as_str()) {
            if !msg.is_empty() {
                return Some(msg.to_string());
            }
        }
        if let Some(s) = err.as_str() {
            if !s.is_empty() {
                return Some(s.to_string());
            }
        }
        if !err.is_null() {
            return Some(err.to_string());
        }
    }
    if val.get("type").and_then(|t| t.as_str()) == Some("response.failed") {
        if let Some(msg) = val
            .get("response")
            .and_then(|r| r.get("error"))
            .and_then(|e| e.get("message"))
            .and_then(|m| m.as_str())
        {
            return Some(msg.to_string());
        }
        return Some("Responses API 返回失败".to_string());
    }
    None
}

fn parse_sse_payload(payload: &str) -> SseAction {
    let trimmed = payload.trim();
    if trimmed.is_empty() {
        return SseAction::Ignore;
    }
    if trimmed == "[DONE]" {
        return SseAction::Done;
    }
    let Ok(val) = serde_json::from_str::<Value>(trimmed) else {
        return SseAction::Ignore;
    };

    if let Some(err_msg) = extract_error_message(&val) {
        return SseAction::Error(err_msg);
    }

    let ev_type = val.get("type").and_then(|t| t.as_str()).unwrap_or("");
    match ev_type {
        "message_stop" | "response.completed" => return SseAction::Done,
        "content_block_delta" => {
            if let Some(text) = val
                .get("delta")
                .and_then(|d| d.get("text"))
                .and_then(|t| t.as_str())
            {
                if !text.is_empty() {
                    return SseAction::Delta(text.to_string());
                }
            }
            return SseAction::Ignore;
        }
        "response.output_text.delta" => {
            if let Some(text) = val.get("delta").and_then(|d| d.as_str()) {
                if !text.is_empty() {
                    return SseAction::Delta(text.to_string());
                }
            }
            return SseAction::Ignore;
        }
        _ => {}
    }

    if let Some(choice) = val.get("choices").and_then(|c| c.get(0)) {
        if let Some(s) = choice
            .get("delta")
            .and_then(|d| d.get("content"))
            .and_then(|c| c.as_str())
        {
            if !s.is_empty() {
                return SseAction::Delta(s.to_string());
            }
        }
        if let Some(s) = choice
            .get("message")
            .and_then(|m| m.get("content"))
            .and_then(|c| c.as_str())
        {
            if !s.is_empty() {
                return SseAction::Delta(s.to_string());
            }
        }
    }

    SseAction::Ignore
}

fn extract_complete_text(val: &Value) -> Option<String> {
    // OpenAI Chat Completions
    if let Some(choice) = val.get("choices").and_then(|c| c.get(0)) {
        if let Some(s) = choice
            .get("message")
            .and_then(|m| m.get("content"))
            .and_then(|c| c.as_str())
        {
            if !s.is_empty() {
                return Some(s.to_string());
            }
        }
        if let Some(s) = choice
            .get("delta")
            .and_then(|d| d.get("content"))
            .and_then(|c| c.as_str())
        {
            if !s.is_empty() {
                return Some(s.to_string());
            }
        }
    }

    // Anthropic Messages API: content: [{ type: "text", text: "..." }]
    if let Some(arr) = val.get("content").and_then(|c| c.as_array()) {
        let mut out = String::new();
        for item in arr {
            if item.get("type").and_then(|t| t.as_str()) == Some("text") {
                if let Some(t) = item.get("text").and_then(|v| v.as_str()) {
                    out.push_str(t);
                }
            }
        }
        if !out.is_empty() {
            return Some(out);
        }
    }

    // OpenAI Responses API: output_text or output[].content[].text
    if let Some(s) = val.get("output_text").and_then(|v| v.as_str()) {
        if !s.is_empty() {
            return Some(s.to_string());
        }
    }
    if let Some(outputs) = val.get("output").and_then(|o| o.as_array()) {
        let mut out = String::new();
        for item in outputs {
            if let Some(parts) = item.get("content").and_then(|c| c.as_array()) {
                for p in parts {
                    if let Some(t) = p.get("text").and_then(|v| v.as_str()) {
                        out.push_str(t);
                    }
                }
            }
        }
        if !out.is_empty() {
            return Some(out);
        }
    }

    None
}

fn user_home_dir() -> Option<PathBuf> {
    if let Ok(p) = std::env::var("USERPROFILE") {
        let trimmed = p.trim();
        if !trimmed.is_empty() {
            return Some(PathBuf::from(trimmed));
        }
    }
    if let Ok(p) = std::env::var("HOME") {
        let trimmed = p.trim();
        if !trimmed.is_empty() {
            return Some(PathBuf::from(trimmed));
        }
    }
    if let (Ok(drive), Ok(path)) = (std::env::var("HOMEDRIVE"), std::env::var("HOMEPATH")) {
        let combined = format!("{drive}{path}");
        if !combined.trim().is_empty() {
            return Some(PathBuf::from(combined));
        }
    }
    None
}

fn mask_secret(s: &str) -> String {
    let trimmed = s.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    if trimmed == "PROXY_MANAGED" {
        return "PROXY_MANAGED".to_string();
    }
    let chars: Vec<char> = trimmed.chars().collect();
    if chars.len() <= 8 {
        return "****".to_string();
    }
    let head: String = chars[..4].iter().collect();
    let tail: String = chars[chars.len() - 4..].iter().collect();
    format!("{head}...{tail}")
}

fn json_str(obj: Option<&Value>, key: &str) -> String {
    obj.and_then(|v| v.get(key))
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_default()
}

pub fn parse_claude_settings_json(
    content: &str,
    live_mode_hint: Option<&str>,
) -> Option<DetectedCcTarget> {
    let val: Value = serde_json::from_str(content).ok()?;
    let env = val.get("env");

    let mut base_url = json_str(env, "ANTHROPIC_BASE_URL");
    let auth_token = json_str(env, "ANTHROPIC_AUTH_TOKEN");
    let api_key_env = json_str(env, "ANTHROPIC_API_KEY");

    if base_url.is_empty() && auth_token.is_empty() && api_key_env.is_empty() {
        return None;
    }
    if base_url.is_empty() {
        base_url = "https://api.anthropic.com".to_string();
    }

    let (api_key, auth_mode) = if !auth_token.is_empty() {
        (auth_token, "bearer".to_string())
    } else if !api_key_env.is_empty() {
        (api_key_env, "x-api-key".to_string())
    } else {
        (String::new(), "auto".to_string())
    };

    let model = [
        json_str(env, "ANTHROPIC_MODEL"),
        json_str(Some(&val), "model"),
        json_str(env, "ANTHROPIC_DEFAULT_SONNET_MODEL"),
        json_str(env, "ANTHROPIC_DEFAULT_OPUS_MODEL"),
        json_str(env, "ANTHROPIC_DEFAULT_HAIKU_MODEL"),
    ]
    .into_iter()
    .find(|s| !s.is_empty())
    .unwrap_or_else(|| "claude-sonnet-4-5".to_string());

    let mode = if live_mode_hint == Some("proxy")
        || is_loopback_url(&base_url)
        || api_key == "PROXY_MANAGED"
    {
        "proxy".to_string()
    } else {
        "direct".to_string()
    };

    let has_api_key = !api_key.is_empty();
    let masked_key = mask_secret(&api_key);

    Some(DetectedCcTarget {
        source: "claude".to_string(),
        label: "Claude Code".to_string(),
        mode,
        protocol: "anthropic".to_string(),
        auth_mode,
        base_url,
        model,
        has_api_key,
        masked_key,
        api_key,
    })
}

fn strip_toml_comment(line: &str) -> &str {
    let mut in_double = false;
    let mut in_single = false;
    let mut escape = false;
    for (idx, ch) in line.char_indices() {
        if escape {
            escape = false;
            continue;
        }
        if ch == '\\' && in_double {
            escape = true;
            continue;
        }
        if ch == '"' && !in_single {
            in_double = !in_double;
        } else if ch == '\'' && !in_double {
            in_single = !in_single;
        } else if ch == '#' && !in_double && !in_single {
            return &line[..idx];
        }
    }
    line
}

fn parse_toml_scalar(raw: &str) -> String {
    let t = raw.trim();
    if t.starts_with('"') && t.ends_with('"') && t.len() >= 2 {
        let inner = &t[1..t.len() - 1];
        let mut out = String::with_capacity(inner.len());
        let mut chars = inner.chars();
        while let Some(c) = chars.next() {
            if c == '\\' {
                match chars.next() {
                    Some('"') => out.push('"'),
                    Some('\\') => out.push('\\'),
                    Some('n') => out.push('\n'),
                    Some('r') => out.push('\r'),
                    Some('t') => out.push('\t'),
                    Some(other) => {
                        out.push('\\');
                        out.push(other);
                    }
                    None => out.push('\\'),
                }
            } else {
                out.push(c);
            }
        }
        return out.trim().to_string();
    }
    if t.starts_with('\'') && t.ends_with('\'') && t.len() >= 2 {
        return t[1..t.len() - 1].trim().to_string();
    }
    t.to_string()
}

fn normalize_toml_section_name(raw: &str) -> String {
    raw.split('.')
        .map(|part| parse_toml_scalar(part))
        .collect::<Vec<_>>()
        .join(".")
}

pub fn parse_codex_config(
    toml_text: &str,
    auth_json_text: Option<&str>,
    live_mode_hint: Option<&str>,
) -> Option<DetectedCcTarget> {
    let clean_toml = toml_text.strip_prefix('\u{feff}').unwrap_or(toml_text);
    let mut current_section = String::new();
    let mut top_kv: HashMap<String, String> = HashMap::new();
    let mut sections: HashMap<String, HashMap<String, String>> = HashMap::new();
    let mut provider_order: Vec<String> = Vec::new();

    for raw_line in clean_toml.lines() {
        let line = strip_toml_comment(raw_line).trim();
        if line.is_empty() {
            continue;
        }
        if line.starts_with('[') && line.ends_with(']') && !line.starts_with("[[") {
            let inner = line[1..line.len() - 1].trim();
            current_section = normalize_toml_section_name(inner);
            if current_section.starts_with("model_providers.")
                && !provider_order.contains(&current_section)
            {
                provider_order.push(current_section.clone());
            }
            sections.entry(current_section.clone()).or_default();
            continue;
        }
        if let Some((k_raw, v_raw)) = line.split_once('=') {
            let key = parse_toml_scalar(k_raw);
            let val = parse_toml_scalar(v_raw);
            if current_section.is_empty() {
                top_kv.insert(key, val);
            } else {
                sections
                    .entry(current_section.clone())
                    .or_default()
                    .insert(key, val);
            }
        }
    }

    let auth_val: Option<Value> = auth_json_text.and_then(|s| serde_json::from_str(s).ok());
    let model_provider = top_kv.get("model_provider").cloned().unwrap_or_default();
    let section_key = if !model_provider.is_empty() {
        let candidate = format!("model_providers.{model_provider}");
        if sections.contains_key(&candidate) {
            Some(candidate)
        } else {
            provider_order.first().cloned()
        }
    } else {
        provider_order.first().cloned()
    };

    let sec = section_key.as_ref().and_then(|k| sections.get(k));

    let env_key_name = sec
        .and_then(|s| s.get("env_key"))
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let mut api_key = sec
        .and_then(|s| s.get("experimental_bearer_token"))
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_default();

    if api_key.is_empty() {
        if let Some(ref ek) = env_key_name {
            api_key = json_str(auth_val.as_ref(), ek);
            if api_key.is_empty() {
                if let Ok(v) = std::env::var(ek) {
                    if !v.trim().is_empty() {
                        api_key = v.trim().to_string();
                    }
                }
            }
        }
    }
    if api_key.is_empty() {
        for candidate in ["OPENAI_API_KEY", "api_key", "token"] {
            let v = json_str(auth_val.as_ref(), candidate);
            if !v.is_empty() {
                api_key = v;
                break;
            }
        }
    }

    let mut base_url = sec
        .and_then(|s| s.get("base_url"))
        .or_else(|| top_kv.get("base_url"))
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_default();

    if base_url.is_empty() && !api_key.is_empty() {
        base_url = "https://api.openai.com/v1".to_string();
    }

    if base_url.is_empty() && api_key.is_empty() {
        return None;
    }

    let wire_api = sec
        .and_then(|s| s.get("wire_api"))
        .or_else(|| top_kv.get("wire_api"))
        .map(|s| s.trim().to_ascii_lowercase())
        .unwrap_or_default();

    let protocol = if wire_api == "responses" {
        "openai-responses".to_string()
    } else {
        "openai".to_string()
    };

    let model = top_kv
        .get("model")
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "gpt-4o".to_string());

    let mode = if live_mode_hint == Some("proxy")
        || is_loopback_url(&base_url)
        || api_key == "PROXY_MANAGED"
    {
        "proxy".to_string()
    } else {
        "direct".to_string()
    };

    let has_api_key = !api_key.is_empty();
    let masked_key = mask_secret(&api_key);

    Some(DetectedCcTarget {
        source: "codex".to_string(),
        label: "Codex".to_string(),
        mode,
        protocol,
        auth_mode: "bearer".to_string(),
        base_url,
        model,
        has_api_key,
        masked_key,
        api_key,
    })
}

fn detect_cc_switch_configs_in_home(home: &Path) -> CcSwitchDetectResult {
    let cc_dir = home.join(".cc-switch");
    let cc_switch_installed = cc_dir.is_dir();

    let mut local_proxy_enabled = false;
    if let Ok(settings_raw) = std::fs::read_to_string(cc_dir.join("settings.json")) {
        if let Ok(val) = serde_json::from_str::<Value>(&settings_raw) {
            local_proxy_enabled = val
                .get("enableLocalProxy")
                .and_then(|b| b.as_bool())
                .unwrap_or(false);
        }
    }

    let mut claude_mode_hint: Option<String> = None;
    let mut codex_mode_hint: Option<String> = None;
    if let Ok(live_raw) = std::fs::read_to_string(cc_dir.join("live-state.json")) {
        if let Ok(val) = serde_json::from_str::<Value>(&live_raw) {
            let apps = val.get("apps");
            claude_mode_hint = apps
                .and_then(|a| a.get("claude"))
                .and_then(|c| c.get("mode"))
                .and_then(|m| m.as_str())
                .map(|s| s.to_string());
            codex_mode_hint = apps
                .and_then(|a| a.get("codex"))
                .and_then(|c| c.get("mode"))
                .and_then(|m| m.as_str())
                .map(|s| s.to_string());
        }
    }

    let mut targets = Vec::new();
    if let Ok(claude_raw) = std::fs::read_to_string(home.join(".claude").join("settings.json")) {
        if let Some(target) =
            parse_claude_settings_json(&claude_raw, claude_mode_hint.as_deref())
        {
            targets.push(target);
        }
    }

    if let Ok(codex_toml) = std::fs::read_to_string(home.join(".codex").join("config.toml")) {
        let auth_raw = std::fs::read_to_string(home.join(".codex").join("auth.json")).ok();
        if let Some(target) =
            parse_codex_config(&codex_toml, auth_raw.as_deref(), codex_mode_hint.as_deref())
        {
            targets.push(target);
        }
    } else if let Ok(auth_raw) = std::fs::read_to_string(home.join(".codex").join("auth.json")) {
        if let Some(target) =
            parse_codex_config("", Some(&auth_raw), codex_mode_hint.as_deref())
        {
            targets.push(target);
        }
    }

    CcSwitchDetectResult {
        cc_switch_installed,
        local_proxy_enabled,
        targets,
    }
}

#[tauri::command]
pub fn detect_cc_switch_configs() -> Result<CcSwitchDetectResult, String> {
    let home = user_home_dir().ok_or_else(|| "无法定位用户主目录".to_string())?;
    Ok(detect_cc_switch_configs_in_home(&home))
}

fn resolve_effective_params(
    base_url: &str,
    api_key: &str,
    model: &str,
    protocol: Option<&str>,
    auth_mode: Option<&str>,
    live_source: Option<&str>,
) -> Result<EffectiveParams, String> {
    let ls = live_source.unwrap_or("").trim().to_ascii_lowercase();
    if ls == "claude" || ls == "codex" {
        let detected = detect_cc_switch_configs()?;
        let target = detected
            .targets
            .into_iter()
            .find(|t| t.source == ls)
            .ok_or_else(|| {
                if ls == "claude" {
                    "未检测到本机 Claude Code / CC Switch 配置 (~/.claude/settings.json)".to_string()
                } else {
                    "未检测到本机 Codex / CC Switch 配置 (~/.codex/config.toml)".to_string()
                }
            })?;
        let final_model = if model.trim().is_empty() {
            target.model
        } else {
            model.trim().to_string()
        };
        return Ok(EffectiveParams {
            base_url: target.base_url,
            api_key: target.api_key,
            model: final_model,
            protocol: target.protocol,
            auth_mode: target.auth_mode,
        });
    }

    Ok(EffectiveParams {
        base_url: base_url.to_string(),
        api_key: api_key.to_string(),
        model: model.to_string(),
        protocol: normalize_protocol(protocol),
        auth_mode: normalize_auth_mode(auth_mode),
    })
}

fn emit_event(app: &AppHandle, request_id: &str, kind: &str, text: impl Into<String>) {
    let _ = app.emit(
        "ai-stream",
        AiStreamEvent {
            request_id: request_id.to_string(),
            kind: kind.to_string(),
            text: text.into(),
        },
    );
}

fn emit_meta_event(
    app: &AppHandle,
    request_id: &str,
    model: &str,
    input_tokens: u64,
    output_tokens: u64,
    total_tokens: u64,
) {
    let mut obj = serde_json::Map::new();
    if !model.trim().is_empty() {
        obj.insert("model".to_string(), json!(model.trim()));
    }
    if input_tokens > 0 {
        obj.insert("inputTokens".to_string(), json!(input_tokens));
    }
    if output_tokens > 0 {
        obj.insert("outputTokens".to_string(), json!(output_tokens));
    }
    if total_tokens > 0 {
        obj.insert("totalTokens".to_string(), json!(total_tokens));
    }
    emit_event(app, request_id, "meta", Value::Object(obj).to_string());
}

fn extract_sse_usage(val: &Value, input: &mut u64, output: &mut u64, total: &mut u64) {
    // OpenAI Chat: val.usage.{prompt_tokens, completion_tokens, total_tokens}
    if let Some(u) = val.get("usage") {
        if let Some(p) = u.get("prompt_tokens").and_then(|v| v.as_u64()) {
            *input = p;
        }
        if let Some(c) = u.get("completion_tokens").and_then(|v| v.as_u64()) {
            *output = c;
        }
        if let Some(t) = u.get("total_tokens").and_then(|v| v.as_u64()) {
            *total = t;
        }
        // Anthropic message_delta: val.usage.{input_tokens, output_tokens}
        if let Some(i) = u.get("input_tokens").and_then(|v| v.as_u64()) {
            *input = i;
        }
        if let Some(o) = u.get("output_tokens").and_then(|v| v.as_u64()) {
            *output = o;
        }
    }
    // Anthropic message_start: val.message.usage.{input_tokens, output_tokens}
    if let Some(u) = val.get("message").and_then(|m| m.get("usage")) {
        if let Some(i) = u.get("input_tokens").and_then(|v| v.as_u64()) {
            *input = i;
        }
        if let Some(o) = u.get("output_tokens").and_then(|v| v.as_u64()) {
            if o > 0 {
                *output = o;
            }
        }
    }
    // OpenAI Responses response.completed: val.response.usage.{input_tokens, output_tokens, total_tokens}
    if let Some(u) = val.get("response").and_then(|r| r.get("usage")) {
        if let Some(i) = u.get("input_tokens").and_then(|v| v.as_u64()) {
            *input = i;
        }
        if let Some(o) = u.get("output_tokens").and_then(|v| v.as_u64()) {
            *output = o;
        }
        if let Some(t) = u.get("total_tokens").and_then(|v| v.as_u64()) {
            *total = t;
        }
    }
}

#[tauri::command]
pub async fn ai_chat_stream(
    app: AppHandle,
    state: State<'_, AiStreamState>,
    req: AiStreamRequest,
) -> Result<(), String> {
    let request_id = req.request_id.clone();
    let eff = resolve_effective_params(
        &req.base_url,
        &req.api_key,
        &req.model,
        req.protocol.as_deref(),
        req.auth_mode.as_deref(),
        req.live_source.as_deref(),
    )?;

    let endpoint = normalize_endpoint(&eff.base_url, &eff.protocol);
    let client = build_client(&endpoint, req.proxy_url.as_deref(), 180)?;

    let (tx, mut rx) = watch::channel(false);
    if let Ok(mut guard) = state.cancels.lock() {
        guard.insert(request_id.clone(), tx);
    }

    let app_clone = app.clone();
    tokio::spawn(async move {
        let resolved_model = eff.model.clone();
        emit_meta_event(&app_clone, &request_id, &resolved_model, 0, 0, 0);

        let body = build_request_body(
            &eff.protocol,
            &eff.model,
            &req.messages,
            true,
            req.temperature,
            req.max_tokens,
        );

        let request_builder = apply_auth_headers(
            client.post(&endpoint).json(&body),
            &eff.protocol,
            &eff.auth_mode,
            &eff.api_key,
            &endpoint,
        );

        let resp = tokio::select! {
            _ = rx.changed() => {
                cleanup_cancel(&app_clone, &request_id);
                emit_event(&app_clone, &request_id, "done", "");
                return;
            }
            res = request_builder.send() => res,
        };

        let resp = match resp {
            Ok(r) => r,
            Err(e) => {
                cleanup_cancel(&app_clone, &request_id);
                emit_event(&app_clone, &request_id, "error", format!("请求失败: {e}"));
                return;
            }
        };

        if !resp.status().is_success() {
            let status = resp.status();
            let err_text = resp.text().await.unwrap_or_default();
            let short: String = err_text.chars().take(400).collect();
            cleanup_cancel(&app_clone, &request_id);
            emit_event(
                &app_clone,
                &request_id,
                "error",
                format!("HTTP {status}: {short}"),
            );
            return;
        }

        let mut stream = resp.bytes_stream();
        let mut buf: Vec<u8> = Vec::new();
        let mut saw_sse = false;
        let mut done_sent = false;
        let mut input_tokens: u64 = 0;
        let mut output_tokens: u64 = 0;
        let mut total_tokens: u64 = 0;

        loop {
            let chunk = tokio::select! {
                _ = rx.changed() => {
                    break;
                }
                item = stream.next() => item,
            };

            let Some(chunk_res) = chunk else {
                break;
            };

            match chunk_res {
                Ok(bytes) => {
                    buf.extend_from_slice(&bytes);
                    while let Some(pos) = buf.iter().position(|&b| b == b'\n') {
                        let line_bytes: Vec<u8> = buf.drain(..=pos).collect();
                        let line = String::from_utf8_lossy(&line_bytes);
                        let trimmed = line.trim_end_matches(&['\r', '\n'][..]).trim();
                        if let Some(data) = trimmed.strip_prefix("data:") {
                            saw_sse = true;
                            let payload_trim = data.trim();
                            if payload_trim != "[DONE]" {
                                if let Ok(val) = serde_json::from_str::<Value>(payload_trim) {
                                    extract_sse_usage(
                                        &val,
                                        &mut input_tokens,
                                        &mut output_tokens,
                                        &mut total_tokens,
                                    );
                                }
                            }
                            match parse_sse_payload(data) {
                                SseAction::Done => {
                                    done_sent = true;
                                    break;
                                }
                                SseAction::Error(err_msg) => {
                                    cleanup_cancel(&app_clone, &request_id);
                                    emit_event(&app_clone, &request_id, "error", err_msg);
                                    return;
                                }
                                SseAction::Delta(delta) => {
                                    emit_event(&app_clone, &request_id, "delta", delta);
                                }
                                SseAction::Ignore => {}
                            }
                        }
                    }
                    if done_sent {
                        break;
                    }
                }
                Err(e) => {
                    cleanup_cancel(&app_clone, &request_id);
                    emit_event(&app_clone, &request_id, "error", format!("流读取中断: {e}"));
                    return;
                }
            }
        }

        if !saw_sse && !buf.is_empty() && !*rx.borrow() {
            let raw = String::from_utf8_lossy(&buf);
            if let Ok(val) = serde_json::from_str::<Value>(raw.trim()) {
                extract_sse_usage(
                    &val,
                    &mut input_tokens,
                    &mut output_tokens,
                    &mut total_tokens,
                );
                if let Some(err_msg) = extract_error_message(&val) {
                    cleanup_cancel(&app_clone, &request_id);
                    emit_event(&app_clone, &request_id, "error", err_msg);
                    return;
                }
                if let Some(text) = extract_complete_text(&val) {
                    emit_event(&app_clone, &request_id, "delta", text);
                }
            }
        }

        if total_tokens == 0 && (input_tokens > 0 || output_tokens > 0) {
            total_tokens = input_tokens + output_tokens;
        }
        emit_meta_event(
            &app_clone,
            &request_id,
            &resolved_model,
            input_tokens,
            output_tokens,
            total_tokens,
        );

        cleanup_cancel(&app_clone, &request_id);
        emit_event(&app_clone, &request_id, "done", "");
    });

    Ok(())
}

fn cleanup_cancel(app: &AppHandle, request_id: &str) {
    use tauri::Manager;
    if let Some(st) = app.try_state::<AiStreamState>() {
        if let Ok(mut g) = st.cancels.lock() {
            g.remove(request_id);
        }
    }
}

#[tauri::command]
pub async fn ai_cancel_stream(
    state: State<'_, AiStreamState>,
    request_id: String,
) -> Result<bool, String> {
    if let Ok(mut g) = state.cancels.lock() {
        if let Some(tx) = g.remove(&request_id) {
            let _ = tx.send(true);
            return Ok(true);
        }
    }
    Ok(false)
}

fn parse_sse_complete_text(raw: &str) -> Result<Option<String>, String> {
    let mut acc = String::new();
    let mut saw_data = false;
    for line in raw.lines() {
        let trimmed = line.trim();
        if let Some(data) = trimmed.strip_prefix("data:") {
            saw_data = true;
            match parse_sse_payload(data) {
                SseAction::Delta(d) => acc.push_str(&d),
                SseAction::Error(err) => return Err(err),
                SseAction::Done => break,
                SseAction::Ignore => {}
            }
        }
    }
    if saw_data {
        Ok(if acc.is_empty() { None } else { Some(acc) })
    } else {
        Ok(None)
    }
}

pub fn normalize_speech_endpoint(base_url: &str) -> String {
    let trimmed = base_url.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return "https://api.openai.com/v1/audio/speech".to_string();
    }
    if trimmed.ends_with("/audio/speech") {
        return trimmed.to_string();
    }
    for suffix in ["/chat/completions", "/messages", "/responses"] {
        if let Some(prefix) = trimmed.strip_suffix(suffix) {
            return format!("{prefix}/audio/speech");
        }
    }
    if trimmed.ends_with("/v1")
        || trimmed.ends_with("/v4")
        || trimmed.ends_with("/openai")
        || trimmed.ends_with("/compatible-mode/v1")
    {
        return format!("{trimmed}/audio/speech");
    }
    format!("{trimmed}/v1/audio/speech")
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiSpeechRequest {
    pub base_url: String,
    pub api_key: String,
    pub model: String,
    pub voice: String,
    pub input: String,
    pub speed: Option<f32>,
    pub response_format: Option<String>,
    pub proxy_url: Option<String>,
    pub live_source: Option<String>,
}

#[tauri::command]
pub async fn ai_tts_speech(req: AiSpeechRequest) -> Result<tauri::ipc::Response, String> {
    let input = req.input.trim();
    if input.is_empty() {
        return Err("朗读文本为空".to_string());
    }

    let ls = req
        .live_source
        .as_deref()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    let (base_url, api_key) = if req.base_url.trim().is_empty() && (ls == "claude" || ls == "codex")
    {
        let eff = resolve_effective_params(
            &req.base_url,
            &req.api_key,
            &req.model,
            None,
            None,
            req.live_source.as_deref(),
        )?;
        (eff.base_url, eff.api_key)
    } else {
        (req.base_url.clone(), req.api_key.clone())
    };

    let endpoint = normalize_speech_endpoint(&base_url);
    let client = build_client(&endpoint, req.proxy_url.as_deref(), 45)?;

    let model = if req.model.trim().is_empty() {
        "tts-1"
    } else {
        req.model.trim()
    };
    let voice = if req.voice.trim().is_empty() {
        "alloy"
    } else {
        req.voice.trim()
    };
    let format = match req
        .response_format
        .as_deref()
        .unwrap_or("mp3")
        .trim()
        .to_ascii_lowercase()
        .as_str()
    {
        "wav" => "wav",
        "opus" => "opus",
        _ => "mp3",
    };

    let mut body = json!({
        "model": model,
        "input": input,
        "voice": voice,
        "response_format": format,
    });
    if let Some(speed) = req.speed {
        if speed.is_finite() {
            body["speed"] = json!(speed.clamp(0.25, 4.0));
        }
    }

    let mut builder = client.post(&endpoint).json(&body);
    let key = api_key.trim();
    if !key.is_empty() {
        builder = builder.header("Authorization", format!("Bearer {key}"));
    }

    let resp = builder
        .send()
        .await
        .map_err(|e| format!("TTS 请求失败: {e}"))?;
    let status = resp.status();
    if !status.is_success() {
        let err_text = resp.text().await.unwrap_or_default();
        let short: String = err_text.chars().take(300).collect();
        return Err(format!("TTS HTTP {status}: {short}"));
    }
    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("读取 TTS 音频流失败: {e}"))?;
    if bytes.is_empty() {
        return Err("TTS 返回了空音频数据".to_string());
    }
    Ok(tauri::ipc::Response::new(bytes.to_vec()))
}

#[tauri::command]
pub async fn ai_chat_complete(req: AiCompleteRequest) -> Result<String, String> {
    let eff = resolve_effective_params(
        &req.base_url,
        &req.api_key,
        &req.model,
        req.protocol.as_deref(),
        req.auth_mode.as_deref(),
        req.live_source.as_deref(),
    )?;

    let endpoint = normalize_endpoint(&eff.base_url, &eff.protocol);
    let client = build_client(&endpoint, req.proxy_url.as_deref(), 90)?;

    // 许多第三方 Codex Responses 中转仅实现 stream=true，因此对 openai-responses 统一走 stream=true 并汇聚文本
    let use_stream = eff.protocol == "openai-responses";
    let body = build_request_body(
        &eff.protocol,
        &eff.model,
        &req.messages,
        use_stream,
        req.temperature,
        req.max_tokens,
    );

    let builder = apply_auth_headers(
        client.post(&endpoint).json(&body),
        &eff.protocol,
        &eff.auth_mode,
        &eff.api_key,
        &endpoint,
    );

    let resp = builder
        .send()
        .await
        .map_err(|e| format!("请求失败: {e}"))?;

    let status = resp.status();
    let is_sse_ct = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_ascii_lowercase().contains("text/event-stream"))
        .unwrap_or(false);

    let text = resp
        .text()
        .await
        .map_err(|e| format!("读取响应失败: {e}"))?;

    if !status.is_success() {
        let short: String = text.chars().take(400).collect();
        return Err(format!("HTTP {status}: {short}"));
    }

    let trimmed = text.trim();
    if is_sse_ct
        || trimmed.starts_with("data:")
        || trimmed.starts_with("event:")
        || text.contains("\ndata:")
    {
        if let Some(accumulated) = parse_sse_complete_text(&text)? {
            return Ok(accumulated);
        }
    }

    let val: Value =
        serde_json::from_str(&text).map_err(|e| format!("解析响应 JSON 失败: {e}"))?;
    if let Some(err_msg) = extract_error_message(&val) {
        return Err(err_msg);
    }

    extract_complete_text(&val).ok_or_else(|| "模型返回内容为空".to_string())
}

#[derive(Deserialize)]
pub struct AiListModelsRequest {
    pub base_url: String,
    pub api_key: String,
    pub proxy_url: Option<String>,
    pub protocol: Option<String>,
    pub auth_mode: Option<String>,
    pub live_source: Option<String>,
}

#[derive(Clone, Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DetectedLocalProvider {
    pub id: String,
    pub name: String,
    pub base_url: String,
    pub models: Vec<String>,
}

fn normalize_models_endpoint(base_url: &str, protocol: &str) -> String {
    let trimmed = base_url.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return if protocol == "anthropic" {
            "https://api.anthropic.com/v1/models".to_string()
        } else {
            "https://api.openai.com/v1/models".to_string()
        };
    }
    if trimmed.ends_with("/models") {
        return trimmed.to_string();
    }
    let cleaned = trimmed
        .trim_end_matches("/chat/completions")
        .trim_end_matches("/responses")
        .trim_end_matches("/messages")
        .trim_end_matches('/');
    if cleaned.ends_with("/v1")
        || cleaned.ends_with("/v4")
        || cleaned.ends_with("/openai")
        || cleaned.ends_with("/compatible-mode/v1")
    {
        return format!("{cleaned}/models");
    }
    format!("{cleaned}/v1/models")
}

fn parse_models_response_json(val: &Value) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut seen = std::collections::HashSet::new();

    let push_id = |raw: &str, out: &mut Vec<String>, seen: &mut std::collections::HashSet<String>| {
        let stripped = raw.trim().strip_prefix("models/").unwrap_or(raw.trim());
        if !stripped.is_empty() && seen.insert(stripped.to_string()) {
            out.push(stripped.to_string());
        }
    };

    if let Some(arr) = val.get("data").and_then(|v| v.as_array()) {
        for item in arr {
            if let Some(id) = item.get("id").and_then(|v| v.as_str()) {
                push_id(id, &mut out, &mut seen);
            }
        }
    } else if let Some(arr) = val.get("models").and_then(|v| v.as_array()) {
        for item in arr {
            if let Some(name) = item
                .get("name")
                .or_else(|| item.get("id"))
                .and_then(|v| v.as_str())
            {
                push_id(name, &mut out, &mut seen);
            }
        }
    }

    out.sort();
    out.truncate(150);
    out
}

#[tauri::command]
pub async fn ai_list_models(req: AiListModelsRequest) -> Result<Vec<String>, String> {
    let params = resolve_effective_params(
        &req.base_url,
        &req.api_key,
        "",
        req.protocol.as_deref(),
        req.auth_mode.as_deref(),
        req.live_source.as_deref(),
    )?;
    let endpoint = normalize_models_endpoint(&params.base_url, &params.protocol);
    let client = build_http_client(&endpoint, req.proxy_url.as_deref(), 20)?;
    let mut http_req = client.get(&endpoint);
    if params.protocol == "anthropic" {
        http_req = http_req.header("anthropic-version", "2023-06-01");
        if !params.api_key.is_empty() {
            if params.auth_mode == "bearer" {
                http_req = http_req.bearer_auth(&params.api_key);
            } else {
                http_req = http_req.header("x-api-key", &params.api_key);
            }
        }
    } else if !params.api_key.is_empty() {
        http_req = http_req.bearer_auth(&params.api_key);
    }

    let resp = http_req
        .send()
        .await
        .map_err(|e| format!("拉取模型列表失败: {e}"))?;
    let status = resp.status();
    let text = resp
        .text()
        .await
        .map_err(|e| format!("读取模型响应失败: {e}"))?;
    if !status.is_success() {
        let brief: String = text.chars().take(240).collect();
        return Err(format!("HTTP {status}: {brief}"));
    }
    let val: Value =
        serde_json::from_str(&text).map_err(|e| format!("解析模型 JSON 失败: {e}"))?;
    Ok(parse_models_response_json(&val))
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
async fn probe_local_provider(
    id: &str,
    name: &str,
    base_url: &str,
    probe_url: &str,
) -> Option<DetectedLocalProvider> {
    let client = build_http_client(probe_url, None, 2).ok()?;
    let resp = client.get(probe_url).send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let val: Value = resp.json().await.ok()?;
    let models = parse_models_response_json(&val);
    Some(DetectedLocalProvider {
        id: id.to_string(),
        name: name.to_string(),
        base_url: base_url.to_string(),
        models,
    })
}

#[tauri::command]
pub async fn ai_detect_local_providers() -> Result<Vec<DetectedLocalProvider>, String> {
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        return Ok(Vec::new());
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let (ollama, lmstudio) = tokio::join!(
            probe_local_provider(
                "ollama",
                "Ollama",
                "http://127.0.0.1:11434/v1",
                "http://127.0.0.1:11434/api/tags",
            ),
            probe_local_provider(
                "lmstudio",
                "LM Studio",
                "http://127.0.0.1:1234/v1",
                "http://127.0.0.1:1234/v1/models",
            ),
        );
        let mut found = Vec::new();
        if let Some(p) = ollama {
            found.push(p);
        }
        if let Some(p) = lmstudio {
            found.push(p);
        }
        Ok(found)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn loopback_detection_handles_local_and_remote_hosts() {
        assert!(is_loopback_url("http://127.0.0.1:15721/v1"));
        assert!(is_loopback_url("http://127.0.0.1"));
        assert!(is_loopback_url("http://127.0.1.2:8080/v1"));
        assert!(is_loopback_url("http://localhost:11434/v1"));
        assert!(is_loopback_url("http://[::1]:15721/v1"));
        assert!(is_loopback_url("https://user@LOCALHOST:8443/api"));
        assert!(!is_loopback_url("https://api.deepseek.com"));
        assert!(!is_loopback_url("https://127.example.com/v1"));
        assert!(!is_loopback_url(""));
    }

    #[test]
    fn endpoint_normalization_covers_all_three_protocols() {
        assert_eq!(
            normalize_anthropic_endpoint("https://api.anthropic.com"),
            "https://api.anthropic.com/v1/messages"
        );
        assert_eq!(
            normalize_anthropic_endpoint("https://api.example.com/apps/anthropic"),
            "https://api.example.com/apps/anthropic/v1/messages"
        );
        assert_eq!(
            normalize_anthropic_endpoint("http://127.0.0.1:15721/v1"),
            "http://127.0.0.1:15721/v1/messages"
        );
        assert_eq!(
            normalize_responses_endpoint("https://api.example.com/v1"),
            "https://api.example.com/v1/responses"
        );
        assert_eq!(
            normalize_responses_endpoint("http://127.0.0.1:15721"),
            "http://127.0.0.1:15721/v1/responses"
        );
        assert_eq!(
            normalize_chat_endpoint("https://api.deepseek.com"),
            "https://api.deepseek.com/v1/chat/completions"
        );
    }

    #[test]
    fn speech_endpoint_normalization_handles_compatible_urls() {
        assert_eq!(
            normalize_speech_endpoint(""),
            "https://api.openai.com/v1/audio/speech"
        );
        assert_eq!(
            normalize_speech_endpoint("https://api.siliconflow.cn/v1"),
            "https://api.siliconflow.cn/v1/audio/speech"
        );
        assert_eq!(
            normalize_speech_endpoint("http://127.0.0.1:8880"),
            "http://127.0.0.1:8880/v1/audio/speech"
        );
        assert_eq!(
            normalize_speech_endpoint("http://127.0.0.1:8880/v1/audio/speech"),
            "http://127.0.0.1:8880/v1/audio/speech"
        );
        assert_eq!(
            normalize_speech_endpoint("https://api.example.com/v1/chat/completions"),
            "https://api.example.com/v1/audio/speech"
        );
        assert_eq!(
            normalize_speech_endpoint("https://api.example.com/v1/messages/"),
            "https://api.example.com/v1/audio/speech"
        );
    }

    #[test]
    fn anthropic_body_extracts_system_and_base64_images() {
        let msgs = vec![
            json!({"role": "system", "content": "Be concise."}),
            json!({
                "role": "user",
                "content": [
                    {"type": "text", "text": "Read this"},
                    {"type": "image_url", "image_url": {"url": "data:image/png;base64,QUJD"}}
                ]
            }),
        ];
        let body = build_anthropic_body("claude-sonnet-4-5", &msgs, true, None, None);
        assert_eq!(body["system"], "Be concise.");
        assert_eq!(body["max_tokens"], 4096);
        assert_eq!(body["messages"][0]["role"], "user");
        assert_eq!(body["messages"][0]["content"][1]["type"], "image");
        assert_eq!(body["messages"][0]["content"][1]["source"]["media_type"], "image/png");
        assert_eq!(body["messages"][0]["content"][1]["source"]["data"], "QUJD");
    }

    #[test]
    fn responses_body_skips_temperature_and_small_max_tokens() {
        let msgs = vec![
            json!({"role": "system", "content": "System prompt"}),
            json!({"role": "user", "content": "Hello"}),
        ];
        let body = build_responses_body("gpt-4.1", &msgs, true, Some(64));
        assert_eq!(body["instructions"], "System prompt");
        assert_eq!(body["input"][0]["content"][0]["type"], "input_text");
        assert!(body.get("temperature").is_none());
        assert!(body.get("max_output_tokens").is_none());
    }

    #[test]
    fn sse_and_complete_parsers_handle_all_protocols() {
        assert_eq!(
            parse_sse_payload(r#"{"type":"content_block_delta","delta":{"type":"text_delta","text":"Hi"}}"#),
            SseAction::Delta("Hi".to_string())
        );
        assert_eq!(
            parse_sse_payload(r#"{"type":"message_stop"}"#),
            SseAction::Done
        );
        assert_eq!(
            parse_sse_payload(r#"{"type":"response.output_text.delta","delta":"OK"}"#),
            SseAction::Delta("OK".to_string())
        );
        assert_eq!(
            parse_sse_payload(r#"{"type":"response.completed"}"#),
            SseAction::Done
        );
        assert_eq!(
            parse_sse_payload(r#"{"choices":[{"delta":{"content":"Yo"}}]}"#),
            SseAction::Delta("Yo".to_string())
        );

        let anth_resp = json!({"content":[{"type":"text","text":"OK"}]});
        assert_eq!(extract_complete_text(&anth_resp), Some("OK".to_string()));

        let resp_api = json!({"output":[{"content":[{"type":"output_text","text":"DONE"}]}]});
        assert_eq!(extract_complete_text(&resp_api), Some("DONE".to_string()));

        let sse_body = "event: response.output_text.delta\ndata: {\"type\":\"response.output_text.delta\",\"delta\":\"OK\"}\n\nevent: response.completed\ndata: {\"type\":\"response.completed\"}\n\n";
        assert_eq!(
            parse_sse_complete_text(sse_body).unwrap(),
            Some("OK".to_string())
        );
    }

    #[test]
    fn parse_claude_and_codex_configs() {
        let claude_json = r#"{
            "env": {
                "ANTHROPIC_AUTH_TOKEN": "sk-test-token-123456",
                "ANTHROPIC_BASE_URL": "https://example.com/apps/anthropic",
                "ANTHROPIC_MODEL": "deepseek-chat"
            }
        }"#;
        let claude = parse_claude_settings_json(claude_json, Some("proxy")).unwrap();
        assert_eq!(claude.protocol, "anthropic");
        assert_eq!(claude.auth_mode, "bearer");
        assert_eq!(claude.mode, "proxy");
        assert_eq!(claude.model, "deepseek-chat");
        assert_eq!(claude.masked_key, "sk-t...3456");

        let codex_toml = r#"
model_provider = "custom"
model = "gpt-4.1"

[model_providers.custom]
name = "custom"
wire_api = "responses"
base_url = "https://example.com/v1"
experimental_bearer_token = "PROXY_MANAGED"
"#;
        let codex = parse_codex_config(codex_toml, None, Some("direct")).unwrap();
        assert_eq!(codex.protocol, "openai-responses");
        assert_eq!(codex.mode, "proxy"); // PROXY_MANAGED implies proxy
        assert_eq!(codex.model, "gpt-4.1");
        assert_eq!(codex.masked_key, "PROXY_MANAGED");
    }

    #[test]
    fn extract_sse_usage_handles_all_three_protocols() {
        let (mut i, mut o, mut t) = (0u64, 0u64, 0u64);
        extract_sse_usage(
            &json!({"usage":{"prompt_tokens":120,"completion_tokens":45,"total_tokens":165}}),
            &mut i,
            &mut o,
            &mut t,
        );
        assert_eq!((i, o, t), (120, 45, 165));

        let (mut i2, mut o2, mut t2) = (0u64, 0u64, 0u64);
        extract_sse_usage(
            &json!({"type":"message_start","message":{"usage":{"input_tokens":80,"output_tokens":1}}}),
            &mut i2,
            &mut o2,
            &mut t2,
        );
        extract_sse_usage(
            &json!({"type":"message_delta","usage":{"output_tokens":33}}),
            &mut i2,
            &mut o2,
            &mut t2,
        );
        assert_eq!((i2, o2), (80, 33));

        let (mut i3, mut o3, mut t3) = (0u64, 0u64, 0u64);
        extract_sse_usage(
            &json!({"type":"response.completed","response":{"usage":{"input_tokens":200,"output_tokens":50,"total_tokens":250}}}),
            &mut i3,
            &mut o3,
            &mut t3,
        );
        assert_eq!((i3, o3, t3), (200, 50, 250));
    }

    #[test]
    fn models_endpoint_and_parser_cover_global_and_local_providers() {
        assert_eq!(
            normalize_models_endpoint("https://api.openai.com/v1", "openai"),
            "https://api.openai.com/v1/models"
        );
        assert_eq!(
            normalize_models_endpoint(
                "https://generativelanguage.googleapis.com/v1beta/openai",
                "openai"
            ),
            "https://generativelanguage.googleapis.com/v1beta/openai/models"
        );
        assert_eq!(
            normalize_models_endpoint("https://open.bigmodel.cn/api/paas/v4", "openai"),
            "https://open.bigmodel.cn/api/paas/v4/models"
        );
        assert_eq!(
            normalize_models_endpoint("https://api.anthropic.com", "anthropic"),
            "https://api.anthropic.com/v1/models"
        );
        assert_eq!(
            normalize_models_endpoint("https://api.deepseek.com/chat/completions", "openai"),
            "https://api.deepseek.com/v1/models"
        );

        let openai_val = json!({
            "data": [
                {"id": "models/gemini-2.5-flash"},
                {"id": "gpt-4o-mini"},
                {"id": "gpt-4o-mini"}
            ]
        });
        assert_eq!(
            parse_models_response_json(&openai_val),
            vec!["gemini-2.5-flash", "gpt-4o-mini"]
        );

        let ollama_val = json!({
            "models": [
                {"name": "qwen2.5:7b"},
                {"name": "llama3.2:latest"}
            ]
        });
        assert_eq!(
            parse_models_response_json(&ollama_val),
            vec!["llama3.2:latest", "qwen2.5:7b"]
        );
    }
}
