//! Provider credentials stay in this process and the app-owned webview profile.
mod spotify;
mod youtube;
use crate::backend::Backend;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::Manager;

pub const SPOTIFY_HOOK: &str = include_str!("spotify-hook.js");
pub const USER_AGENT: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";
#[derive(Clone, Default)]
pub struct SpotifySession {
    bearer: String,
    client_token: String,
    app_version: String,
    user_agent: String,
    expires: u64,
    token_revision: u64,
    bearer_source: Option<String>,
    capture_generation: u64,
    capture_failure: Option<SpotifyCaptureFailure>,
    hashes: HashMap<String, String>,
}
#[derive(Clone)]
struct SpotifyCaptureFailure {
    at: Instant,
    message: String,
}
#[derive(Clone, Default)]
pub struct YouTubeSession {
    pub state: Option<(Instant, Value)>,
    pub client_version: Option<String>,
    pub visitor_data: Option<String>,
    pub profile_restored: bool,
    pub generation: u64,
}
#[derive(Default)]
pub struct ProviderService {
    spotify: Mutex<SpotifySession>,
    spotify_read: tokio::sync::Mutex<()>,
    youtube: Mutex<YouTubeSession>,
    youtube_read: tokio::sync::Mutex<()>,
}
pub fn invalidate_youtube_cache(app: &tauri::AppHandle) {
    if let Ok(mut yt) = app.state::<ProviderService>().youtube.lock() {
        yt.state = None;
        yt.generation = yt.generation.wrapping_add(1);
    }
}
pub fn epoch_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
pub fn connected(backend: &Backend, provider: &str) -> bool {
    backend
        .store
        .lock()
        .ok()
        .and_then(|s| {
            s.get("connections")
                .and_then(|v| v.get(provider))
                .and_then(Value::as_bool)
        })
        .unwrap_or(provider == "youtube")
}
pub fn save_connection(backend: &Backend, provider: &str, value: Value) -> Result<(), String> {
    let mut store = backend
        .store
        .lock()
        .map_err(|_| "Account settings are busy")?;
    let mut next = store.clone();
    let connections = next.entry("connections".into()).or_insert(json!({}));
    connections[provider] = value;
    crate::settings::save(&backend.path, &next)?;
    *store = next;
    Ok(())
}
pub async fn cookies(app: &tauri::AppHandle, url: &str) -> Result<Vec<(String, String)>, String> {
    let view = app
        .get_webview_window("main")
        .ok_or("Player window is unavailable")?;
    let url = url::Url::parse(url).map_err(|_| "Invalid provider address")?;
    tauri::async_runtime::spawn_blocking(move || {
        view.cookies_for_url(url)
            .map(|items| {
                items
                    .into_iter()
                    .map(|c| (c.name().into(), c.value().into()))
                    .collect()
            })
            .map_err(|_| "Could not read this app's sign-in profile".to_owned())
    })
    .await
    .map_err(|e| e.to_string())?
}
pub async fn json_response(response: reqwest::Response) -> Result<Value, String> {
    use futures_util::StreamExt;
    let status = response.status();
    let mut bytes = Vec::new();
    let mut parts = response.bytes_stream();
    while let Some(part) = parts.next().await {
        let part = part.map_err(|_| "The provider response could not be read")?;
        if bytes.len() + part.len() > 8 * 1024 * 1024 {
            return Err("Provider response exceeds 8 MB".into());
        }
        bytes.extend_from_slice(&part);
    }
    if !status.is_success() {
        let detail = serde_json::from_slice::<Value>(&bytes).ok().and_then(|v| {
            v.pointer("/error/message")
                .and_then(Value::as_str)
                .map(str::to_owned)
        });
        return Err(match detail {
            Some(msg) if !msg.is_empty() => format!("HTTP {}: {msg}", status.as_u16()),
            _ => format!("The provider returned HTTP {status}"),
        });
    }
    serde_json::from_slice(&bytes).map_err(|_| "The provider did not return JSON".into())
}
pub fn nodes<'a>(value: &'a Value, key: &str, out: &mut Vec<&'a Value>) {
    match value {
        Value::Object(items) => {
            for (k, v) in items {
                if k == key {
                    out.push(v);
                } else {
                    nodes(v, key, out);
                }
            }
        }
        Value::Array(items) => {
            for item in items {
                nodes(item, key, out);
            }
        }
        _ => {}
    }
}
pub fn text(value: &Value) -> String {
    if let Some(s) = value.as_str() {
        return s.into();
    }
    if let Some(s) = value["simpleText"].as_str() {
        return s.into();
    }
    value["runs"]
        .as_array()
        .map(|runs| runs.iter().filter_map(|r| r["text"].as_str()).collect())
        .unwrap_or_default()
}
pub fn first_text(value: &Value, key: &str) -> Option<String> {
    let mut found = Vec::new();
    nodes(value, key, &mut found);
    found.iter().map(|v| text(v)).find(|v| !v.is_empty())
}

