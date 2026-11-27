use super::*;
const ORIGIN: &str = "https://open.spotify.com";
const PATHFINDER: &str = "https://api-partner.spotify.com/pathfinder/v2/query";
const OPERATIONS: [(&str, &str); 6] = [
    (
        "libraryV3",
        "390c78e5b951029bad359785e69b07b536a509c581cbcd0aded5e5067f187455",
    ),
    (
        "fetchPlaylist",
        "21ea11a6ac75a5f3e01fd365d29c18e0a4a8b7dc09f89bbb5d73910190c6acaf",
    ),
    (
        "fetchLibraryTracks",
        "087278b20b743578a6262c2b0b4bcd20d879c503cc359a2285baf083ef944240",
    ),
    (
        "canvas",
        "575138ab27cd5c1b3e54da54d0a7cc8d85485402de26340c2145f0f6bb5e7a9f",
    ),
    (
        "searchTracks",
        "b02683192a98dde7966b5e6655a79eeb62713eab703eda9902c932818dd52751",
    ),
    (
        "profileAttributes",
        "08ffb4730af3746e04a8301396f20875dbbce10c75243803091a9274eacc8ac0",
    ),
];
const SESSION_WINDOW_LABEL: &str = "spotify-service";
const SESSION_CAPTURE_TIMEOUT: Duration = Duration::from_secs(12);
const CLIENT_TOKEN_GRACE: Duration = Duration::from_secs(1);
const SESSION_RETRY_COOLDOWN: Duration = Duration::from_secs(60);

fn close_session_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window(SESSION_WINDOW_LABEL) {
        let _ = window.close();
    }
}

async fn session_window(app: &tauri::AppHandle, refresh: bool) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(SESSION_WINDOW_LABEL) {
        if refresh {
            window
                .navigate(ORIGIN.parse().unwrap())
                .map_err(|e| e.to_string())?;
        }
        return Ok(());
    }
    let paths = app.state::<crate::DesktopPaths>();
    tauri::WebviewWindowBuilder::new(
        app,
        "spotify-service",
        tauri::WebviewUrl::External(ORIGIN.parse().unwrap()),
    )
    .title("BitChord Spotify service")
    .user_agent(USER_AGENT)
    .visible(false)
    .skip_taskbar(true)
    .additional_browser_args(crate::WEBVIEW_BROWSER_ARGS)
    .data_directory(paths.profile.clone())
    .data_store_identifier(crate::PROFILE_ID)
    .initialization_script(SPOTIFY_HOOK)
    .build()
    .map_err(|e| e.to_string())?;
    Ok(())
}
async fn session(app: &tauri::AppHandle, refresh: bool) -> Result<SpotifySession, String> {
    read_session(app, refresh, None).await
}

async fn read_session(
    app: &tauri::AppHandle,
    refresh: bool,
    rejected: Option<&SpotifySession>,
) -> Result<SpotifySession, String> {
    let service = app.state::<ProviderService>();
    acquire_session(
        &service,
        refresh,
        rejected,
        || session_window(app, refresh || rejected.is_some()),
        || close_session_window(app),
    )
    .await
}

fn usable_session(value: &SpotifySession, rejected: Option<&SpotifySession>) -> bool {
    !value.bearer.is_empty()
        && value.expires > epoch_ms().saturating_add(30_000)
        && !rejected
            .is_some_and(|old| old.bearer == value.bearer && old.client_token == value.client_token)
}

struct CloseSessionWindow<Close: FnOnce()>(Option<Close>);

impl<Close: FnOnce()> Drop for CloseSessionWindow<Close> {
    fn drop(&mut self) {
        if let Some(close) = self.0.take() {
            close();
        }
    }
}

