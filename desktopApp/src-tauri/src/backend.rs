use axum::{
    body::Body,
    extract::{Path, State},
    http::{HeaderMap, Method, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
    Router,
};
use base64::Engine;
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::HashMap,
    fs,
    path::PathBuf,
    sync::{Arc, Mutex},
    time::Duration,
};
use tauri::Manager;

pub(crate) const MAX_MEDIA_ENTRIES: usize = 512;

pub(crate) struct MediaRegistry {
    entries: HashMap<String, Media>,
    order: std::collections::VecDeque<String>,
    max_entries: usize,
}

impl Default for MediaRegistry {
    fn default() -> Self {
        Self::with_capacity(MAX_MEDIA_ENTRIES)
    }
}

impl MediaRegistry {
    pub(crate) fn with_capacity(max_entries: usize) -> Self {
        Self {
            entries: HashMap::new(),
            order: std::collections::VecDeque::new(),
            max_entries: max_entries.max(1),
        }
    }

    fn touch(&mut self, id: &str) {
        if let Some(pos) = self.order.iter().position(|existing| existing == id) {
            self.order.remove(pos);
        }
        self.order.push_back(id.to_string());
    }

    pub(crate) fn get(&mut self, id: &str) -> Option<Media> {
        let entry = self.entries.get(id).cloned()?;
        self.touch(id);
        Some(entry)
    }

    pub(crate) fn find_id<F>(&mut self, matcher: F) -> Option<String>
    where
        F: Fn(&Media) -> bool,
    {
        let id = self
            .entries
            .iter()
            .find(|(_, item)| matcher(item))
            .map(|(id, _)| id.clone())?;
        self.touch(&id);
        Some(id)
    }

    pub(crate) fn insert(&mut self, entry: Media) -> String {
        while self.entries.len() >= self.max_entries {
            let Some(oldest) = self.order.pop_front() else {
                break;
            };
            self.entries.remove(&oldest);
        }
        let id = uuid::Uuid::new_v4().to_string();
        self.entries.insert(id.clone(), entry);
        self.order.push_back(id.clone());
        id
    }

    #[cfg(test)]
    pub(crate) fn find_or_insert<F>(&mut self, matcher: F, create: impl FnOnce() -> Media) -> String
    where
        F: Fn(&Media) -> bool,
    {
        if let Some(id) = self.find_id(matcher) {
            return id;
        }
        self.insert(create())
    }

    #[cfg(test)]
    pub(crate) fn len(&self) -> usize {
        self.entries.len()
    }
}

#[derive(Clone)]
pub struct Backend {
    pub(crate) client: reqwest::Client,
    pub(crate) media: Arc<Mutex<MediaRegistry>>,
    pub(crate) store: Arc<Mutex<HashMap<String, Value>>>,
    pub(crate) path: PathBuf,
    pub(crate) port: u16,
}

#[derive(Clone)]
pub(crate) struct Media {
    pub(crate) url: String,
    pub(crate) headers: HashMap<String, String>,
    pub(crate) file: Option<PathBuf>,
    pub(crate) mime: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpRequest {
    pub(crate) url: String,
    pub(crate) method: Option<String>,
    #[serde(default)]
    pub(crate) headers: HashMap<String, String>,
    pub(crate) body: Option<String>,
    pub(crate) body_encoding: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpResponse {
    status: u16,
    url: String,
    headers: HashMap<String, String>,
    body: String,
    body_encoding: &'static str,
}

fn web_url(value: &str) -> Result<url::Url, String> {
    let url = url::Url::parse(value).map_err(|_| "Invalid web address")?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none() {
        return Err("Only HTTP and HTTPS addresses are supported".into());
    }
    Ok(url)
}

fn main_only(window: &tauri::WebviewWindow) -> Result<(), String> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("Unavailable outside the player".into())
    }
}

fn legacy_data_dirs(app: &tauri::AppHandle) -> Result<Vec<PathBuf>, Box<dyn std::error::Error>> {
    let local = app.path().local_data_dir()?;
    Ok(vec![
        local.join("Jed556").join("BitChord Desktop"),
        app.path().app_local_data_dir()?,
        local.join("BitChord"),
    ])
}

