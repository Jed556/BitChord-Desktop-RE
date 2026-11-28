use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};

static LOW_MEMORY: AtomicBool = AtomicBool::new(false);
static IDLE_LOW_MEMORY: AtomicBool = AtomicBool::new(false);
static WEBVIEW_HIDDEN: AtomicBool = AtomicBool::new(false);
static TRIM_GENERATION: AtomicU64 = AtomicU64::new(0);

pub(crate) fn transition_memory_mode(current: &AtomicBool, low: bool) -> bool {
    current.swap(low, Ordering::AcqRel) != low
}

pub(crate) fn should_hide_webview(low: bool, window_visible: bool) -> bool {
    low && !window_visible
}

pub(crate) fn should_pulse_low_memory(window_focused: bool) -> bool {
    window_focused
}

#[cfg(windows)]
unsafe fn apply_webview_memory_level(
    controller: &webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Controller,
    low: bool,
) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
        COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
    };
    use windows::core::Interface;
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
}

#[cfg(windows)]
fn set_webview_memory_level(window: &tauri::WebviewWindow, low: bool) {
    let _ = window.with_webview(move |webview| unsafe {
        let controller = webview.controller();
        apply_webview_memory_level(&controller, low);
    });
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
        if !low && IDLE_LOW_MEMORY.swap(false, Ordering::AcqRel) {
            TRIM_GENERATION.fetch_add(1, Ordering::AcqRel);
            #[cfg(windows)]
            set_webview_memory_level(window, false);
        }
        #[cfg(windows)]
        if !low && WEBVIEW_HIDDEN.swap(false, Ordering::AcqRel) {
            let _ = window.with_webview(|webview| unsafe {
                let _ = webview.controller().SetIsVisible(true);
            });
        }
        return;
    }
    IDLE_LOW_MEMORY.store(false, Ordering::Release);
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
            let controller = webview.controller();
            let _ = controller.SetIsVisible(!hide_webview);
            apply_webview_memory_level(&controller, low);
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

pub fn restore_normal_memory_if_idle(window: &tauri::WebviewWindow) {
    if LOW_MEMORY.load(Ordering::Acquire) {
        return;
    }
    if IDLE_LOW_MEMORY.swap(false, Ordering::AcqRel) {
        TRIM_GENERATION.fetch_add(1, Ordering::AcqRel);
        #[cfg(windows)]
        set_webview_memory_level(window, false);
        #[cfg(not(windows))]
        let _ = window;
    }
}

pub fn trim_idle_memory(window: &tauri::WebviewWindow) {
    if LOW_MEMORY.load(Ordering::Acquire) {
        return;
    }
    trim_current_process_working_set();

    #[cfg(windows)]
    {
        let focused = window.is_focused().unwrap_or(true);
        let gen = TRIM_GENERATION
            .fetch_add(1, Ordering::AcqRel)
            .wrapping_add(1);
        IDLE_LOW_MEMORY.store(true, Ordering::Release);
        set_webview_memory_level(window, true);

        if should_pulse_low_memory(focused) {
            let win = window.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_millis(1500)).await;
                if !LOW_MEMORY.load(Ordering::Acquire)
                    && TRIM_GENERATION.load(Ordering::Acquire) == gen
                    && win.is_focused().unwrap_or(true)
                    && IDLE_LOW_MEMORY.swap(false, Ordering::AcqRel)
                {
                    set_webview_memory_level(&win, false);
                }
            });
        }
    }
    #[cfg(not(windows))]
    let _ = window;
}

#[tauri::command]
pub fn desktop_trim_idle_memory(window: tauri::WebviewWindow) {
    trim_idle_memory(&window);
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

    #[test]
    fn pulses_low_memory_only_when_window_is_focused() {
        assert!(should_pulse_low_memory(true));
        assert!(!should_pulse_low_memory(false));
    }

    #[test]
    fn idle_low_memory_transitions_deduplicate_and_reset() {
        let idle = AtomicBool::new(false);
        assert!(transition_memory_mode(&idle, true));
        assert!(!transition_memory_mode(&idle, true));
        assert!(idle.swap(false, Ordering::AcqRel));
        assert!(!idle.swap(false, Ordering::AcqRel));
    }
}