#[tauri::command]
pub async fn desktop_provider_state(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    provider: String,
    refresh: Option<bool>,
) -> Result<Value, String> {
    super::verify_main(&window)?;
    let backend = app.state::<Backend>().inner().clone();
    match provider.as_str() {
        "youtube" => {
            // Only the completed YouTube redirect can finish this sign-in attempt.
            // Capture its window before the account read so an earlier background
            // refresh cannot close a sign-in window that opened while it was pending.
            let signin = app.get_webview_window("signin").filter(|window| {
                window.url().is_ok_and(|url| {
                    url.scheme() == "https"
                        && matches!(
                            url.host_str(),
                            Some("music.youtube.com" | "www.youtube.com")
                        )
                })
            });
            let state = youtube::auth_state(&app, &backend, refresh.unwrap_or(false)).await?;
            if state["signedIn"] == true && state["active"].is_object() {
                if let Some(signin) = signin {
                    // The shared sign-in window may have moved to another account
                    // flow while YouTube was verifying the stored session.
                    if signin.url().is_ok_and(|url| {
                        url.scheme() == "https"
                            && matches!(
                                url.host_str(),
                                Some("music.youtube.com" | "www.youtube.com")
                            )
                    }) && signin.close().is_ok()
                    {
                        let _ = window.set_focus();
                    }
                }
            }
            Ok(state)
        }
        "spotify" => spotify::auth_state(&app, &backend, refresh.unwrap_or(false)).await,
        _ => Err("Unknown provider".into()),
    }
}
#[tauri::command]
pub async fn desktop_provider_connected(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    provider: String,
    connected: bool,
) -> Result<Value, String> {
    super::verify_main(&window)?;
    if !["youtube", "spotify"].contains(&provider.as_str()) {
        return Err("Unknown provider".into());
    }
    let backend = app.state::<Backend>().inner().clone();
    save_connection(&backend, &provider, json!(connected))?;
    if provider == "youtube" {
        youtube::auth_state(&app, &backend, true).await
    } else {
        spotify::auth_state(&app, &backend, false).await
    }
}
#[tauri::command]
pub async fn desktop_youtube_fetch(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    mut request: crate::backend::HttpRequest,
    auth: Option<bool>,
) -> Result<crate::backend::HttpResponse, String> {
    super::verify_main(&window)?;
    let backend = app.state::<Backend>().inner().clone();
    youtube::prepare_request(&app, &backend, &mut request, auth.unwrap_or(false)).await?;
    crate::backend::perform_http(&backend, request).await
}
#[tauri::command]
pub async fn desktop_youtube_channel(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    channel_id: String,
) -> Result<Value, String> {
    super::verify_main(&window)?;
    let backend = app.state::<Backend>().inner().clone();
    let state = youtube::auth_state(&app, &backend, false).await?;
    let exists = state["accounts"]
        .as_array()
        .into_iter()
        .flatten()
        .flat_map(|a| a["channels"].as_array().into_iter().flatten())
        .any(|c| c["id"] == channel_id);
    if !exists {
        return Err("The selected YouTube channel is no longer available".into());
    }
    save_connection(&backend, "youtubeChannel", json!(channel_id))?;
    invalidate_youtube_cache(&app);
    youtube::auth_state(&app, &backend, true).await
}
#[tauri::command]
pub async fn desktop_spotify_query(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    operation: String,
    variables: Value,
) -> Result<Value, String> {
    super::verify_main(&window)?;
    let backend = app.state::<Backend>().inner().clone();
    spotify::query(&app, &backend, &operation, variables).await
}
#[tauri::command]
pub fn desktop_provider_token(
    window: tauri::WebviewWindow,
    service: tauri::State<'_, ProviderService>,
    payload: Value,
) -> Result<(), String> {
    let label = window.label();
    if label != "signin" && label != "spotify-service" && !label.starts_with("popup-") {
        return Err("Token responses require a provider window".into());
    }
    let url = window.url().map_err(|_| "Provider window is unavailable")?;
    if url.scheme() != "https" || url.host_str() != Some("open.spotify.com") {
        return Err("Token responses require Spotify's own origin".into());
    }
    let mut session = service.spotify.lock().map_err(|_| "Spotify is busy")?;
    if let Some(token) = payload["accessToken"]
        .as_str()
        .filter(|s| s.len() >= 10 && s.len() < 8192)
    {
        if payload["isAnonymous"] != true {
            session.bearer = token.into();
            session.expires = payload["accessTokenExpirationTimestampMs"]
                .as_u64()
                .unwrap_or(epoch_ms() + 1800000)
                .min(epoch_ms() + 86400000);
            session.token_revision = session.token_revision.wrapping_add(1);
            session.bearer_source = payload["captureSource"]
                .as_str()
                .filter(|source| {
                    matches!(*source, "bootstrap" | "request" | "response" | "storage")
                })
                .map(str::to_owned);
        }
    }
    if let Some(token) = payload["clientToken"]
        .as_str()
        .filter(|s| s.len() >= 10 && s.len() < 8192)
    {
        session.client_token = token.into();
    }
    if let Some(version) = payload["appVersion"].as_str().filter(|s| s.len() < 128) {
        session.app_version = version.into();
    }
    if let Some(ua) = payload["userAgent"]
        .as_str()
        .filter(|s| s.len() < 1024 && !s.contains(['\r', '\n']))
    {
        session.user_agent = ua.into();
    }
    if !session.bearer.is_empty() && session.expires > epoch_ms().saturating_add(30_000) {
        session.capture_failure = None;
    }
    Ok(())
}