pub fn resolve_app_data_dir(app: &tauri::AppHandle) -> Result<PathBuf, Box<dyn std::error::Error>> {
    let target = app
        .path()
        .local_data_dir()?
        .join("Jed556")
        .join("BitChord");
    Ok(crate::storage::prepare_data_dir(
        &target,
        &legacy_data_dirs(app)?,
        std::env::args().any(|arg| arg == "--smoke-test"),
    )?)
}

pub fn install(app: &tauri::AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let data = resolve_app_data_dir(app)?;
    let path = data.join(crate::settings::FILE_NAME);
    let store = crate::settings::load(&data).map_err(std::io::Error::other)?;
    let secured = data.join(".legacy-credentials-secured");
    if !secured.exists() {
        crate::settings::secure_legacy_copies(&data).map_err(std::io::Error::other)?;
        if data.join(".migration-complete").exists() {
            for legacy in legacy_data_dirs(app)? {
                let legacy = if std::env::args().any(|arg| arg == "--smoke-test") {
                    legacy.join("smoke-test")
                } else {
                    legacy
                };
                crate::settings::secure_legacy_copies(&legacy).map_err(std::io::Error::other)?;
            }
        }
        fs::write(secured, b"1")?;
    }
    let listener = std::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0))?;
    let port = listener.local_addr()?.port();
    listener.set_nonblocking(true)?;
    let backend = Backend {
        client: reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(20))
            .pool_max_idle_per_host(6)
            .pool_idle_timeout(Duration::from_secs(15))
            .redirect(reqwest::redirect::Policy::limited(8))
            .user_agent(crate::providers::USER_AGENT)
            .build()?,
        media: Arc::new(Mutex::new(MediaRegistry::default())),
        store: Arc::new(Mutex::new(store)),
        path,
        port,
    };
    app.manage(backend.clone());
    let audio = app.state::<crate::audio::AudioOutput>().inner().clone();
    tauri::async_runtime::spawn(async move {
        if let Ok(listener) = tokio::net::TcpListener::from_std(listener) {
            let router = Router::new()
                .route("/media/{id}", get(proxy).head(proxy).options(preflight))
                .route("/art/{id}", get(art).options(preflight))
                .with_state(backend)
                .merge(crate::audio::worker_route(audio));
            let _ = axum::serve(listener, router).await;
        }
    });
    Ok(())
}

async fn preflight() -> Response {
    (
        [
            ("access-control-allow-origin", "*"),
            ("access-control-allow-methods", "GET, HEAD, OPTIONS"),
            ("access-control-allow-headers", "Range, Content-Type"),
            ("access-control-max-age", "600"),
        ],
        "",
    )
        .into_response()
}

/// Query ranges slice the resource before an HTTP Range header is applied.
/// Forward the header once, against the original YouTube file.
fn media_source_url(value: &str, has_range_header: bool) -> url::Url {
    let mut url = url::Url::parse(value).expect("registered media URL");
    if has_range_header
        && url
            .host_str()
            .is_some_and(|h| h.ends_with(".googlevideo.com"))
    {
        let pairs: Vec<(String, String)> = url
            .query_pairs()
            .filter(|(key, _)| key != "range")
            .map(|(k, v)| (k.into_owned(), v.into_owned()))
            .collect();
        url.query_pairs_mut().clear().extend_pairs(pairs);
    }
    url
}

async fn proxy(
    State(backend): State<Backend>,
    Path(id): Path<String>,
    method: Method,
    incoming: HeaderMap,
) -> Response {
    let media = match backend.media.lock() {
        Ok(mut items) => items.get(&id),
        Err(_) => None,
    };
    let Some(media) = media else {
        return StatusCode::NOT_FOUND.into_response();
    };
    if let Some(path) = media.file {
        return local_file(
            path,
            media.mime.as_deref().unwrap_or("application/octet-stream"),
            method,
            incoming,
        )
        .await;
    }
    if media.mime.as_deref() == Some("image") {
        return match crate::system::cached_image(&backend, &media.url).await {
            Ok((bytes, mime)) => (
                [
                    ("content-type", mime),
                    ("access-control-allow-origin", "*"),
                    ("cache-control", "private, max-age=120"),
                ],
                bytes,
            )
                .into_response(),
            Err(_) => StatusCode::NOT_FOUND.into_response(),
        };
    }
    let source_url = media_source_url(&media.url, incoming.contains_key("range"));
    let mut request = backend.client.request(
        if method == Method::HEAD {
            reqwest::Method::HEAD
        } else {
            reqwest::Method::GET
        },
        source_url,
    );
    for (key, value) in &media.headers {
        request = request.header(key, value);
    }
    if let Some(range) = incoming.get("range") {
        request = request.header("range", range);
    }
    let response = match request.send().await {
        Ok(response) => response,
        Err(_) => {
            return (
                StatusCode::BAD_GATEWAY,
                "The audio source could not be reached",
            )
                .into_response()
        }
    };
    let status = response.status();
    let final_url = response.url().as_str().to_owned();
    let mut builder = Response::builder()
        .status(status)
        .header("access-control-allow-origin", "*")
        .header("access-control-expose-headers", "*")
        .header("x-bitchord-source-url", final_url);
    for key in [
        "content-type",
        "content-length",
        "content-range",
        "accept-ranges",
        "cache-control",
        "etag",
        "last-modified",
    ] {
        if let Some(value) = response.headers().get(key) {
            builder = builder.header(key, value);
        }
    }
    let body = Body::from_stream(
        response
            .bytes_stream()
            .map(|r| r.map_err(std::io::Error::other)),
    );
    builder
        .body(body)
        .unwrap_or_else(|_| StatusCode::BAD_GATEWAY.into_response())
}

