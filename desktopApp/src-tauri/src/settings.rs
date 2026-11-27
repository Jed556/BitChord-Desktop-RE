//! Readable preferences with user-bound credentials; every writer uses this codec.
use base64::Engine;
use serde_json::{json, Value};
use std::{collections::HashMap, fs, io::Write, path::Path};

pub const FILE_NAME: &str = "settings.json";
const PROTECTED: &str = "$bitchordDpapi";
pub type Settings = HashMap<String, Value>;

fn secret_key(key: &str) -> bool {
    let key = key.to_ascii_lowercase().replace(['_', '-'], "");
    key.contains("password")
        || key.contains("secret")
        || key.contains("token")
        || key.contains("credential")
        || key.contains("authorization")
        || key.contains("cookie")
        || matches!(key.as_str(), "apikey" | "session" | "sessionkey")
}

fn authenticated_url(value: &Value) -> bool {
    value
        .as_str()
        .and_then(|s| url::Url::parse(s).ok())
        .is_some_and(|url| {
            !url.username().is_empty()
                || url.password().is_some()
                || url.query_pairs().any(|(key, _)| {
                    secret_key(&key) || matches!(key.as_ref(), "key" | "auth" | "signature" | "sig")
                })
        })
}

fn sensitive(key: &str, value: &Value, source: bool) -> bool {
    secret_key(key) || (source && key == "settings") || authenticated_url(value)
}

fn encode(value: &Value, source: bool) -> Result<Value, String> {
    match value {
        Value::Object(items) => {
            let is_source = source
                || (items.contains_key("kind")
                    && items.contains_key("url")
                    && items.contains_key("id"));
            items.iter().map(|(key, value)| {
                let empty = value.is_null() || value.as_str() == Some("") || value.as_object().is_some_and(|v| v.is_empty());
                let value = if sensitive(key, value, is_source) && !empty {
                    json!({(PROTECTED): base64::engine::general_purpose::STANDARD.encode(protect(&serde_json::to_vec(value).map_err(|_| "Could not encode credentials")?)?)})
                } else { encode(value, false)? };
                Ok((key.clone(), value))
            }).collect::<Result<serde_json::Map<_, _>, String>>().map(Value::Object)
        }
        Value::Array(items) => items
            .iter()
            .map(|v| encode(v, false))
            .collect::<Result<Vec<_>, _>>()
            .map(Value::Array),
        _ => Ok(value.clone()),
    }
}

fn decode(value: Value) -> Result<Value, String> {
    match value {
        Value::Object(mut items) => {
            if let Some(blob) = items.remove(PROTECTED) {
                if !items.is_empty() {
                    return Err("Invalid protected credential record".into());
                }
                let bytes = base64::engine::general_purpose::STANDARD
                    .decode(blob.as_str().ok_or("Invalid protected credentials")?)
                    .map_err(|_| "Invalid protected credentials")?;
                return serde_json::from_slice(&unprotect(&bytes)?)
                    .map_err(|_| "Invalid protected credential data".into());
            }
            items
                .into_iter()
                .map(|(key, value)| Ok((key, decode(value)?)))
                .collect::<Result<serde_json::Map<_, _>, String>>()
                .map(Value::Object)
        }
        Value::Array(items) => items
            .into_iter()
            .map(decode)
            .collect::<Result<Vec<_>, _>>()
            .map(Value::Array),
        _ => Ok(value),
    }
}

pub fn save(path: &Path, settings: &Settings) -> Result<(), String> {
    // Encode before touching disk: a protection failure never falls back to plaintext.
    let value = serde_json::to_value(settings).map_err(|_| "Could not encode settings")?;
    let bytes = serde_json::to_vec_pretty(&encode(&value, false)?)
        .map_err(|_| "Could not encode settings")?;
    let parent = path.parent().ok_or("No settings directory")?;
    fs::create_dir_all(parent).map_err(|_| "Could not create the settings directory")?;
    let temporary = parent.join(format!(".settings-{}.tmp", uuid::Uuid::new_v4()));
    let result = (|| {
        let mut file = fs::File::create(&temporary).map_err(|_| "Could not save settings")?;
        file.write_all(&bytes)
            .map_err(|_| "Could not save settings")?;
        file.sync_all().map_err(|_| "Could not flush settings")?;
        drop(file);
        fs::rename(&temporary, path).map_err(|_| "Could not replace settings")
    })();
    if result.is_err() {
        let _ = fs::remove_file(temporary);
    }
    result?;
    Ok(())
}

