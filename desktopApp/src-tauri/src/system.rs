use crate::backend::{Backend, Media};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs,
    hash::{Hash, Hasher},
    time::Duration,
};
use tauri::Manager;
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_dialog::DialogExt;
#[cfg(any(windows, target_os = "macos"))]
use tauri_plugin_opener::OpenerExt;

pub fn is_metered() -> Option<bool> {
    #[cfg(windows)]
    {
        use windows::Networking::Connectivity::{NetworkCostType, NetworkInformation};
        let profile = NetworkInformation::GetInternetConnectionProfile().ok()?;
        let cost = profile.GetConnectionCost().ok()?.NetworkCostType().ok()?;
        return Some(cost != NetworkCostType::Unrestricted && cost != NetworkCostType::Unknown);
    }
    #[cfg(not(windows))]
    {
        None
    }
}
/// Query the OS device metadata without opening another audio stream.
fn output_device() -> (String, &'static str, Option<u32>, &'static str) {
    use cpal::traits::{DeviceTrait, HostTrait};
    let Some(device) = cpal::default_host().default_output_device() else {
        return ("No default output".into(), "unknown", None, "unknown");
    };
    let description = device.description().ok();
    let name = description
        .as_ref()
        .map(|d| d.name().to_owned())
        .unwrap_or_else(|| "System default output".into());
    let kind = match description.as_ref().map(|d| d.device_type()) {
        Some(cpal::DeviceType::Speaker) => "speaker",
        Some(cpal::DeviceType::Headphones | cpal::DeviceType::Headset) => "headphones",
        _ => "unknown",
    };
    let rate = device.default_output_config().ok().map(|c| c.sample_rate());
    let transport = description
        .as_ref()
        .map(crate::audio::output_transport)
        .unwrap_or("unknown");
    (name, kind, rate, transport)
}
#[tauri::command]
pub async fn desktop_system_status(window: tauri::WebviewWindow) -> Result<Value, String> {
    super::verify_main(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let (name, kind, rate, transport) = output_device();
        json!({"metered":is_metered(),"outputName":name,"outputKind":kind,"sampleRateHz":rate,"outputTransport":transport})
    })
    .await
    .map_err(|e| e.to_string())
}
#[tauri::command]
pub async fn desktop_system_settings(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    page: String,
) -> Result<(), String> {
    super::verify_main(&window)?;
    if !["sound", "display", "language"].contains(&page.as_str()) {
        return Err("Unknown system settings page".into());
    }
    #[cfg(windows)]
    {
        let url = match page.as_str() {
            "sound" => "ms-settings:sound",
            "display" => "ms-settings:display-advanced",
            _ => "ms-settings:regionlanguage",
        };
        return app
            .opener()
            .open_url(url, None::<&str>)
            .map_err(|e| e.to_string());
    }
    #[cfg(target_os = "macos")]
    {
        let path = if std::path::Path::new("/System/Applications/System Settings.app").exists() {
            "/System/Applications/System Settings.app"
        } else {
            "/System/Applications/System Preferences.app"
        };
        return app
            .opener()
            .open_path(path, None::<&str>)
            .map_err(|e| e.to_string());
    }
    #[cfg(target_os = "linux")]
    {
        let _ = app;
        let panels: Vec<(&str, &str)> = match page.as_str() {
            "sound" => vec![
                ("gnome-control-center", "sound"),
                ("systemsettings", "kcm_pulseaudio"),
                ("pavucontrol", ""),
            ],
            "display" => vec![
                ("gnome-control-center", "display"),
                ("systemsettings", "kcm_kscreen"),
            ],
            _ => vec![
                ("gnome-control-center", "region"),
                ("systemsettings", "kcm_translations"),
            ],
        };
        for (program, arg) in panels {
            let mut command = std::process::Command::new(program);
            if !arg.is_empty() {
                command.arg(arg);
            }
            if command.spawn().is_ok() {
                return Ok(());
            }
        }
        return Err("Open your desktop's system settings to manage this device".into());
    }
    #[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
    {
        let _ = app;
        Err("System settings are managed by this platform".into())
    }
}

