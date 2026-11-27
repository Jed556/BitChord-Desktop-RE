use super::*;
use crate::backend::HttpRequest;
use sha1::{Digest, Sha1};

const ORIGIN: &str = "https://music.youtube.com";
const WEB_ORIGIN: &str = "https://www.youtube.com";
const FALLBACK_CLIENT_VERSION: &str = "1.20251006.03.00";
const MAX_LOGINS: usize = 10;
const IDENTITY_HEADERS: &[&str] = &[
    "authorization",
    "cookie",
    "x-goog-authuser",
    "x-goog-pageid",
    "x-origin",
    "origin",
    "referer",
];

pub fn authorization_for(secret: &str, timestamp: u64, origin: &str) -> String {
    let digest = Sha1::digest(format!("{timestamp} {secret} {origin}").as_bytes());
    format!("SAPISIDHASH {timestamp}_{digest:x}")
}

#[cfg(test)]
pub fn authorization(secret: &str, timestamp: u64) -> String {
    authorization_for(secret, timestamp, ORIGIN)
}

fn strip_headers(headers: &mut HashMap<String, String>, names: &[&str]) {
    headers.retain(|k, _| !names.iter().any(|n| k.eq_ignore_ascii_case(n)));
}

fn find_sapisid(jar: &[(String, String)]) -> Option<&str> {
    jar.iter()
        .find(|(key, _)| key == "SAPISID")
        .or_else(|| {
            jar.iter()
                .find(|(key, _)| key == "__Secure-3PAPISID" || key == "__Secure-1PAPISID")
        })
        .map(|(_, v)| v.as_str())
}

async fn identity_headers(
    app: &tauri::AppHandle,
    backend: &Backend,
    identity: &str,
    sign_origin: &str,
) -> Result<HashMap<String, String>, String> {
    if !connected(backend, "youtube") {
        return Err("Connect YouTube Music in Accounts & Connections".into());
    }
    let mut jar = cookies(app, sign_origin).await?;
    if find_sapisid(&jar).is_none() && sign_origin != ORIGIN {
        let music_jar = cookies(app, ORIGIN).await?;
        for (k, v) in music_jar {
            if !jar.iter().any(|(ek, _)| ek == &k) {
                jar.push((k, v));
            }
        }
    }
    let secret = find_sapisid(&jar).ok_or("Sign in to YouTube Music in this app")?;
    let (user, page) = identity.split_once(':').unwrap_or(("0", "own"));
    let mut headers = HashMap::from([
        (
            "Authorization".into(),
            authorization_for(secret, epoch_ms() / 1000, sign_origin),
        ),
        (
            "Cookie".into(),
            jar.iter()
                .map(|(k, v)| format!("{k}={v}"))
                .collect::<Vec<_>>()
                .join("; "),
        ),
        ("X-Goog-AuthUser".into(), user.into()),
        ("X-Origin".into(), sign_origin.into()),
        ("Origin".into(), sign_origin.into()),
        ("Referer".into(), format!("{sign_origin}/")),
    ]);
    if page != "own" && !page.is_empty() {
        headers.insert("X-Goog-PageId".into(), page.into());
    }
    Ok(headers)
}