pub fn load(root: &Path) -> Result<Settings, String> {
    let path = root.join(FILE_NAME);
    let legacy = root.join("desktop-state.json");
    let source = if path.exists() { &path } else { &legacy };
    let settings = if source.exists() {
        let bytes = fs::read(source).map_err(|_| "Could not read settings")?;
        let value = serde_json::from_slice(&bytes)
            .map_err(|_| "Settings contain invalid JSON; the original file has been preserved")?;
        serde_json::from_value(decode(value)?).map_err(|_| "Invalid settings structure")?
    } else {
        Settings::new()
    };
    // Upgrade plaintext legacy credentials before any webview or account service opens.
    save(&path, &settings)?;
    if legacy.exists() {
        fs::remove_file(legacy).map_err(|_| "Could not remove migrated legacy settings")?;
    }
    Ok(settings)
}

/// Keep legacy configuration backups recoverable without leaving plaintext tokens behind.
pub fn secure_legacy_copies(root: &Path) -> Result<(), String> {
    if !root.is_dir() {
        return Ok(());
    }
    for entry in fs::read_dir(root).map_err(|_| "Could not read legacy settings")? {
        let entry = entry.map_err(|_| "Could not read legacy settings")?;
        if !entry
            .file_type()
            .map_err(|_| "Could not read legacy settings")?
            .is_file()
        {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        if name != FILE_NAME && !name.starts_with("desktop-state.") {
            continue;
        }
        let bytes = fs::read(entry.path()).map_err(|_| "Could not read legacy settings")?;
        let Ok(value) = serde_json::from_slice::<Value>(&bytes) else {
            continue;
        };
        let settings: Settings =
            serde_json::from_value(decode(value)?).map_err(|_| "Invalid legacy settings")?;
        save(&entry.path(), &settings)?;
    }
    Ok(())
}

/// Portable backups never contain protected blobs or account/source credentials.
pub fn portable(value: &Value) -> Value {
    match value {
        Value::Object(items) => Value::Object(
            items
                .iter()
                .filter_map(|(key, value)| {
                    if key == PROTECTED || secret_key(key) {
                        return None;
                    }
                    if key == "settings" && items.contains_key("kind") {
                        return Some((key.clone(), json!({})));
                    }
                    let value = if authenticated_url(value) {
                        let mut url = url::Url::parse(value.as_str()?).ok()?;
                        let _ = url.set_username("");
                        let _ = url.set_password(None);
                        url.set_query(None);
                        Value::String(url.into())
                    } else {
                        portable(value)
                    };
                    Some((key.clone(), value))
                })
                .collect(),
        ),
        Value::Array(items) => Value::Array(items.iter().map(portable).collect()),
        _ => value.clone(),
    }
}

#[cfg(windows)]
fn crypt(bytes: &[u8], encrypt: bool) -> Result<Vec<u8>, String> {
    use windows::{
        core::w,
        Win32::{
            Foundation::{LocalFree, HLOCAL},
            Security::Cryptography::{
                CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
            },
        },
    };
    let input = CRYPT_INTEGER_BLOB {
        cbData: bytes
            .len()
            .try_into()
            .map_err(|_| "Credentials are too large")?,
        pbData: bytes.as_ptr().cast_mut(),
    };
    let mut output = CRYPT_INTEGER_BLOB::default();
    // No LOCAL_MACHINE flag: only this Windows user's DPAPI context can decrypt.
    unsafe {
        let result = if encrypt {
            CryptProtectData(
                &input,
                w!("BitChord credentials"),
                None,
                None,
                None,
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        } else {
            CryptUnprotectData(
                &input,
                None,
                None,
                None,
                None,
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        };
        result.map_err(|_| "Windows could not protect or unlock BitChord credentials. Use the original Windows account.")?;
        let value = std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
        if !encrypt {
            std::ptr::write_bytes(output.pbData, 0, output.cbData as usize);
        }
        let _ = LocalFree(Some(HLOCAL(output.pbData.cast())));
        Ok(value)
    }
}
#[cfg(windows)]
fn protect(bytes: &[u8]) -> Result<Vec<u8>, String> {
    crypt(bytes, true)
}
#[cfg(windows)]
fn unprotect(bytes: &[u8]) -> Result<Vec<u8>, String> {
    crypt(bytes, false)
}
#[cfg(not(windows))]
fn protect(_: &[u8]) -> Result<Vec<u8>, String> {
    Err("Secure credential storage is currently available on Windows only".into())
}
#[cfg(not(windows))]
fn unprotect(_: &[u8]) -> Result<Vec<u8>, String> {
    Err("These credentials require their original Windows account".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn portable_backups_remove_credentials_including_source_settings() {
        let data = json!({"preferences":{"wifiQuality":"HIGH"},"scrobbling":{"session":"private-session","listenBrainzToken":"private-token","lastfmEnabled":true},"sources":[{"id":"a","kind":"addon","url":"https://user:password@example.com?token=private","settings":{"custom":"private"},"enabled":true}]});
        let public = portable(&data);
        let text = public.to_string();
        assert!(!text.contains("private"));
        assert!(!text.contains("password"));
        assert_eq!(public["sources"][0]["url"], "https://example.com/");
        assert_eq!(public["preferences"]["wifiQuality"], "HIGH");
    }
    #[cfg(windows)]
    #[test]
    fn credentials_round_trip_without_plaintext_on_disk() {
        let root = std::env::temp_dir().join(format!("bitchord-settings-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();
        let original = json!({"preferences":{"wifiQuality":"HIGH"},"scrobbling":{"session":"private-session","listenBrainzToken":"private-token"},"sources":[{"id":"a","kind":"addon","url":"https://example.com?token=private-url","settings":{"custom":"private-source-setting"}}]});
        fs::write(root.join("desktop-state.json"), original.to_string()).unwrap();
        let loaded = load(&root).unwrap();
        assert_eq!(serde_json::to_value(&loaded).unwrap(), original);
        let disk = fs::read_to_string(root.join(FILE_NAME)).unwrap();
        assert!(!disk.contains("private-"));
        assert!(disk.contains("HIGH"));
        assert!(!root.join("desktop-state.json").exists());
        assert_eq!(load(&root).unwrap(), loaded);
        fs::remove_dir_all(root).unwrap();
    }
    #[cfg(windows)]
    #[test]
    fn corrupt_credentials_fail_without_overwriting_settings() {
        let root = std::env::temp_dir().join(format!("bitchord-settings-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();
        let invalid = json!({"scrobbling":{"session":{(PROTECTED):"bm90LWRwYXBp"}}}).to_string();
        fs::write(root.join(FILE_NAME), &invalid).unwrap();
        assert!(load(&root).is_err());
        assert_eq!(fs::read_to_string(root.join(FILE_NAME)).unwrap(), invalid);
        fs::remove_dir_all(root).unwrap();
    }
    #[cfg(windows)]
    #[test]
    fn legacy_backup_tokens_are_protected_and_recoverable() {
        let root = std::env::temp_dir().join(format!("bitchord-settings-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();
        let original = json!({"scrobbling":{"session":"private-old-session"}});
        for name in [
            "desktop-state.json",
            "desktop-state.before-import-1.json",
            "desktop-state.tmp",
        ] {
            fs::write(root.join(name), original.to_string()).unwrap();
        }
        secure_legacy_copies(&root).unwrap();
        for name in [
            "desktop-state.json",
            "desktop-state.before-import-1.json",
            "desktop-state.tmp",
        ] {
            let disk = fs::read_to_string(root.join(name)).unwrap();
            assert!(!disk.contains("private-old-session"));
            assert_eq!(
                decode(serde_json::from_str(&disk).unwrap()).unwrap(),
                original
            );
        }
        fs::remove_dir_all(root).unwrap();
    }
}