/// Native integration check. Report only health/lifecycle metadata, never credentials.
pub async fn spotify_session_diagnostics(app: &tauri::AppHandle) -> Value {
    let started = Instant::now();
    let backend = app.state::<Backend>().inner().clone();
    let probe = async {
        let mut last = Value::Null;
        for _ in 0..10 {
            if let Some(window) = app.get_webview_window("spotify-service") {
                let (send, mut receive) = tokio::sync::mpsc::channel(1);
                let script = r#"(() => {
                  let data = null;
                  const text = document.getElementById('session')?.textContent?.trim();
                  try { data = JSON.parse(text); } catch { try { data = JSON.parse(atob(text)); } catch {} }
                  const hook = window.__bitChordTokenHook;
                  if (!window.__bitChordIpcProbe && typeof window.__TAURI_INTERNALS__?.invoke === 'function') {
                    window.__bitChordIpcProbe = { pending: true };
                    // Empty payload: any returned error cannot contain captured tokens.
                    void window.__TAURI_INTERNALS__.invoke('desktop_provider_token', { payload: {} })
                      .then(() => { window.__bitChordIpcProbe = { ok: true }; },
                        error => { window.__bitChordIpcProbe = { ok: false, error: String(error) }; });
                  }
                  return { host: location.hostname, hookVersion: hook?.version ?? 0,
                    bridgeReady: typeof window.__TAURI_INTERNALS__?.invoke === 'function',
                    hasSessionScript: !!text, hasBootstrapBearer: typeof data?.accessToken === 'string',
                    anonymous: data?.isAnonymous ?? null, reports: hook?.reports ?? 0,
                    lastError: hook?.lastError ?? null, ipc: window.__bitChordIpcProbe ?? null };
                })()"#;
                if window
                    .as_ref()
                    .eval_with_callback(script, move |value| {
                        let _ = send.try_send(value);
                    })
                    .is_ok()
                {
                    if let Ok(Some(value)) =
                        tokio::time::timeout(Duration::from_millis(400), receive.recv()).await
                    {
                        if let Ok(value) = serde_json::from_str(&value) {
                            last = value;
                        }
                    }
                }
            }
            tokio::time::sleep(Duration::from_millis(250)).await;
        }
        last
    };
    let (state, probe) = tokio::join!(spotify::auth_state(app, &backend, false), probe);
    let mut report = match state {
        Ok(value) => json!({
            "connected": value["connected"],
            "browserSignedIn": value["browserSignedIn"],
            "signedIn": value["signedIn"],
            "hasUserProfile": value["user"].is_object(),
            "problem": value["problem"],
        }),
        Err(error) => json!({"signedIn":false,"problem":error}),
    };
    report["probe"] = probe;
    tokio::time::sleep(Duration::from_millis(200)).await;
    report["helperClosed"] = json!(app.get_webview_window("spotify-service").is_none());
    let service = app.state::<ProviderService>();
    if let Ok(cached) = service.spotify.lock() {
        report["captureSource"] = json!(cached.bearer_source);
        report["captureAttempts"] = json!(cached.capture_generation);
    }
    report["elapsedMs"] = json!(started.elapsed().as_millis() as u64);
    report
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn account_text_is_not_a_credential_export() {
        let data =
            json!({"nested":{"accountName":{"runs":[{"text":"Music "},{"text":"Account"}]}}});
        assert_eq!(
            first_text(&data, "accountName"),
            Some("Music Account".into())
        );
    }
}