pub async fn prepare_request(
    app: &tauri::AppHandle,
    backend: &Backend,
    request: &mut HttpRequest,
    auth: bool,
) -> Result<(), String> {
    let url = url::Url::parse(&request.url).map_err(|_| "Invalid YouTube address")?;
    if !matches!(url.scheme(), "https" | "http") {
        return Err("YouTube requires HTTP".into());
    }
    let allowed = matches!(
        url.host_str(),
        Some("www.youtube.com" | "music.youtube.com" | "youtube.com" | "youtubei.googleapis.com")
    );
    let stats = matches!(
        url.host_str(),
        Some("s.youtube.com" | "music.youtube.com" | "www.youtube.com")
    ) && matches!(
        url.path(),
        "/api/stats/playback" | "/api/stats/watchtime" | "/api/stats/atr"
    ) && request
        .method
        .as_deref()
        .unwrap_or("GET")
        .eq_ignore_ascii_case("GET");
    if auth && (url.scheme() != "https" || !(allowed || stats)) {
        return Err("YouTube account headers are restricted to YouTube endpoints".into());
    }
    if let Some(ua) = request
        .headers
        .iter()
        .find(|(k, _)| k.eq_ignore_ascii_case("user-agent"))
        .map(|(_, v)| v.clone())
    {
        strip_headers(&mut request.headers, &["user-agent"]);
        request.headers.insert("User-Agent".into(), ua);
    }
    strip_headers(&mut request.headers, IDENTITY_HEADERS);
    let sign_origin = if stats || url.host_str() == Some("music.youtube.com") {
        ORIGIN
    } else {
        WEB_ORIGIN
    };
    if allowed || stats {
        request.headers.insert("Origin".into(), sign_origin.into());
        request
            .headers
            .insert("Referer".into(), format!("{sign_origin}/"));
        if url.path().starts_with("/youtubei/") || stats {
            request
                .headers
                .insert("X-Origin".into(), sign_origin.into());
        }
    }
    if auth {
        let needs_init = app
            .state::<ProviderService>()
            .youtube
            .lock()
            .ok()
            .is_some_and(|yt| yt.visitor_data.is_none() && yt.state.is_none());
        if needs_init {
            let _ = auth_state(app, backend, false).await;
        }
        let selected = backend
            .store
            .lock()
            .ok()
            .and_then(|s| {
                s.get("connections")
                    .and_then(|c| c["youtubeChannel"].as_str())
                    .map(str::to_owned)
            })
            .unwrap_or_else(|| "0:own".into());
        request
            .headers
            .extend(identity_headers(app, backend, &selected, sign_origin).await?);
        let (visitor_data, client_version) = app
            .state::<ProviderService>()
            .youtube
            .lock()
            .ok()
            .map(|yt| (yt.visitor_data.clone(), yt.client_version.clone()))
            .unwrap_or((None, None));
        if let Some(vd) = visitor_data {
            strip_headers(&mut request.headers, &["x-goog-visitor-id"]);
            request
                .headers
                .insert("X-Goog-Visitor-Id".into(), vd.clone());
            if url.path().starts_with("/youtubei/")
                && request.body_encoding.as_deref() != Some("base64")
            {
                if let Some(body) = request.body.as_ref() {
                    if let Ok(mut payload) = serde_json::from_str::<Value>(body) {
                        if let Some(client) = payload
                            .pointer_mut("/context/client")
                            .and_then(Value::as_object_mut)
                        {
                            client.insert("visitorData".into(), json!(vd));
                            if client.get("clientName").and_then(Value::as_str) == Some("WEB_REMIX")
                            {
                                if let Some(cv) = client_version.as_ref() {
                                    client.insert("clientVersion".into(), json!(cv));
                                    strip_headers(
                                        &mut request.headers,
                                        &["x-youtube-client-version"],
                                    );
                                    request
                                        .headers
                                        .insert("X-Youtube-Client-Version".into(), cv.clone());
                                }
                            }
                            if let Ok(updated) = serde_json::to_string(&payload) {
                                request.body = Some(updated);
                            }
                        }
                    }
                }
            }
        }
        if stats {
            if let Some(cv) = client_version.as_ref() {
                if url.query_pairs().any(|(k, v)| k == "c" && v == "WEB_REMIX")
                    && !url.path().ends_with("/atr")
                {
                    let pairs: Vec<(String, String)> = url
                        .query_pairs()
                        .map(|(k, v)| {
                            if k == "cver" {
                                (k.into_owned(), cv.clone())
                            } else {
                                (k.into_owned(), v.into_owned())
                            }
                        })
                        .collect();
                    let mut updated = url.clone();
                    updated.query_pairs_mut().clear().extend_pairs(pairs);
                    request.url = updated.to_string();
                }
            }
        }
    }
    Ok(())
}