#[tauri::command]
pub fn desktop_startup(window: tauri::WebviewWindow, enabled: Option<bool>) -> Result<bool, String> {
    super::verify_main(&window)?;
    let startup = window.autolaunch();
    match enabled {
        Some(true) => startup.enable(),
        Some(false) => startup.disable(),
        None => Ok(()),
    }
    .and_then(|()| startup.is_enabled())
    .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn desktop_art_url(
    window: tauri::WebviewWindow,
    backend: tauri::State<'_, Backend>,
    url: String,
) -> Result<String, String> {
    super::verify_main(&window)?;
    let address = url::Url::parse(&url).map_err(|_| "Invalid image URL")?;
    if !matches!(address.scheme(), "http" | "https") {
        return Err("Images require HTTP".into());
    }
    let mut registry = backend.media.lock().map_err(|_| "Image cache is busy")?;
    let id = registry
        .find_id(|m| m.url == url && m.mime.as_deref() == Some("image"))
        .unwrap_or_else(|| {
            registry.insert(Media {
                url,
                headers: HashMap::new(),
                file: None,
                mime: Some("image".into()),
            })
        });
    Ok(format!("http://127.0.0.1:{}/media/{id}", backend.port))
}
static IMAGE_FETCH_SEMAPHORE: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(8);

pub async fn cached_image(backend: &Backend, url: &str) -> Result<(Vec<u8>, &'static str), String> {
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    url.hash(&mut hasher);
    let directory = backend
        .path
        .parent()
        .ok_or("No cache folder")?
        .join("image-cache");
    fs::create_dir_all(&directory).map_err(|e| e.to_string())?;
    let file = directory.join(format!("{:016x}", hasher.finish()));
    if let Ok(bytes) = tokio::fs::read(&file).await {
        if let Some(mime) = crate::library::image_mime(&bytes) {
            return Ok((bytes, mime));
        }
    }
    let _permit = IMAGE_FETCH_SEMAPHORE
        .acquire()
        .await
        .map_err(|_| "Artwork cache unavailable".to_string())?;
    if let Ok(bytes) = tokio::fs::read(&file).await {
        if let Some(mime) = crate::library::image_mime(&bytes) {
            return Ok((bytes, mime));
        }
    }
    let response = backend
        .client
        .get(url)
        .timeout(Duration::from_secs(20))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !response.status().is_success() {
        return Err("Artwork is unavailable".into());
    }
    use futures_util::StreamExt;
    let mut stream = response.bytes_stream();
    let mut bytes = Vec::new();
    while let Some(part) = stream.next().await {
        let part = part.map_err(|e| e.to_string())?;
        if bytes.len() + part.len() > 15 * 1024 * 1024 {
            return Err("Artwork exceeds 15 MB".into());
        }
        bytes.extend_from_slice(&part);
    }
    let mime = crate::library::image_mime(&bytes).ok_or("Unsupported artwork format")?;
    tokio::fs::write(&file, &bytes)
        .await
        .map_err(|e| e.to_string())?;
    Ok((bytes, mime))
}

// Backup includes preferences and collections, never authentication or arbitrary paths.
const STORE_KEYS: &[&str] = &[
    "sources",
    "quality",
    "preferences",
    "history",
    "local_library",
    "statistics",
    "renderer",
];
fn safe_renderer(value: &Value) -> Value {
    let mut result = serde_json::Map::new();
    if let Some(items) = value.as_object() {
        for (key, item) in items {
            if [
                "bitchord:player",
                "bitchord:desktop-preferences",
                "bitchord:theme",
                "bitchord:lyrics",
                "bitchord:spotify",
                "bitchord:apple",
                "bitchord:history",
                "bitchord:discord",
                "bitchord:desktop-discord",
                "bitchord:party",
                "bitchord:video-quality",
                "bitchord:automix-performance",
            ]
            .contains(&key.as_str())
                && item.is_string()
            {
                let safe = item.as_str().and_then(|text| serde_json::from_str::<Value>(text).ok())
                    .map(|value| Value::String(crate::settings::portable(&value).to_string()))
                    .unwrap_or_else(|| item.clone());
                result.insert(key.clone(), safe);
            }
        }
    }
    Value::Object(result)
}
#[tauri::command]
pub async fn desktop_export_data(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    renderer: Value,
) -> Result<bool, String> {
    super::verify_main(&window)?;
    let backend = app.state::<Backend>().inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let Some(chosen) = app.dialog().file().set_title("Export BitChord data")
            .set_file_name("BitChord-backup.json").add_filter("BitChord backup", &["json"])
            .blocking_save_file() else { return Ok(false); };
        let path = chosen.into_path().map_err(|e| e.to_string())?;
        let store = backend.store.lock().map_err(|_| "Settings are busy")?;
        let native: serde_json::Map<String, Value> = STORE_KEYS.iter()
            .filter_map(|key| store.get(*key).map(|value| ((*key).to_owned(), value.clone())))
            .collect();
        let data = json!({"format":"bitchord-tauri-backup","version":1,"native":crate::settings::portable(&json!(native)),"renderer":safe_renderer(&renderer)});
        fs::write(path, serde_json::to_vec_pretty(&data).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        Ok(true)
    }).await.map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn desktop_import_data(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> Result<Option<Value>, String> {
    super::verify_main(&window)?;
    let backend = app.state::<Backend>().inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let Some(chosen) = app
            .dialog()
            .file()
            .set_title("Import BitChord data")
            .add_filter("BitChord backup", &["json"])
            .blocking_pick_file()
        else {
            return Ok(None);
        };
        let path = chosen.into_path().map_err(|e| e.to_string())?;
        if fs::metadata(&path).map_err(|e| e.to_string())?.len() > 50 * 1024 * 1024 {
            return Err("Backup exceeds 50 MB".into());
        }
        let data: Value = serde_json::from_slice(&fs::read(path).map_err(|e| e.to_string())?)
            .map_err(|_| "Invalid backup")?;
        if data["format"] != "bitchord-tauri-backup" || data["version"] != 1 {
            return Err("This backup format is not supported".into());
        }
        let mut store = backend.store.lock().map_err(|_| "Settings are busy")?;
        let mut next = store.clone();
        if let Some(native) = data["native"].as_object() {
            for key in STORE_KEYS {
                if let Some(value) = native.get(*key) {
                    next.insert((*key).into(), value.clone());
                }
            }
        }
        let recovery = backend
            .path
            .with_extension(format!("before-import-{}.json", uuid::Uuid::new_v4()));
        fs::copy(&backend.path, recovery).map_err(|e| e.to_string())?;
        crate::settings::save(&backend.path, &next)?;
        *store = next;
        Ok(Some(safe_renderer(&data["renderer"])))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn backup_does_not_export_authentication() {
        let clean = safe_renderer(
            &json!({"bitchord:theme":"dark","youtube-cookie":"secret","bitchord:lyrics":"{}","untrusted-path":"C:/private"}),
        );
        assert_eq!(clean.as_object().unwrap().len(), 2);
        assert!(clean.get("youtube-cookie").is_none());
    }
}