#[tauri::command]
pub async fn desktop_stream_size(
    window: tauri::WebviewWindow,
    backend: tauri::State<'_, Backend>,
    url: String,
    headers: HashMap<String, String>,
) -> Result<Option<u64>, String> {
    main_only(&window)?;
    let url = web_url(&url)?;
    Ok(probe_stream_size(&backend.client, url, headers).await)
}

async fn probe_stream_size(
    client: &reqwest::Client,
    url: url::Url,
    headers: HashMap<String, String>,
) -> Option<u64> {
    let mut request = client.get(url).timeout(Duration::from_secs(4));
    for (name, value) in headers {
        request = request.header(name, value);
    }
    let response = request
        .header(reqwest::header::RANGE, "bytes=0-0")
        .send()
        .await
        .ok()?;
    // Dropping the response closes it without consuming the body, even if Range was ignored.
    stream_size_from_headers(response.status().as_u16(), response.headers())
}

fn stream_size_from_headers(status: u16, headers: &reqwest::header::HeaderMap) -> Option<u64> {
    let value = match status {
        206 => headers
            .get(reqwest::header::CONTENT_RANGE)?
            .to_str()
            .ok()?
            .rsplit('/')
            .next()?
            .trim(),
        200 => headers
            .get(reqwest::header::CONTENT_LENGTH)?
            .to_str()
            .ok()?
            .trim(),
        _ => return None,
    };
    value.parse::<u64>().ok().filter(|bytes| *bytes > 0)
}

#[cfg(test)]
mod stream_size_tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    #[test]
    fn reads_total_length_and_treats_missing_or_invalid_lengths_as_unknown() {
        let mut headers = reqwest::header::HeaderMap::new();
        headers.insert("content-range", "bytes 0-0/12000000".parse().unwrap());
        headers.insert("content-length", "1".parse().unwrap());
        assert_eq!(stream_size_from_headers(206, &headers), Some(12_000_000));
        headers.insert("content-length", "12000000".parse().unwrap());
        assert_eq!(stream_size_from_headers(200, &headers), Some(12_000_000));
        assert_eq!(stream_size_from_headers(403, &headers), None);
        headers.insert("content-range", "bytes 0-0/*".parse().unwrap());
        assert_eq!(stream_size_from_headers(206, &headers), None);
        headers.clear();
        assert_eq!(stream_size_from_headers(200, &headers), None);
    }

    #[tokio::test]
    async fn returns_after_headers_when_a_server_ignores_range_without_reading_the_body() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut request = vec![0; 4096];
            let length = stream.read(&mut request).await.unwrap();
            let text = String::from_utf8_lossy(&request[..length]).to_lowercase();
            assert!(text.contains("range: bytes=0-0"));
            assert!(text.contains("x-stream-key: test"));
            stream
                .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 12000000\r\n\r\n")
                .await
                .unwrap();
            // No body is ever sent: a client that consumes it cannot finish.
            tokio::time::sleep(Duration::from_secs(10)).await;
        });
        let result = tokio::time::timeout(
            Duration::from_secs(2),
            probe_stream_size(
                &reqwest::Client::new(),
                url::Url::parse(&format!("http://{address}/song")).unwrap(),
                HashMap::from([("X-Stream-Key".into(), "test".into())]),
            ),
        )
        .await
        .unwrap();
        assert_eq!(result, Some(12_000_000));
        server.abort();
    }

    #[tokio::test]
    async fn a_stalled_server_is_unknown_after_the_probe_deadline() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let (_stream, _) = listener.accept().await.unwrap();
            tokio::time::sleep(Duration::from_secs(10)).await;
        });
        let result = tokio::time::timeout(
            Duration::from_secs(6),
            probe_stream_size(
                &reqwest::Client::new(),
                url::Url::parse(&format!("http://{address}/song")).unwrap(),
                HashMap::new(),
            ),
        )
        .await
        .unwrap();
        assert_eq!(result, None);
        server.abort();
    }
}