fn signed_out(browser: bool, enabled: bool, problem: Option<String>) -> Value {
    json!({"browserSignedIn":browser,"connected":enabled,"signedIn":false,"accounts":[],"active":null,"problem":problem})
}

async fn music_api(
    app: &tauri::AppHandle,
    backend: &Backend,
    version: &str,
    visitor_data: Option<&str>,
    endpoint: &str,
    identity: &str,
) -> Result<Value, String> {
    let headers = identity_headers(app, backend, identity, ORIGIN).await?;
    let mut request = backend
        .client
        .post(format!("{ORIGIN}/youtubei/v1/{endpoint}?prettyPrint=false"))
        .timeout(Duration::from_secs(12))
        .header("X-Youtube-Client-Name", "67")
        .header("X-Youtube-Client-Version", version);
    if let Some(vd) = visitor_data {
        request = request.header("X-Goog-Visitor-Id", vd);
    }
    for (k, v) in headers {
        request = request.header(k, v);
    }
    let mut client = json!({
        "clientName": "WEB_REMIX",
        "clientVersion": version,
        "hl": "en",
        "gl": "US"
    });
    if let Some(vd) = visitor_data {
        client["visitorData"] = json!(vd);
    }
    json_response(
        request
            .json(&json!({"context":{"client":client,"user":{}}}))
            .send()
            .await
            .map_err(|_| "YouTube Music could not be reached")?,
    )
    .await
}

fn picture(value: &Value) -> Option<String> {
    let mut nodes_out = Vec::new();
    nodes(value, "thumbnails", &mut nodes_out);
    nodes_out
        .into_iter()
        .flat_map(|v| v.as_array().into_iter().flatten())
        .filter(|v| v["url"].as_str().is_some())
        .max_by_key(|v| v["width"].as_u64().unwrap_or(0))
        .and_then(|v| v["url"].as_str())
        .map(str::to_owned)
}

fn find_string(value: &Value, key: &str) -> Option<String> {
    let mut values = Vec::new();
    nodes(value, key, &mut values);
    values
        .into_iter()
        .find_map(|v| v.as_str().map(str::to_owned))
}

async fn read_account(
    app: &tauri::AppHandle,
    backend: &Backend,
    version: &str,
    visitor_data: Option<&str>,
    user: usize,
) -> Result<Option<Value>, String> {
    let auth_user = user.to_string();
    let menu = music_api(
        app,
        backend,
        version,
        visitor_data,
        "account/account_menu",
        &format!("{user}:own"),
    )
    .await?;
    let mut headers = Vec::new();
    nodes(&menu, "activeAccountHeaderRenderer", &mut headers);
    let Some(header) = headers.first().copied() else {
        return Ok(None);
    };
    let name = text(&header["accountName"]);
    if name.is_empty() {
        return Ok(None);
    }
    let email = text(&header["email"]);
    let avatar = picture(header);
    let mut channels = Vec::new();
    if let Ok(list) = music_api(
        app,
        backend,
        version,
        visitor_data,
        "account/accounts_list",
        &format!("{user}:own"),
    )
    .await
    {
        let mut items = Vec::new();
        nodes(&list, "accountItem", &mut items);
        for item in items {
            let name = text(&item["accountName"]);
            if name.is_empty() {
                continue;
            }
            let page = find_string(item, "pageId");
            let id = format!("{user}:{}", page.as_deref().unwrap_or("own"));
            if channels.iter().any(|c: &Value| c["id"] == id) {
                continue;
            }
            channels.push(json!({
                "id": id,
                "name": name,
                "handle": first_text(item, "channelHandle").or_else(|| first_text(item, "accountByline")),
                "avatarUrl": picture(item),
                "brand": page.is_some(),
                "selectedOnWeb": item["isSelected"].as_bool() == Some(true),
            }));
        }
    }
    if channels.is_empty() {
        channels.push(json!({
            "id": format!("{user}:own"),
            "name": name,
            "handle": if email.is_empty() { Value::Null } else { json!(email) },
            "avatarUrl": avatar,
            "brand": false,
            "selectedOnWeb": true,
        }));
    }
    Ok(Some(json!({
        "authUser": auth_user,
        "name": name,
        "email": if email.is_empty() { Value::Null } else { json!(email) },
        "avatarUrl": avatar,
        "channels": channels,
    })))
}