async fn acquire_session<Open, OpenFuture, Close>(
    service: &ProviderService,
    refresh: bool,
    rejected: Option<&SpotifySession>,
    open: Open,
    close: Close,
) -> Result<SpotifySession, String>
where
    Open: FnOnce() -> OpenFuture,
    OpenFuture: std::future::Future<Output = Result<(), String>>,
    Close: FnOnce(),
{
    let (requested_revision, requested_capture) = {
        let cached = service.spotify.lock().map_err(|_| "Spotify is busy")?;
        (cached.token_revision, cached.capture_generation)
    };
    // A cached read must not close the helper while another request is still
    // capturing credentials. Concurrent Canvas/library requests share that capture.
    let _read = service.spotify_read.lock().await;
    // Also clean up if a caller cancels its capture future.
    let _window = CloseSessionWindow(Some(close));
    let result = async {
        let cached = service
            .spotify
            .lock()
            .map_err(|_| "Spotify is busy")?
            .clone();
        if usable_session(&cached, rejected)
            && (!refresh || cached.token_revision != requested_revision)
        {
            return Ok(cached);
        }
        if let Some(failure) = &cached.capture_failure {
            // Waiting callers share the completed attempt's error, including
            // explicit refreshes. New passive reads respect its retry cooldown.
            if cached.capture_generation != requested_capture
                || (!refresh && failure.at.elapsed() < SESSION_RETRY_COOLDOWN)
            {
                return Err(failure.message.clone());
            }
        }
        let revision = cached.token_revision;
        let captured = async {
            open().await?;
            let deadline = tokio::time::Instant::now() + SESSION_CAPTURE_TIMEOUT;
            let mut bearer_seen = None;
            while tokio::time::Instant::now() < deadline {
                let value = service
                    .spotify
                    .lock()
                    .map_err(|_| "Spotify is busy")?
                    .clone();
                if usable_session(&value, rejected)
                    && (!refresh || value.token_revision != revision)
                {
                    // The bearer and client token arrive in separate hook reports.
                    // Give the latter a bounded chance to arrive before closing its page.
                    let since = bearer_seen.get_or_insert_with(tokio::time::Instant::now);
                    if !value.client_token.is_empty() || since.elapsed() >= CLIENT_TOKEN_GRACE {
                        return Ok(value);
                    }
                }
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
            Err(
                "Spotify has not supplied a signed-in session. Open Spotify sign-in and try again."
                    .into(),
            )
        }
        .await;
        if let Ok(mut cached) = service.spotify.lock() {
            cached.capture_generation = cached.capture_generation.wrapping_add(1);
            cached.capture_failure =
                captured
                    .as_ref()
                    .err()
                    .map(|message: &String| SpotifyCaptureFailure {
                        at: Instant::now(),
                        message: message.clone(),
                    });
        }
        captured
    }
    .await;
    // Native API requests use the captured values. They never need the full
    // Spotify page to remain resident, including when capture fails.
    result
}
async fn page_text(client: &reqwest::Client, url: &str) -> Result<String, String> {
    use futures_util::StreamExt;
    let response = client
        .get(url)
        .timeout(Duration::from_secs(15))
        .send()
        .await
        .map_err(|_| "Spotify configuration could not be reached")?;
    if !response.status().is_success() {
        return Err("Spotify configuration is unavailable".into());
    }
    let mut stream = response.bytes_stream();
    let mut bytes = Vec::new();
    while let Some(part) = stream.next().await {
        let part = part.map_err(|_| "Spotify configuration could not be read")?;
        if bytes.len() + part.len() > 8 * 1024 * 1024 {
            return Err("Spotify configuration is too large".into());
        }
        bytes.extend_from_slice(&part);
    }
    String::from_utf8(bytes).map_err(|_| "Spotify configuration is not text".into())
}
async fn hashes(
    app: &tauri::AppHandle,
    backend: &Backend,
    refresh: bool,
) -> HashMap<String, String> {
    let service = app.state::<ProviderService>();
    if !refresh {
        if let Ok(state) = service.spotify.lock() {
            if !state.hashes.is_empty() {
                return state.hashes.clone();
            }
        }
    }
    let mut result: HashMap<_, _> = OPERATIONS
        .iter()
        .map(|(name, hash)| ((*name).into(), (*hash).into()))
        .collect();
    if let Ok(html) = page_text(&backend.client, ORIGIN).await {
        let script = regex::Regex::new(
            r"https://open\.spotifycdn\.com/cdn/build/web-player/web-player\.[0-9a-f]+\.js",
        )
        .unwrap()
        .find(&html)
        .map(|m| m.as_str().to_owned());
        if let Some(script) = script {
            if let Ok(body) = page_text(&backend.client, &script).await {
                for (name, _) in OPERATIONS {
                    let pattern = format!(
                        r#"["']{name}["']\s*,\s*["']query["']\s*,\s*["']([0-9a-f]{{64}})["']"#
                    );
                    if let Ok(pattern) = regex::Regex::new(&pattern) {
                        if let Some(value) = pattern.captures(&body).and_then(|m| m.get(1)) {
                            result.insert(name.into(), value.as_str().into());
                        }
                    }
                }
            }
        }
    }
    if let Ok(mut state) = service.spotify.lock() {
        state.hashes = result.clone();
    }
    result
}
pub async fn query(
    app: &tauri::AppHandle,
    backend: &Backend,
    operation: &str,
    variables: Value,
) -> Result<Value, String> {
    if !OPERATIONS.iter().any(|(name, _)| *name == operation) {
        return Err("Unknown Spotify operation".into());
    }
    if !connected(backend, "spotify") {
        return Err("Connect Spotify in Accounts & Connections".into());
    }
    let credentials = session(app, false).await?;
    query_with_credentials(
        &backend.client,
        PATHFINDER,
        operation,
        &variables,
        credentials,
        |rejected| async move { read_session(app, false, Some(&rejected)).await },
        |refresh| hashes(app, backend, refresh),
    )
    .await
}

async fn query_with_credentials<Refresh, RefreshFuture, Hashes, HashesFuture>(
    client: &reqwest::Client,
    endpoint: &str,
    operation: &str,
    variables: &Value,
    mut credentials: SpotifySession,
    mut refresh_credentials: Refresh,
    mut load_hashes: Hashes,
) -> Result<Value, String>
where
    Refresh: FnMut(SpotifySession) -> RefreshFuture,
    RefreshFuture: std::future::Future<Output = Result<SpotifySession, String>>,
    Hashes: FnMut(bool) -> HashesFuture,
    HashesFuture: std::future::Future<Output = HashMap<String, String>>,
{
    let mut hashes = load_hashes(false).await;
    let mut refreshed_credentials = false;
    let mut refreshed_hashes = false;
    loop {
        let mut request = client
            .post(endpoint)
            .timeout(Duration::from_secs(20))
            .bearer_auth(&credentials.bearer)
            .header("Origin", ORIGIN)
            .header("Referer", format!("{ORIGIN}/"))
            .header("app-platform", "WebPlayer");
        if !credentials.client_token.is_empty() {
            request = request.header("client-token", &credentials.client_token);
        }
        if !credentials.app_version.is_empty() {
            request = request.header("spotify-app-version", &credentials.app_version);
        }
        if !credentials.user_agent.is_empty() {
            request = request.header("User-Agent", &credentials.user_agent);
        }
        let response = request
            .json(&json!({"operationName":operation,"variables":variables,"extensions":{"persistedQuery":{"version":1,"sha256Hash":hashes.get(operation)}}}))
            .send()
            .await
            .map_err(|_| "Spotify could not be reached")?;
        if response.status() == reqwest::StatusCode::UNAUTHORIZED && !refreshed_credentials {
            credentials = refresh_credentials(credentials).await?;
            refreshed_credentials = true;
            continue;
        }
        let value = json_response(response).await?;
        let auth_rejected = value["errors"].as_array().is_some_and(|errors| {
            errors.iter().any(|error| {
                matches!(
                    error["extensions"]["code"].as_str(),
                    Some("UNAUTHENTICATED" | "UNAUTHORIZED")
                )
            })
        });
        if auth_rejected && !refreshed_credentials {
            credentials = refresh_credentials(credentials).await?;
            refreshed_credentials = true;
            continue;
        }
        if auth_rejected {
            return Err(
                "Spotify rejected the refreshed session. Open Spotify sign-in and try again."
                    .into(),
            );
        }
        let errors: Vec<_> = value["errors"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|e| e["message"].as_str())
            .collect();
        if !refreshed_hashes && errors.iter().any(|e| e.contains("PersistedQueryNotFound")) {
            hashes = load_hashes(true).await;
            refreshed_hashes = true;
            continue;
        }
        if !errors.is_empty() && value["data"].is_null() {
            return Err(errors.join("; "));
        }
        return Ok(value);
    }
}
pub async fn auth_state(
    app: &tauri::AppHandle,
    backend: &Backend,
    refresh: bool,
) -> Result<Value, String> {
    let jar = cookies(app, ORIGIN).await?;
    let browser = jar.iter().any(|(name, _)| name == "sp_dc");
    let enabled = connected(backend, "spotify");
    if !browser || !enabled {
        close_session_window(app);
        return Ok(
            json!({"browserSignedIn":browser,"connected":enabled,"signedIn":false,"user":null,"problem":null}),
        );
    }
    match session(app, refresh).await {
        Ok(_) => {
            let profile = query(app, backend, "profileAttributes", json!({}))
                .await
                .ok();
            let name = profile
                .as_ref()
                .and_then(|p| first_text(p, "displayName").or_else(|| first_text(p, "name")));
            let user = name.map(|name| json!({"name":name,"avatarUrl":null}));
            Ok(
                json!({"browserSignedIn":true,"connected":true,"signedIn":true,"user":user,"problem":null}),
            )
        }
        Err(error) => Ok(
            json!({"browserSignedIn":true,"connected":true,"signedIn":false,"user":null,"problem":error}),
        ),
    }
}

#[cfg(test)]
#[path = "spotify_tests.rs"]
mod tests;