#[tauri::command]
pub async fn desktop_http(
    window: tauri::WebviewWindow,
    backend: tauri::State<'_, Backend>,
    request: HttpRequest,
) -> Result<HttpResponse, String> {
    main_only(&window)?;
    perform_http(&backend, request).await
}
pub(crate) async fn perform_http(
    backend: &Backend,
    request: HttpRequest,
) -> Result<HttpResponse, String> {
    let url = web_url(&request.url)?;
    let method = request
        .method
        .unwrap_or_else(|| "GET".into())
        .parse::<reqwest::Method>()
        .map_err(|_| "Invalid HTTP method")?;
    if !matches!(
        method,
        reqwest::Method::GET
            | reqwest::Method::POST
            | reqwest::Method::HEAD
            | reqwest::Method::PUT
            | reqwest::Method::DELETE
            | reqwest::Method::PATCH
    ) {
        return Err("Unsupported HTTP method".into());
    }
    let mut call = backend
        .client
        .request(method, url)
        .timeout(Duration::from_secs(45));
    for (key, value) in request.headers {
        call = call.header(&key, &value);
    }
    if let Some(body) = request.body {
        call = if request.body_encoding.as_deref() == Some("base64") {
            call.body(
                base64::engine::general_purpose::STANDARD
                    .decode(body)
                    .map_err(|_| "Invalid encoded request")?,
            )
        } else {
            call.body(body)
        };
    }
    let response = call.send().await.map_err(|e| {
        if e.is_timeout() {
            "The source timed out".to_owned()
        } else {
            "The source request failed".to_owned()
        }
    })?;
    let status = response.status().as_u16();
    let url = response.url().to_string();
    let headers: HashMap<_, _> = response
        .headers()
        .iter()
        .filter_map(|(k, v)| v.to_str().ok().map(|v| (k.to_string(), v.to_string())))
        .collect();
    let mut bytes = Vec::new();
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|_| "Could not read the source response")?;
        if bytes.len() + chunk.len() > 8 * 1024 * 1024 {
            return Err("The source response exceeds 8 MB".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    let textual = headers.get("content-type").is_none_or(|t| {
        let lower = t.to_ascii_lowercase();
        ["text", "json", "javascript", "xml"]
            .iter()
            .any(|s| lower.contains(s))
    });
    let (body, body_encoding) = if textual {
        (
            String::from_utf8(bytes).map_err(|_| "The source response is not valid UTF-8")?,
            "text",
        )
    } else {
        (
            base64::engine::general_purpose::STANDARD.encode(bytes),
            "base64",
        )
    };
    Ok(HttpResponse {
        status,
        url,
        headers,
        body,
        body_encoding,
    })
}

#[tauri::command]
pub async fn desktop_media_url(
    window: tauri::WebviewWindow,
    backend: tauri::State<'_, Backend>,
    url: String,
    headers: Option<HashMap<String, String>>,
) -> Result<String, String> {
    main_only(&window)?;
    web_url(&url)?;
    let mut media = backend
        .media
        .lock()
        .map_err(|_| "The media registry is unavailable")?;
    let headers = headers.unwrap_or_default();
    let id = media
        .find_id(|m| m.url == url && m.headers == headers)
        .unwrap_or_else(|| {
            media.insert(Media {
                url,
                headers,
                file: None,
                mime: None,
            })
        });
    Ok(format!("http://127.0.0.1:{}/media/{id}", backend.port))
}

#[tauri::command]
pub async fn desktop_store_get(
    window: tauri::WebviewWindow,
    backend: tauri::State<'_, Backend>,
    key: String,
) -> Result<Value, String> {
    main_only(&window)?;
    if ![
        "sources",
        "quality",
        "playback",
        "history",
        "local_library",
        "statistics",
        "preferences",
        "onboarding",
        "renderer",
    ]
    .contains(&key.as_str())
    {
        return Err("Unknown settings section".into());
    }
    Ok(backend
        .store
        .lock()
        .map_err(|_| "Settings are unavailable")?
        .get(&key)
        .cloned()
        .unwrap_or(Value::Null))
}

#[tauri::command]
pub async fn desktop_store_put(
    window: tauri::WebviewWindow,
    backend: tauri::State<'_, Backend>,
    key: String,
    value: Value,
) -> Result<(), String> {
    main_only(&window)?;
    if ![
        "sources",
        "quality",
        "downloads",
        "equalizer",
        "playback",
        "history",
        "local_library",
        "statistics",
        "preferences",
        "onboarding",
        "renderer",
    ]
    .contains(&key.as_str())
    {
        return Err("Unknown settings section".into());
    }
    let mut store = backend
        .store
        .lock()
        .map_err(|_| "Settings are unavailable")?;
    let mut next = store.clone();
    next.insert(key, value);
    crate::settings::save(&backend.path, &next)?;
    *store = next;
    Ok(())
}

#[tauri::command]
pub async fn desktop_window(window: tauri::WebviewWindow, action: String) -> Result<(), String> {
    main_only(&window)?;
    match action.as_str() {
        "minimize" => {
            let backend = window.state::<Backend>();
            let minimize_to_tray = backend
                .preference("minimizeToTray")
                .as_bool()
                .unwrap_or(false);
            let tray_enabled = backend
                .preference("trayIconEnabled")
                .as_bool()
                .unwrap_or(true);
            let res = if minimize_to_tray && tray_enabled {
                window.hide()
            } else {
                window.minimize()
            };
            if res.is_ok() {
                crate::memory::set_window_low_memory(&window, true);
            }
            res
        }
        "maximize" => {
            if window.is_maximized().unwrap_or(false) {
                window.unmaximize()
            } else {
                window.maximize()
            }
        }
        "close" => window.close(),
        "drag" => window.start_dragging(),
        _ => return Err("Unknown window action".into()),
    }
    .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn legacy_data_migrates_to_new_app_data_target() {
        let temp_dir = std::env::temp_dir().join(format!("bitchord_test_migrate_{}", uuid::Uuid::new_v4()));
        let legacy = temp_dir.join("legacy");
        let target = temp_dir.join("target");
        fs::create_dir_all(legacy.join("downloads")).unwrap();
        fs::write(legacy.join("desktop-state.json"), b"{\"preferences\":{\"theme\":\"dark\"}}").unwrap();
        fs::write(legacy.join("media-library.json"), b"{\"local\":[]}").unwrap();
        fs::write(legacy.join("downloads/sample.flac"), b"mock-flac-data").unwrap();

        fs::create_dir_all(&target).unwrap();
        crate::storage::prepare_data_dir(&target, &[legacy], false).unwrap();

        assert_eq!(
            fs::read(target.join("desktop-state.json")).unwrap(),
            b"{\"preferences\":{\"theme\":\"dark\"}}"
        );
        assert_eq!(
            fs::read(target.join("media-library.json")).unwrap(),
            b"{\"local\":[]}"
        );
        assert_eq!(
            fs::read(target.join("downloads/sample.flac")).unwrap(),
            b"mock-flac-data"
        );

        let _ = fs::remove_dir_all(&temp_dir);
    }
    #[test]
    fn source_urls_reject_non_web_schemes() {
        assert!(web_url("https://example.com/manifest.json").is_ok());
        for invalid in [
            "file:///C:/private.txt",
            "javascript:alert(1)",
            "http:",
            "data:text/plain,test",
        ] {
            assert!(web_url(invalid).is_err());
        }
    }
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AudioProbe {
    codec: Option<String>,
    sample_rate_hz: Option<u32>,
    bit_depth: Option<u8>,
    channels: Option<u8>,
    duration_sec: Option<f64>,
    verified: bool,
}

fn probe_bytes(bytes: &[u8]) -> AudioProbe {
    let offset = if bytes.starts_with(b"ID3") && bytes.len() >= 10 {
        10 + (((bytes[6] as usize & 127) << 21)
            | ((bytes[7] as usize & 127) << 14)
            | ((bytes[8] as usize & 127) << 7)
            | (bytes[9] as usize & 127))
    } else {
        0
    };
    let bytes = bytes.get(offset..).unwrap_or_default();
    if bytes.starts_with(b"fLaC") && bytes.len() >= 42 && bytes[4] & 127 == 0 && bytes[7] == 34 {
        let packed = u64::from_be_bytes(bytes[18..26].try_into().unwrap());
        let rate = ((packed >> 44) & 0xfffff) as u32;
        let depth = (((packed >> 36) & 31) + 1) as u8;
        let channels = (((packed >> 41) & 7) + 1) as u8;
        let samples = packed & 0xfffffffff;
        if rate > 0 && (4..=32).contains(&depth) {
            return AudioProbe {
                codec: Some("flac".into()),
                sample_rate_hz: Some(rate),
                bit_depth: Some(depth),
                channels: Some(channels),
                duration_sec: if samples > 0 {
                    Some(samples as f64 / rate as f64)
                } else {
                    None
                },
                verified: true,
            };
        }
    }
    if bytes.len() >= 44 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WAVE" {
        let mut offset = 12;
        while offset + 24 <= bytes.len() {
            let length =
                u32::from_le_bytes(bytes[offset + 4..offset + 8].try_into().unwrap()) as usize;
            if &bytes[offset..offset + 4] == b"fmt " && length >= 16 {
                let format = u16::from_le_bytes(bytes[offset + 8..offset + 10].try_into().unwrap());
                if matches!(format, 1 | 3) {
                    return AudioProbe {
                        codec: Some(if format == 1 { "pcm" } else { "pcm_float" }.into()),
                        channels: Some(u16::from_le_bytes(
                            bytes[offset + 10..offset + 12].try_into().unwrap(),
                        ) as u8),
                        sample_rate_hz: Some(u32::from_le_bytes(
                            bytes[offset + 12..offset + 16].try_into().unwrap(),
                        )),
                        bit_depth: Some(u16::from_le_bytes(
                            bytes[offset + 22..offset + 24].try_into().unwrap(),
                        ) as u8),
                        verified: true,
                        ..Default::default()
                    };
                }
            }
            offset = match offset.checked_add(8 + length + length % 2) {
                Some(next) => next,
                None => break,
            };
        }
    }
    if bytes.len() >= 4
        && bytes[0] == 255
        && bytes[1] & 224 == 224
        && bytes[1] & 6 != 0
        && bytes[1] & 24 != 8
    {
        return AudioProbe {
            codec: Some("mp3".into()),
            verified: true,
            ..Default::default()
        };
    }
    AudioProbe::default()
}

#[tauri::command]
pub async fn desktop_probe(
    window: tauri::WebviewWindow,
    backend: tauri::State<'_, Backend>,
    url: String,
    headers: Option<HashMap<String, String>>,
) -> Result<AudioProbe, String> {
    main_only(&window)?;
    web_url(&url)?;
    let mut request = backend
        .client
        .get(url)
        .header("range", "bytes=0-65535")
        .timeout(Duration::from_secs(15));
    for (key, value) in headers.unwrap_or_default() {
        request = request.header(key, value);
    }
    let response = request
        .send()
        .await
        .map_err(|_| "Could not inspect the audio source")?;
    if !response.status().is_success() {
        return Err(format!(
            "Audio inspection returned HTTP {}",
            response.status()
        ));
    }
    let mut stream = response.bytes_stream();
    let mut bytes = Vec::new();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|_| "Could not inspect the audio header")?;
        let count = chunk.len().min(65536 - bytes.len());
        bytes.extend_from_slice(&chunk[..count]);
        if bytes.len() >= 65536 {
            break;
        }
    }
    Ok(probe_bytes(&bytes))
}

