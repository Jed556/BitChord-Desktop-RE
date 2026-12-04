//! Scrobbler account data is native-only and excluded from portable backups.
use crate::backend::Backend;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use tauri_plugin_opener::OpenerExt;

const LASTFM: &str = "https://ws.audioscrobbler.com/2.0/";

fn read_runtime_property(key: &str) -> Option<String> {
    for candidate in ["local.properties", "../local.properties", "../../local.properties"] {
        if let Ok(contents) = std::fs::read_to_string(candidate) {
            for line in contents.lines() {
                let trimmed = line.trim();
                if trimmed.is_empty() || trimmed.starts_with('#') || trimmed.starts_with('!') {
                    continue;
                }
                if let Some((k, v)) = trimmed.split_once('=') {
                    if k.trim() == key {
                        let val = v.trim().trim_matches('"').trim();
                        if !val.is_empty() {
                            return Some(val.to_owned());
                        }
                    }
                }
            }
        }
    }
    None
}

fn resolve_lastfm_api_key(c: &Value) -> Option<String> {
    c["apiKey"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .or_else(|| {
            ["LASTFM_API_KEY", "BITCHORD_LASTFM_API_KEY"]
                .into_iter()
                .find_map(|k| {
                    std::env::var(k)
                        .ok()
                        .map(|v| v.trim().to_owned())
                        .filter(|v| !v.is_empty())
                })
        })
        .or_else(|| read_runtime_property("LASTFM_API_KEY"))
        .or_else(|| {
            option_env!("LASTFM_API_KEY")
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_owned)
        })
}

fn resolve_lastfm_secret(c: &Value) -> Option<String> {
    c["apiSecret"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .or_else(|| {
            [
                "LASTFM_SECRET",
                "BITCHORD_LASTFM_SECRET",
                "BITCHORD_LASTFM_API_SECRET",
            ]
            .into_iter()
            .find_map(|k| {
                std::env::var(k)
                    .ok()
                    .map(|v| v.trim().to_owned())
                    .filter(|v| !v.is_empty())
            })
        })
        .or_else(|| read_runtime_property("LASTFM_SECRET"))
        .or_else(|| {
            option_env!("LASTFM_SECRET")
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_owned)
        })
}

fn primary_artist_name(value: &str) -> String {
    let mut best = value.len();
    for sep in [",", " & ", " ＆ ", ";", " / ", " feat. ", " ft. ", " featuring ", " with "] {
        if let Some(pos) = value.to_lowercase().find(sep) {
            if pos > 0 && pos < best {
                best = pos;
            }
        }
    }
    let first = value[..best].trim();
    if first.is_empty() {
        value.trim().to_owned()
    } else {
        first.to_owned()
    }
}

fn config(backend: &Backend) -> Value {
    backend
        .store
        .lock()
        .ok()
        .and_then(|s| s.get("scrobbling").cloned())
        .unwrap_or(json!({}))
}

fn save(backend: &Backend, value: Value) -> Result<(), String> {
    let mut store = backend
        .store
        .lock()
        .map_err(|_| "Scrobbler settings are busy")?;
    let mut next = store.clone();
    next.insert("scrobbling".into(), value);
    crate::settings::save(&backend.path, &next)?;
    *store = next;
    Ok(())
}