fn choose_active_channel(
    accounts: &[Value],
    chosen: Option<&str>,
    web_index: Option<&str>,
) -> Option<Value> {
    if let Some(target) = chosen {
        for account in accounts {
            for channel in account["channels"].as_array().into_iter().flatten() {
                if channel["id"].as_str() == Some(target) {
                    let mut item = channel.clone();
                    if let Some(obj) = item.as_object_mut() {
                        obj.remove("selectedOnWeb");
                        obj.insert("authUser".into(), account["authUser"].clone());
                    }
                    return Some(item);
                }
            }
        }
    }
    let preferred = web_index
        .and_then(|idx| {
            accounts
                .iter()
                .find(|a| a["authUser"].as_str() == Some(idx))
        })
        .or_else(|| accounts.first())?;
    let channels = preferred["channels"].as_array()?;
    let channel = channels
        .iter()
        .find(|c| c["selectedOnWeb"].as_bool() == Some(true))
        .or_else(|| channels.first())?;
    let mut item = channel.clone();
    if let Some(obj) = item.as_object_mut() {
        obj.remove("selectedOnWeb");
        obj.insert("authUser".into(), preferred["authUser"].clone());
    }
    Some(item)
}

/// Native HTTP reads cookies but cannot run Google's browser session refresh.
/// Refresh a refused session in the manual sign-in profile, then release the webview.
async fn restore_profile(app: &tauri::AppHandle) -> Result<(), String> {
    let paths = app.state::<crate::DesktopPaths>();
    let (loaded, mut ready) = tokio::sync::mpsc::channel(1);
    let window = tauri::WebviewWindowBuilder::new(
        app,
        "youtube-session-restore",
        tauri::WebviewUrl::External(
            "https://accounts.google.com/ServiceLogin?ltmpl=music&service=youtube&passive=true&continue=https%3A%2F%2Fmusic.youtube.com%2F"
                .parse()
                .unwrap(),
        ),
    )
    .title("BitChord YouTube session")
    .visible(false)
    .skip_taskbar(true)
    .user_agent(USER_AGENT)
    .additional_browser_args(crate::WEBVIEW_BROWSER_ARGS)
    .data_directory(paths.profile.clone())
    .data_store_identifier(crate::PROFILE_ID)
    .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
    .on_page_load(move |_, payload| {
        if matches!(payload.event(), tauri::webview::PageLoadEvent::Finished)
            && payload.url().scheme() == "https"
            && payload.url().host_str() == Some("music.youtube.com")
        {
            let _ = loaded.try_send(());
        }
    })
    .build()
    .map_err(|e| e.to_string())?;
    let _ = tokio::time::timeout(Duration::from_secs(8), ready.recv()).await;
    window.close().map_err(|e| e.to_string())
}