#[cfg(test)]
mod audio_tests {
    use super::*;
    #[test]
    fn flac_metadata_is_read_from_the_stream_header() {
        let mut bytes = vec![0; 42];
        bytes[..4].copy_from_slice(b"fLaC");
        bytes[4] = 128;
        bytes[7] = 34;
        let packed = (96000u64 << 44) | (1u64 << 41) | (23u64 << 36) | 192000;
        bytes[18..26].copy_from_slice(&packed.to_be_bytes());
        let probe = probe_bytes(&bytes);
        assert!(probe.verified);
        assert_eq!(probe.codec.as_deref(), Some("flac"));
        assert_eq!(probe.sample_rate_hz, Some(96000));
        assert_eq!(probe.bit_depth, Some(24));
        assert_eq!(probe.channels, Some(2));
        assert_eq!(probe.duration_sec, Some(2.0));
    }
    #[test]
    fn arbitrary_bytes_do_not_get_a_lossless_label() {
        assert!(!probe_bytes(b"not audio, despite a source quality label").verified);
        assert!(!probe_bytes(b"fLaC").verified);
    }
}

// Range support is needed for seeking and the audio analyzer. Paths only come
// from the native catalog; the URL contains an unguessable registry token.
fn byte_range(value: &str, size: u64) -> Option<(u64, u64)> {
    let range = value.strip_prefix("bytes=")?;
    if range.contains(',') || size == 0 {
        return None;
    }
    let (start, end) = range.split_once('-')?;
    if start.is_empty() {
        let suffix = end.parse::<u64>().ok()?;
        if suffix == 0 {
            return None;
        }
        return Some((size.saturating_sub(suffix), size - 1));
    }
    let start = start.parse::<u64>().ok()?;
    let end = if end.is_empty() {
        size - 1
    } else {
        end.parse::<u64>().ok()?.min(size - 1)
    };
    (start <= end && start < size).then_some((start, end))
}
async fn local_file(path: PathBuf, mime: &str, method: Method, incoming: HeaderMap) -> Response {
    use tokio::io::{AsyncReadExt, AsyncSeekExt};
    let Ok(mut file) = tokio::fs::File::open(path).await else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let Ok(stat) = file.metadata().await else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let size = stat.len();
    let mut status = StatusCode::OK;
    let mut start = 0;
    let mut length = size;
    let mut builder = Response::builder()
        .header("access-control-allow-origin", "*")
        .header("access-control-expose-headers", "*")
        .header("content-type", mime)
        .header("accept-ranges", "bytes")
        .header("cache-control", "no-store");
    if let Some(range) = incoming.get("range").and_then(|v| v.to_str().ok()) {
        let Some((a, b)) = byte_range(range, size) else {
            return Response::builder()
                .status(416)
                .header("access-control-allow-origin", "*")
                .header("content-range", format!("bytes */{size}"))
                .body(Body::empty())
                .unwrap();
        };
        start = a;
        length = b - a + 1;
        status = StatusCode::PARTIAL_CONTENT;
        builder = builder.header("content-range", format!("bytes {a}-{b}/{size}"));
    }
    if start > 0 && file.seek(std::io::SeekFrom::Start(start)).await.is_err() {
        return StatusCode::INTERNAL_SERVER_ERROR.into_response();
    }
    let body = if method == Method::HEAD {
        Body::empty()
    } else {
        Body::from_stream(futures_util::stream::try_unfold(
            file.take(length),
            |mut reader| async move {
                let mut bytes = vec![0; 65536];
                let n = reader.read(&mut bytes).await?;
                if n == 0 {
                    Ok::<_, std::io::Error>(None)
                } else {
                    bytes.truncate(n);
                    Ok(Some((bytes, reader)))
                }
            },
        ))
    };
    builder
        .status(status)
        .header("content-length", length)
        .body(body)
        .unwrap()
}
async fn art(State(backend): State<Backend>, Path(id): Path<String>) -> Response {
    if uuid::Uuid::parse_str(&id).is_err() {
        return StatusCode::NOT_FOUND.into_response();
    }
    let Some(root) = backend.path.parent() else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let Ok(bytes) = tokio::fs::read(root.join("artwork").join(id)).await else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let Some(mime) = crate::library::image_mime(&bytes) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    (
        [
            ("content-type", mime),
            ("access-control-allow-origin", "*"),
            ("cache-control", "private, max-age=86400"),
        ],
        bytes,
    )
        .into_response()
}
#[cfg(test)]
mod range_tests {
    use super::*;
    #[test]
    fn seeking_and_invalid_ranges() {
        assert_eq!(byte_range("bytes=20-39", 100), Some((20, 39)));
        assert_eq!(byte_range("bytes=-12", 100), Some((88, 99)));
        assert_eq!(byte_range("bytes=50-", 100), Some((50, 99)));
        for r in ["bytes=100-", "bytes=3-1", "bytes=0-2,4-6", "bytes=-0"] {
            assert_eq!(byte_range(r, 100), None);
        }
    }
}