fn public_state(c: &Value) -> Value {
    let lastfm_scrobble = c["lastfmScrobble"].as_bool().unwrap_or(true);
    let now_playing = c["nowPlaying"].as_bool().unwrap_or(true) && lastfm_scrobble;
    let listenbrainz_scrobble = c["listenBrainzScrobble"].as_bool().unwrap_or(true);
    let listenbrainz_now_playing =
        c["listenBrainzNowPlaying"].as_bool().unwrap_or(true) && listenbrainz_scrobble;
    let lastfm_configured =
        resolve_lastfm_api_key(c).is_some() && resolve_lastfm_secret(c).is_some();
    json!({
        "lastfmEnabled": c["lastfmEnabled"].as_bool().unwrap_or(false),
        "lastfmConnected": c["session"].as_str().is_some_and(|s| !s.is_empty()),
        "lastfmName": c["username"],
        "lastfmConfigured": lastfm_configured,
        "lastfmScrobble": lastfm_scrobble,
        "nowPlaying": now_playing,
        "lastfmPrimary": c["lastfmPrimary"].as_bool().unwrap_or(false),
        "lastfmLove": c["lastfmLove"].as_bool().unwrap_or(false),
        "listenBrainzEnabled": c["listenBrainzEnabled"].as_bool().unwrap_or(false),
        "listenBrainzConnected": c["listenBrainzToken"].as_str().is_some_and(|s| !s.is_empty()),
        "listenBrainzScrobble": listenbrainz_scrobble,
        "listenBrainzNowPlaying": listenbrainz_now_playing,
        "listenBrainzPrimary": c["listenBrainzPrimary"].as_bool().unwrap_or(false),
        "minDuration": c["minDuration"].as_u64().unwrap_or(30),
        "delayPercent": c["delayPercent"].as_u64().unwrap_or(50),
        "maxDelay": c["maxDelay"].as_u64().unwrap_or(180)
    })
}

#[tauri::command]
pub fn desktop_scrobbling(
    window: tauri::WebviewWindow,
    backend: tauri::State<'_, Backend>,
) -> Result<Value, String> {
    super::verify_main(&window)?;
    Ok(public_state(&config(&backend)))
}

#[tauri::command]
pub fn desktop_scrobble_configure(
    window: tauri::WebviewWindow,
    backend: tauri::State<'_, Backend>,
    change: Value,
) -> Result<Value, String> {
    super::verify_main(&window)?;
    let mut c = config(&backend);
    for key in [
        "lastfmEnabled",
        "lastfmScrobble",
        "nowPlaying",
        "lastfmPrimary",
        "lastfmLove",
        "listenBrainzEnabled",
        "listenBrainzScrobble",
        "listenBrainzNowPlaying",
        "listenBrainzPrimary",
    ] {
        if let Some(v) = change[key].as_bool() {
            c[key] = json!(v);
        }
    }
    // Mirror mobile AppSettings: disabling scrobbling also turns off Now Playing,
    // and Now Playing requires Scrobble Tracks to be enabled.
    if change["lastfmScrobble"] == false {
        c["nowPlaying"] = json!(false);
    } else if change["nowPlaying"] == true && c["lastfmScrobble"].as_bool() == Some(false) {
        c["nowPlaying"] = json!(false);
    }
    if change["listenBrainzScrobble"] == false {
        c["listenBrainzNowPlaying"] = json!(false);
    } else if change["listenBrainzNowPlaying"] == true
        && c["listenBrainzScrobble"].as_bool() == Some(false)
    {
        c["listenBrainzNowPlaying"] = json!(false);
    }
    for (key, min, max) in [
        ("minDuration", 15, 180),
        ("delayPercent", 10, 100),
        ("maxDelay", 30, 300),
    ] {
        if let Some(v) = change[key].as_u64() {
            c[key] = json!(v.clamp(min, max));
        }
    }
    for key in ["apiKey", "apiSecret", "listenBrainzToken"] {
        if let Some(v) = change[key].as_str() {
            if v.len() > 4096 {
                return Err("The supplied account value is too long".into());
            }
            let trimmed = v.trim();
            c[key] = json!(trimmed);
            if key == "listenBrainzToken" {
                if trimmed.is_empty() {
                    c["listenBrainzEnabled"] = json!(false);
                } else if change["listenBrainzScrobble"].is_null() {
                    c["listenBrainzScrobble"] = json!(true);
                    if c["listenBrainzNowPlaying"].is_null()
                        || c["listenBrainzNowPlaying"] == false
                    {
                        c["listenBrainzNowPlaying"] = json!(true);
                    }
                }
            }
        }
    }
    if change["disconnectLastfm"] == true {
        for key in ["session", "token", "username"] {
            c[key] = json!("");
        }
        c["lastfmEnabled"] = json!(false);
        c["lastfmScrobble"] = json!(false);
        c["nowPlaying"] = json!(false);
        c["lastfmLove"] = json!(false);
    }
    if change["disconnectListenBrainz"] == true {
        c["listenBrainzToken"] = json!("");
        c["listenBrainzEnabled"] = json!(false);
        c["listenBrainzScrobble"] = json!(false);
        c["listenBrainzNowPlaying"] = json!(false);
    }
    save(&backend, c.clone())?;
    Ok(public_state(&c))
}

