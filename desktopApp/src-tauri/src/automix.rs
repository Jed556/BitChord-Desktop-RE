use std::ffi::{c_char, CStr};

pub mod decode;

extern "C" {
    fn bc_analyze(samples: *const f32, count: usize) -> *mut c_char;
    fn bc_free(value: *mut c_char);
}

fn analyze(bytes: &[u8]) -> Result<serde_json::Value, String> {
    // Fixed mono Float32 at 11,025 Hz. Bound memory and work before entering C++.
    if bytes.is_empty() || bytes.len() % 4 != 0 || bytes.len() > 11025 * 4 * 1200 {
        return Err("Automix structural analysis supports up to 20 minutes of mono PCM".into());
    }
    let samples: Vec<f32> = bytes
        .chunks_exact(4)
        .map(|b| f32::from_le_bytes(b.try_into().unwrap()))
        .collect();
    if samples.iter().any(|v| !v.is_finite() || v.abs() > 32.0) {
        return Err("Invalid Automix PCM samples".into());
    }
    // C++ owns its result buffer; copy/parse before releasing it on every path.
    unsafe {
        let ptr = bc_analyze(samples.as_ptr(), samples.len());
        if ptr.is_null() {
            return Err("Automix structural analysis failed".into());
        }
        let parsed =
            serde_json::from_slice(CStr::from_ptr(ptr).to_bytes()).map_err(|e| e.to_string());
        bc_free(ptr);
        parsed
    }
}

#[tauri::command]
pub async fn desktop_automix_analyze(
    window: tauri::WebviewWindow,
    request: tauri::ipc::Request<'_>,
) -> Result<serde_json::Value, String> {
    super::verify_main(&window)?;
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("Expected binary Automix PCM".into());
    };
    let bytes = bytes.clone();
    let result = tauri::async_runtime::spawn_blocking(move || analyze(&bytes))
        .await
        .map_err(|e| e.to_string())?;
    crate::memory::trim_current_process_working_set();
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_invalid_pcm() {
        assert!(analyze(&[]).is_err());
        assert!(analyze(&[0, 1, 2]).is_err());
        assert!(analyze(&f32::NAN.to_le_bytes()).is_err());
    }
    #[test]
    fn returns_quiet_energy_for_silence() {
        let result = analyze(&vec![0; 11025 * 4 * 5]).unwrap();
        assert_eq!(result["duration"], 5.0);
        assert!(result["energyCurve"].is_array());
        assert!(result["energyCurve"]
            .as_array()
            .unwrap()
            .iter()
            .all(|p| p["e"].as_f64() == Some(0.0)));
    }
}