pub async fn auth_state(
    app: &tauri::AppHandle,
    backend: &Backend,
    refresh: bool,
) -> Result<Value, String> {
    let requested = Instant::now();
    let service = app.state::<ProviderService>();
    // Startup, browse requests and auth events can all arrive together. Only one
    // reader may restore the profile and publish its account result at a time.
    let _read = service.youtube_read.lock().await;
    let enabled = connected(backend, "youtube");
    let jar = cookies(app, ORIGIN).await?;
    let browser = find_sapisid(&jar).is_some();
    if !browser || !enabled {
        return Ok(signed_out(browser, enabled, None));
    }
    let generation = {
        let mut yt = service.youtube.lock().map_err(|_| "YouTube is busy")?;
        if let Some((at, data)) = yt.state.as_ref() {
            // A read that completed while this caller was queued also satisfies
            // a forced refresh; do not queue another identical network scan.
            if (!refresh && at.elapsed() < Duration::from_secs(60)) || *at >= requested {
                return Ok(data.clone());
            }
        }
        yt.generation = yt.generation.wrapping_add(1);
        yt.generation
    };
    let mut read = read_primary_account(app, backend).await?;
    if read.accounts.is_empty() {
        let needs_restore = {
            let mut yt = service.youtube.lock().map_err(|_| "YouTube is busy")?;
            let restore = !yt.profile_restored && app.get_webview_window("signin").is_none();
            yt.profile_restored |= restore;
            restore
        };
        if needs_restore {
            let _ = restore_profile(app).await;
            read = read_primary_account(app, backend).await?;
        }
    }
    // If the saved account was removed or reordered, find a valid replacement.
    // A healthy selected account never waits for the other login slots.
    let discover_in_background = !read.accounts.is_empty();
    let signin_pending = app.get_webview_window("signin").is_some_and(|window| {
        window
            .url()
            .is_ok_and(|url| url.host_str() == Some("accounts.google.com"))
    });
    if !discover_in_background && !signin_pending {
        read.discover(app, backend).await;
    }
    let result = read.result();
    if let Some(channel) = result["active"]["id"].as_str() {
        save_connection(backend, "youtubeChannel", json!(channel))?;
        read.chosen = Some(channel.to_owned());
    }
    let _ = read.cache(app, generation);
    if discover_in_background {
        let app = app.clone();
        let backend = backend.clone();
        tauri::async_runtime::spawn(async move {
            read.discover(&app, &backend).await;
            if let Some(data) = read.cache(&app, generation) {
                if let Some(main) = app.get_webview_window("main") {
                    let _ = main.eval(&format!(
                        "window.dispatchEvent(new CustomEvent('bitchord:youtube-auth', {{detail: {data}}}))"
                    ));
                }
            }
        });
    }
    Ok(result)
}

struct AccountRead {
    accounts: Vec<Value>,
    preferred: usize,
    chosen: Option<String>,
    web_index: Option<String>,
    version: String,
    visitor_data: Option<String>,
    first_error: Option<String>,
}

fn preferred_user(chosen: Option<&str>, web_index: Option<&str>) -> usize {
    chosen
        .and_then(|id| id.split_once(':'))
        .and_then(|(user, _)| user.parse::<usize>().ok())
        .filter(|user| *user < MAX_LOGINS)
        .or_else(|| {
            web_index
                .and_then(|user| user.parse().ok())
                .filter(|user| *user < MAX_LOGINS)
        })
        .unwrap_or(0)
}