fn signature(params: &BTreeMap<String, String>, secret: &str) -> String {
    let mut joined = params
        .iter()
        .map(|(k, v)| format!("{k}{v}"))
        .collect::<String>();
    joined.push_str(secret);
    format!("{:x}", md5::compute(joined.as_bytes()))
}

async fn lastfm(
    backend: &Backend,
    c: &Value,
    method: &str,
    mut params: BTreeMap<String, String>,
    session: bool,
) -> Result<Value, String> {
    let key = resolve_lastfm_api_key(c)
        .ok_or("Last.fm API credentials are not configured for this build")?;
    let secret = resolve_lastfm_secret(c)
        .ok_or("Last.fm API credentials are not configured for this build")?;
    params.insert("api_key".into(), key);
    params.insert("method".into(), method.into());
    if session {
        params.insert(
            "sk".into(),
            c["session"]
                .as_str()
                .filter(|s| !s.is_empty())
                .ok_or("Connect Last.fm first")?
                .into(),
        );
    }
    params.insert("api_sig".into(), signature(&params, &secret));
    params.insert("format".into(), "json".into());
    let response = backend
        .client
        .post(LASTFM)
        .form(&params)
        .send()
        .await
        .map_err(|_| "Last.fm could not be reached".to_owned())?;
    let status = response.status();
    let text = response
        .text()
        .await
        .map_err(|_| "Last.fm response could not be read".to_owned())?;
    let data: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
    if let Some(message) = data["message"].as_str().filter(|s| !s.is_empty()) {
        if data["error"].is_u64() || !status.is_success() {
            return Err(message.to_owned());
        }
    }
    if !status.is_success() {
        return Err(format!("Last.fm returned HTTP {status}"));
    }
    if data.is_null() {
        return Err("Last.fm did not return valid JSON".into());
    }
    Ok(data)
}

#[tauri::command]
pub async fn desktop_scrobble_login(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    backend: tauri::State<'_, Backend>,
    username: Option<String>,
    password: Option<String>,
    finish: Option<bool>,
    api_key: Option<String>,
    api_secret: Option<String>,
) -> Result<Value, String> {
    super::verify_main(&window)?;
    let mut c = config(&backend);
    if username.is_some() || password.is_some() {
        if api_key.is_some() || api_secret.is_some() {
            for (field, value) in [("apiKey", api_key), ("apiSecret", api_secret)] {
                let value = value.as_deref().unwrap_or_default().trim();
                if value.is_empty() || value.len() > 4096 {
                    return Err("Enter both the Last.fm API key and shared secret".into());
                }
                c[field] = json!(value);
            }
        }
        let user = username.unwrap_or_default();
        let user = user.trim();
        let pass = password.unwrap_or_default();
        if user.is_empty() || pass.is_empty() {
            return Err("Enter your Last.fm username and password".into());
        }
        let data = lastfm(
            &backend,
            &c,
            "auth.getMobileSession",
            BTreeMap::from([("username".into(), user.into()), ("password".into(), pass)]),
            false,
        )
        .await?;
        let session_key = data["session"]["key"]
            .as_str()
            .filter(|s| !s.is_empty())
            .ok_or("Last.fm did not return a session key")?;
        let session_name = data["session"]["name"]
            .as_str()
            .filter(|s| !s.is_empty())
            .unwrap_or(user);
        c["session"] = json!(session_key);
        c["username"] = json!(session_name);
        c["lastfmEnabled"] = json!(true);
        c["lastfmScrobble"] = json!(true);
        if c["nowPlaying"].is_null() {
            c["nowPlaying"] = json!(true);
        }
        c["token"] = Value::Null;
    } else if finish.unwrap_or(false) {
        let token = c["token"]
            .as_str()
            .filter(|s| !s.is_empty())
            .ok_or("Start sign-in before finishing it")?;
        let data = lastfm(
            &backend,
            &c,
            "auth.getSession",
            BTreeMap::from([("token".into(), token.into())]),
            false,
        )
        .await?;
        c["session"] = data["session"]["key"].clone();
        c["username"] = data["session"]["name"].clone();
        c["lastfmEnabled"] = json!(true);
        c["lastfmScrobble"] = json!(true);
        c["token"] = Value::Null;
    } else {
        let key = resolve_lastfm_api_key(&c)
            .ok_or("Last.fm API credentials are not configured for this build")?;
        let data = lastfm(&backend, &c, "auth.getToken", BTreeMap::new(), false).await?;
        let token = data["token"]
            .as_str()
            .ok_or("Last.fm did not provide an authorization token")?;
        let mut url = url::Url::parse("https://www.last.fm/api/auth/").unwrap();
        url.query_pairs_mut()
            .append_pair("api_key", &key)
            .append_pair("token", token);
        c["token"] = json!(token);
        app.opener()
            .open_url(url.as_str(), None::<&str>)
            .map_err(|e| e.to_string())?;
    }
    if c["token"].is_null() && c["session"].is_string() {
        // The session belongs to the API application that issued it. Keep that
        // pair in the protected account settings when switching desktop builds.
        c["apiKey"] = json!(resolve_lastfm_api_key(&c));
        c["apiSecret"] = json!(resolve_lastfm_secret(&c));
    }
    save(&backend, c.clone())?;
    Ok(public_state(&c))
}

