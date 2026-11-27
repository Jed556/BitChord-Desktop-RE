use base64::Engine;
use des::{
    cipher::{BlockDecrypt, KeyInit},
    Des,
};

/// Decode the legacy DES envelope used by JioSaavn's own catalogue API.
/// This is protocol compatibility, not encryption for any app-owned data.
#[tauri::command]
pub fn desktop_jiosaavn_decrypt(encrypted: String) -> Result<String, String> {
    let compact: String = encrypted.chars().filter(|c| !c.is_whitespace()).collect();
    let mut bytes = base64::engine::general_purpose::STANDARD
        .decode(compact)
        .map_err(|_| "Invalid JioSaavn media encoding")?;
    if bytes.is_empty() || bytes.len() % 8 != 0 || bytes.len() > 16_384 {
        return Err("Invalid JioSaavn media envelope".into());
    }
    let cipher = Des::new(b"38346591".into());
    for block in bytes.chunks_exact_mut(8) {
        cipher.decrypt_block(block.into());
    }
    let padding = *bytes.last().ok_or("Empty JioSaavn media envelope")? as usize;
    if !(1..=8).contains(&padding)
        || !bytes[bytes.len() - padding..]
            .iter()
            .all(|b| *b as usize == padding)
    {
        return Err("Invalid JioSaavn media padding".into());
    }
    bytes.truncate(bytes.len() - padding);
    let decoded = String::from_utf8(bytes).map_err(|_| "Invalid JioSaavn media address")?;
    let decoded = decoded.trim();
    let url = url::Url::parse(decoded).map_err(|_| "Invalid JioSaavn media address")?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none() {
        return Err("Unsupported JioSaavn media address".into());
    }
    Ok(decoded.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_a_known_des_ecb_pkcs5_media_url() {
        let encrypted = "ID2ieOjCrwdZ1xQ7dJUnHIRTnJ7wtrF84nWBwalU1hJFqvsPVsXnf2Cy+YMVrCH+";
        assert_eq!(
            desktop_jiosaavn_decrypt(encrypted.into()).unwrap(),
            "https://cdn.example.com/song_96.mp4?token=test"
        );
    }

    #[test]
    fn rejects_invalid_envelopes_without_panicking() {
        for value in [
            "",
            "%%%",
            "AA==",
            "AAAAAAAAAAA=",
            "AAAAAAAAAAAAAAAAAAAAAA==",
        ] {
            assert!(desktop_jiosaavn_decrypt(value.into()).is_err());
        }
    }
}
