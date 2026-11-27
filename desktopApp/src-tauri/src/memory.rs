use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};

static LOW_MEMORY: AtomicBool = AtomicBool::new(false);
static WEBVIEW_HIDDEN: AtomicBool = AtomicBool::new(false);
static TRIM_GENERATION: AtomicU64 = AtomicU64::new(0);

pub(crate) fn transition_memory_mode(current: &AtomicBool, low: bool) -> bool {
    current.swap(low, Ordering::AcqRel) != low
}

pub(crate) fn should_hide_webview(low: bool, window_visible: bool) -> bool {
    low && !window_visible
}

pub fn trim_current_process_working_set() {
    #[cfg(windows)]
    unsafe {
        use windows::Win32::System::Threading::{GetCurrentProcess, SetProcessWorkingSetSize};
        let _ = SetProcessWorkingSetSize(GetCurrentProcess(), usize::MAX, usize::MAX);
    }
}

pub fn set_window_low_memory(window: &tauri::WebviewWindow, low: bool) {
    #[cfg(windows)]
    let hide_webview = should_hide_webview(low, window.is_visible().unwrap_or(true));

    if !transition_memory_mode(&LOW_MEMORY, low) {
        #[cfg(windows)]
        if !low && WEBVIEW_HIDDEN.swap(false, Ordering::AcqRel) {
            let _ = window.with_webview(|webview| unsafe {
                let _ = webview.controller().SetIsVisible(true);
            });
        }
        return;
    }
    let gen = TRIM_GENERATION
        .fetch_add(1, Ordering::AcqRel)
        .wrapping_add(1);

    let _ = window.eval(format!(
        "window.dispatchEvent(new CustomEvent('bitchord:window-visibility', {{ detail: {{ hidden: {} }} }}))",
        if low { "true" } else { "false" }
    ));

    #[cfg(windows)]
    {
        WEBVIEW_HIDDEN.store(hide_webview, Ordering::Release);
        let _ = window.with_webview(move |webview| unsafe {
            use webview2_com::Microsoft::Web::WebView2::Win32::{
                ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
                COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
            };
            use windows::core::Interface;
            let controller = webview.controller();
            let _ = controller.SetIsVisible(!hide_webview);
            if let Ok(core) = controller.CoreWebView2() {
                if let Ok(core19) = core.cast::<ICoreWebView2_19>() {
                    let level = if low {
                        COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
                    } else {
                        COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
                    };
                    let _ = core19.SetMemoryUsageTargetLevel(level);
                }
            }
        });

        if low {
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_secs(2)).await;
                loop {
                    if !LOW_MEMORY.load(Ordering::Acquire)
                        || TRIM_GENERATION.load(Ordering::Acquire) != gen
                    {
                        break;
                    }
                    trim_current_process_working_set();
                    tokio::time::sleep(std::time::Duration::from_secs(60)).await;
                }
            });
        }
    }
    #[cfg(not(windows))]
    let _ = gen;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn transition_memory_mode_deduplicates_identical_states() {
        let state = AtomicBool::new(false);
        assert!(!transition_memory_mode(&state, false));
        assert!(transition_memory_mode(&state, true));
        assert!(!transition_memory_mode(&state, true));
        assert!(transition_memory_mode(&state, false));
        assert!(!transition_memory_mode(&state, false));
    }

    #[test]
    fn hides_webview_only_when_entering_low_memory_and_window_is_hidden() {
        assert!(!should_hide_webview(false, false));
        assert!(!should_hide_webview(false, true));
        assert!(!should_hide_webview(true, true));
        assert!(should_hide_webview(true, false));
    }
}