impl Backend {
    pub(crate) fn preference(&self, key: &str) -> Value {
        self.store
            .lock()
            .ok()
            .and_then(|s| s.get("preferences").and_then(|v| v.get(key)).cloned())
            .unwrap_or(Value::Null)
    }
}

#[cfg(test)]
mod media_range_tests {
    use super::media_source_url;
    #[test]
    fn youtube_http_ranges_address_the_original_file() {
        let url = media_source_url("https://rr1.googlevideo.com/videoplayback?itag=251&clen=3305176&range=0-1023&sig=test&range=1024-2047", true);
        assert!(!url.query_pairs().any(|(key, _)| key == "range"));
        assert_eq!(
            url.query_pairs().find(|(key, _)| key == "clen").unwrap().1,
            "3305176"
        );
        assert_eq!(
            url.query_pairs().find(|(key, _)| key == "sig").unwrap().1,
            "test"
        );
    }
    #[test]
    fn query_only_ranges_and_other_providers_are_preserved() {
        let source = "https://rr1.googlevideo.com/videoplayback?range=0-1023&itag=140";
        assert_eq!(media_source_url(source, false).as_str(), source);
        let addon = "https://music.example/audio?range=custom&signature=test";
        assert_eq!(media_source_url(addon, true).as_str(), addon);
    }
}