async fn read_primary_account(
    app: &tauri::AppHandle,
    backend: &Backend,
) -> Result<AccountRead, String> {
    let headers = identity_headers(app, backend, "0:own", ORIGIN).await?;
    let mut call = backend.client.get(ORIGIN).timeout(Duration::from_secs(12));
    for (k, v) in headers {
        call = call.header(k, v);
    }
    let html = call
        .send()
        .await
        .map_err(|_| "YouTube Music could not be reached")?
        .text()
        .await
        .map_err(|_| "YouTube Music did not load")?;
    let version = regex::Regex::new(r#""INNERTUBE_CLIENT_VERSION"\s*:\s*"([^"]+)""#)
        .unwrap()
        .captures(&html)
        .and_then(|m| m.get(1))
        .map(|m| m.as_str().to_owned())
        .unwrap_or_else(|| FALLBACK_CLIENT_VERSION.to_owned());
    let web_index = regex::Regex::new(r#""SESSION_INDEX"\s*:\s*"?(\d+)"#)
        .unwrap()
        .captures(&html)
        .and_then(|m| m.get(1))
        .map(|m| m.as_str().to_owned());
    let visitor_data = regex::Regex::new(r#""VISITOR_DATA"\s*:\s*"([^"]+)""#)
        .unwrap()
        .captures(&html)
        .and_then(|m| m.get(1))
        .map(|m| m.as_str().to_owned());
    let chosen = backend.store.lock().ok().and_then(|s| {
        s.get("connections")
            .and_then(|c| c["youtubeChannel"].as_str())
            .map(str::to_owned)
    });
    let preferred = preferred_user(chosen.as_deref(), web_index.as_deref());
    let answer = read_account(app, backend, &version, visitor_data.as_deref(), preferred).await;
    let mut read = AccountRead {
        accounts: Vec::new(),
        preferred,
        chosen,
        web_index,
        version,
        visitor_data,
        first_error: None,
    };
    read.add(answer);
    Ok(read)
}

impl AccountRead {
    fn add(&mut self, answer: Result<Option<Value>, String>) {
        match answer {
            Ok(Some(account)) => {
                let key = |a: &Value| {
                    a["email"]
                        .as_str()
                        .filter(|s| !s.is_empty())
                        .unwrap_or_else(|| a["name"].as_str().unwrap_or(""))
                        .to_owned()
                };
                if !self
                    .accounts
                    .iter()
                    .any(|other| key(other) == key(&account))
                {
                    self.accounts.push(account);
                }
            }
            Ok(None) => {}
            Err(err) => {
                self.first_error.get_or_insert(err);
            }
        }
    }

    async fn discover(&mut self, app: &tauri::AppHandle, backend: &Backend) {
        let answers = futures_util::future::join_all(
            (0..MAX_LOGINS)
                .filter(|user| *user != self.preferred)
                .map(|user| {
                    read_account(
                        app,
                        backend,
                        &self.version,
                        self.visitor_data.as_deref(),
                        user,
                    )
                }),
        )
        .await;
        for answer in answers {
            self.add(answer);
        }
        self.accounts.sort_by_key(|account| {
            account["authUser"]
                .as_str()
                .and_then(|user| user.parse::<usize>().ok())
                .unwrap_or(0)
        });
    }

    fn result(&self) -> Value {
        let active = choose_active_channel(
            &self.accounts,
            self.chosen.as_deref(),
            self.web_index.as_deref(),
        );
        let mut accounts = self.accounts.clone();
        for account in &mut accounts {
            if let Some(channels) = account["channels"].as_array_mut() {
                for channel in channels {
                    if let Some(obj) = channel.as_object_mut() {
                        obj.remove("selectedOnWeb");
                    }
                }
            }
        }
        let problem = if active.is_some() {
            Value::Null
        } else if let Some(err) = self.first_error.as_ref() {
            json!(format!("YouTube Music refused the account read ({err})."))
        } else {
            json!("YouTube did not accept the stored session. Sign in again.")
        };
        json!({
            "browserSignedIn": true,
            "connected": true,
            "signedIn": active.is_some(),
            "accounts": accounts,
            "active": active,
            "problem": problem,
        }
        )
    }

    fn cache(&self, app: &tauri::AppHandle, generation: u64) -> Option<Value> {
        let service = app.state::<ProviderService>();
        let mut yt = service.youtube.lock().ok()?;
        // A sign-in, disconnect, or channel change supersedes old discovery.
        if !connected(&app.state::<Backend>(), "youtube") {
            return None;
        }
        self.cache_session(&mut yt, generation)
    }

    fn cache_session(&self, yt: &mut YouTubeSession, generation: u64) -> Option<Value> {
        if yt.generation != generation {
            return None;
        }
        let result = self.result();
        yt.client_version = Some(self.version.clone());
        yt.visitor_data = self.visitor_data.clone();
        yt.state = Some((Instant::now(), result.clone()));
        Some(result)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn account_read() -> AccountRead {
        AccountRead {
            accounts: vec![json!({
                "authUser": "2", "name": "Selected", "email": "selected@example.test",
                "channels": [{"id": "2:brand", "name": "Brand", "selectedOnWeb": true}]
            })],
            preferred: 2,
            chosen: Some("2:brand".into()),
            web_index: Some("0".into()),
            version: "test-version".into(),
            visitor_data: None,
            first_error: None,
        }
    }

    #[test]
    fn startup_prioritizes_the_saved_login_instead_of_probing_zero_first() {
        assert_eq!(preferred_user(Some("2:brand"), Some("0")), 2);
        assert_eq!(preferred_user(None, Some("3")), 3);
        assert_eq!(preferred_user(Some("invalid:own"), Some("3")), 3);
        assert_eq!(preferred_user(Some("99:own"), Some("99")), 0);
    }

    #[test]
    fn secondary_discovery_preserves_the_verified_channel_despite_errors_and_duplicates() {
        let mut read = account_read();
        let initial = read.result();
        assert_eq!(initial["active"]["id"], "2:brand");
        assert!(initial["accounts"][0]["channels"][0]
            .get("selectedOnWeb")
            .is_none());
        read.add(Err("unused login timed out".into()));
        read.add(Ok(Some(json!({
            "authUser": "0", "name": "Other", "email": "other@example.test",
            "channels": [{"id": "0:own", "selectedOnWeb": true}]
        }))));
        read.add(Ok(Some(read.accounts[0].clone())));
        let complete = read.result();
        assert_eq!(complete["accounts"].as_array().unwrap().len(), 2);
        assert_eq!(complete["active"], initial["active"]);
        assert_eq!(complete["signedIn"], true);
        assert!(complete["problem"].is_null());
    }

    #[test]
    fn stale_discovery_cannot_overwrite_a_newer_session() {
        let read = account_read();
        let mut session = YouTubeSession {
            generation: 2,
            ..Default::default()
        };
        assert!(read.cache_session(&mut session, 1).is_none());
        assert!(session.state.is_none());
        assert_eq!(
            read.cache_session(&mut session, 2).unwrap()["active"]["id"],
            "2:brand"
        );
    }

    #[test]
    fn signing_is_deterministic_without_exposing_the_secret() {
        let value = authorization("fixture-secret", 1234);
        assert!(value.starts_with("SAPISIDHASH 1234_"));
        assert!(!value.contains("fixture-secret"));
        assert_eq!(value.len(), 57);
        let web_value = authorization_for("fixture-secret", 1234, WEB_ORIGIN);
        assert!(web_value.starts_with("SAPISIDHASH 1234_"));
        assert_ne!(value, web_value);
    }

    #[test]
    fn identity_headers_are_stripped_case_insensitively() {
        let mut headers = HashMap::from([
            ("origin".into(), "https://music.youtube.com".into()),
            ("Referer".into(), "https://music.youtube.com/".into()),
            ("X-Origin".into(), "https://music.youtube.com".into()),
            ("cookie".into(), "SAPISID=1".into()),
            ("content-type".into(), "application/json".into()),
        ]);
        strip_headers(&mut headers, IDENTITY_HEADERS);
        assert_eq!(headers.len(), 1);
        assert_eq!(
            headers.get("content-type").map(String::as_str),
            Some("application/json")
        );
    }

    #[test]
    fn channel_selection_prefers_stored_then_web_session_channel() {
        let accounts = vec![
            json!({
                "authUser": "0",
                "name": "First",
                "email": "first@example.com",
                "avatarUrl": null,
                "channels": [
                    {"id": "0:own", "name": "First", "handle": null, "avatarUrl": null, "brand": false, "selectedOnWeb": true}
                ]
            }),
            json!({
                "authUser": "2",
                "name": "Second",
                "email": "second@example.com",
                "avatarUrl": null,
                "channels": [
                    {"id": "2:own", "name": "Second", "handle": null, "avatarUrl": null, "brand": false, "selectedOnWeb": false},
                    {"id": "2:page-brand", "name": "Brand", "handle": "@brand", "avatarUrl": null, "brand": true, "selectedOnWeb": true}
                ]
            }),
        ];
        let by_web = choose_active_channel(&accounts, None, Some("2")).unwrap();
        assert_eq!(by_web["id"], "2:page-brand");
        assert_eq!(by_web["authUser"], "2");
        assert!(by_web.get("selectedOnWeb").is_none());

        let by_chosen = choose_active_channel(&accounts, Some("0:own"), Some("2")).unwrap();
        assert_eq!(by_chosen["id"], "0:own");
        assert_eq!(by_chosen["authUser"], "0");
    }
}