#[tauri::command]
pub async fn desktop_scrobble(
    window: tauri::WebviewWindow,
    backend: tauri::State<'_, Backend>,
    track: Value,
    started_at: u64,
    now_playing: bool,
) -> Result<(), String> {
    super::verify_main(&window)?;
    // Test profiles never publish listening activity to external accounts.
    if std::env::args().any(|s| s == "--smoke-test") {
        return Ok(());
    }
    let c = config(&backend);
    let title = track["title"]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or("A scrobble needs a song title")?;
    let names = track["artists"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|a| a["name"].as_str())
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    if names.is_empty() {
        return Ok(());
    }
    let duration = track["durationSec"].as_f64().unwrap_or(0.0);
    let album = track["album"]["name"].as_str().unwrap_or_default();
    let joined_artists = names.join(", ");
    let artist = |primary: bool| {
        if primary {
            primary_artist_name(names[0])
        } else {
            joined_artists.clone()
        }
    };
    let lastfm_scrobble = c["lastfmScrobble"].as_bool().unwrap_or(true);
    let lastfm_now_playing = c["nowPlaying"].as_bool().unwrap_or(true) && lastfm_scrobble;
    let send_lastfm = async {
        if c["lastfmEnabled"] != true
            || !c["session"].as_str().is_some_and(|s| !s.is_empty())
            || !lastfm_scrobble
            || (now_playing && !lastfm_now_playing)
        {
            return Ok(());
        }
        let artist_str = artist(c["lastfmPrimary"] == true);
        let mut params = if now_playing {
            BTreeMap::from([
                ("artist".into(), artist_str),
                ("track".into(), title.into()),
            ])
        } else {
            BTreeMap::from([
                ("artist[0]".into(), artist_str),
                ("track[0]".into(), title.into()),
                ("timestamp[0]".into(), started_at.to_string()),
            ])
        };
        if !album.is_empty() {
            params.insert(
                if now_playing { "album" } else { "album[0]" }.into(),
                album.into(),
            );
        }
        if duration > 0.0 {
            params.insert(
                if now_playing { "duration" } else { "duration[0]" }.into(),
                format!("{}", duration as u64),
            );
        }
        let response = lastfm(
            &backend,
            &c,
            if now_playing {
                "track.updateNowPlaying"
            } else {
                "track.scrobble"
            },
            params,
            true,
        )
        .await
        .map_err(|message| format!("Last.fm: {message}"))?;
        let ignored = if now_playing {
            &response["nowplaying"]["ignoredMessage"]
        } else {
            let scrobble = &response["scrobbles"]["scrobble"];
            &scrobble.get(0).unwrap_or(scrobble)["ignoredMessage"]
        };
        if ignored["code"].as_str().is_some_and(|code| code != "0") {
            let reason = ignored["#text"].as_str().filter(|s| !s.is_empty()).unwrap_or("Track ignored");
            return Err(format!("Last.fm: {reason}"));
        }
        Ok(())
    };
    let lb_scrobble = c["listenBrainzScrobble"].as_bool().unwrap_or(true);
    let lb_now_playing = c["listenBrainzNowPlaying"].as_bool().unwrap_or(true) && lb_scrobble;
    let send_listenbrainz = async {
        if c["listenBrainzEnabled"] != true || !lb_scrobble || (now_playing && !lb_now_playing) {
            return Ok(());
        }
        if let Some(token) = c["listenBrainzToken"].as_str().filter(|s| !s.is_empty()) {
            let mut metadata = json!({
                "artist_name": artist(c["listenBrainzPrimary"] == true),
                "track_name": title,
                "additional_info": {
                    "submission_client": "BitChord"
                }
            });
            if !album.is_empty() {
                metadata["release_name"] = json!(album);
            }
            if duration > 0.0 {
                metadata["additional_info"]["duration_ms"] = json!((duration * 1000.0) as u64);
            }
            let mut payload = json!({ "track_metadata": metadata });
            if !now_playing {
                payload["listened_at"] = json!(started_at);
            }
            let result = backend
                .client
                .post("https://api.listenbrainz.org/1/submit-listens")
                .header("Authorization", format!("Token {token}"))
                .json(&json!({
                    "listen_type": if now_playing { "playing_now" } else { "single" },
                    "payload": [payload]
                }))
                .send()
                .await;
            match result {
                Ok(response) if response.status().is_success() => {}
                Ok(response) => {
                    return Err(format!("ListenBrainz returned HTTP {}", response.status()))
                }
                Err(_) => return Err("ListenBrainz could not be reached".to_owned()),
            }
        }
        Ok(())
    };
    let (lastfm_result, listenbrainz_result) = tokio::join!(send_lastfm, send_listenbrainz);
    let errors: Vec<_> = [lastfm_result, listenbrainz_result]
        .into_iter()
        .filter_map(Result::err)
        .collect();
    if errors.is_empty() {
        Ok(())
    } else {
        Err(errors.join("; "))
    }
}