#[cfg(test)]
mod media_registry_tests {
    use super::*;

    fn media_entry(url: &str) -> Media {
        Media {
            url: url.into(),
            headers: HashMap::new(),
            file: None,
            mime: None,
        }
    }

    #[test]
    fn evicts_least_recently_used_media_entries_at_capacity() {
        let mut registry = MediaRegistry::with_capacity(2);
        let id1 = registry.find_or_insert(|m| m.url == "https://a", || media_entry("https://a"));
        let id2 = registry.find_or_insert(|m| m.url == "https://b", || media_entry("https://b"));
        assert_eq!(registry.len(), 2);

        // Touch id1 so id2 becomes the oldest entry.
        assert!(registry.get(&id1).is_some());

        let id3 = registry.find_or_insert(|m| m.url == "https://c", || media_entry("https://c"));
        assert_eq!(registry.len(), 2);
        assert!(registry.get(&id1).is_some());
        assert!(registry.get(&id3).is_some());
        assert!(registry.get(&id2).is_none());
    }

    #[test]
    fn reuses_existing_matching_entry_without_creating_duplicate() {
        let mut registry = MediaRegistry::with_capacity(2);
        let first = registry.find_or_insert(|m| m.url == "https://a", || media_entry("https://a"));
        let second =
            registry.find_or_insert(|m| m.url == "https://a", || media_entry("https://a"));
        assert_eq!(first, second);
        assert_eq!(registry.len(), 1);
    }
}

#[cfg(test)]
mod http_tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    #[tokio::test]
    async fn perform_http_forwards_custom_headers_and_decodes_case_insensitive_json() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut request = vec![0; 4096];
            let length = stream.read(&mut request).await.unwrap();
            let text = String::from_utf8_lossy(&request[..length]).to_lowercase();
            assert!(text.contains("user-agent: bitchord/v1.10"));
            assert!(text.contains("accept: application/json"));
            stream
                .write_all(
                    b"HTTP/1.1 200 OK\r\nContent-Type: Application/JSON\r\nContent-Length: 13\r\n\r\n{\"ok\":true}\r\n",
                )
                .await
                .unwrap();
        });
        let backend = Backend {
            client: reqwest::Client::builder()
                .user_agent(crate::providers::USER_AGENT)
                .build()
                .unwrap(),
            media: Arc::new(Mutex::new(MediaRegistry::default())),
            store: Arc::new(Mutex::new(HashMap::new())),
            path: PathBuf::from("settings.json"),
            port: 0,
        };
        let response = perform_http(
            &backend,
            HttpRequest {
                url: format!("http://{address}/manifest.json"),
                method: Some("GET".into()),
                headers: HashMap::from([
                    ("Accept".into(), "application/json".into()),
                    ("User-Agent".into(), "BitChord/v1.10".into()),
                ]),
                body: None,
                body_encoding: None,
            },
        )
        .await
        .unwrap();
        assert_eq!(response.status, 200);
        assert_eq!(response.body_encoding, "text");
        assert!(response.body.contains("{\"ok\":true}"));
        server.await.unwrap();
    }
}