#[tauri::command]
pub async fn desktop_scrobble_love(
    window: tauri::WebviewWindow,
    backend: tauri::State<'_, Backend>,
    track: Value,
    loved: bool,
) -> Result<(), String> {
    super::verify_main(&window)?;
    if std::env::args().any(|s| s == "--smoke-test") {
        return Ok(());
    }
    let c = config(&backend);
    if c["lastfmEnabled"] != true
        || c["lastfmLove"] != true
        || !c["session"].as_str().is_some_and(|s| !s.is_empty())
    {
        return Ok(());
    }
    let title = track["title"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or("A Last.fm love sync needs a song title")?;
    let names = track["artists"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|a| a["name"].as_str().map(str::trim).filter(|s| !s.is_empty()))
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    if names.is_empty() {
        return Ok(());
    }
    let artist = if c["lastfmPrimary"] == true {
        primary_artist_name(names[0])
    } else {
        names.join(", ")
    };
    lastfm(
        &backend,
        &c,
        if loved { "track.love" } else { "track.unlove" },
        BTreeMap::from([("artist".into(), artist), ("track".into(), title.into())]),
        true,
    )
    .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn credentials_are_not_returned_to_the_renderer() {
        let state = public_state(
            &json!({"apiKey":"key","apiSecret":"secret","session":"session","listenBrainzToken":"token"}),
        );
        let encoded = state.to_string();
        assert!(!encoded.contains("secret"));
        assert!(!encoded.contains("session\""));
        assert_eq!(state["lastfmConnected"], true);
        assert_eq!(state["listenBrainzScrobble"], true);
        assert_eq!(state["listenBrainzNowPlaying"], true);
        let disabled = public_state(&json!({
            "listenBrainzScrobble": false,
            "listenBrainzNowPlaying": true
        }));
        assert_eq!(disabled["listenBrainzScrobble"], false);
        assert_eq!(disabled["listenBrainzNowPlaying"], false);
    }
    #[test]
    fn api_signatures_sort_parameter_names() {
        let params = BTreeMap::from([("b".into(), "2".into()), ("a".into(), "1".into())]);
        assert_eq!(
            signature(&params, "secret"),
            format!("{:x}", md5::compute(b"a1b2secret"))
        );
    }
}
