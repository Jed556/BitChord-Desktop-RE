use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};

static LOW_MEMORY: AtomicBool = AtomicBool::new(false);
static IDLE_LOW_MEMORY: AtomicBool = AtomicBool::new(false);
static TRIM_GENERATION: AtomicU64 = AtomicU64::new(0);

pub(crate) fn transition_memory_mode(current: &AtomicBool, low: bool) -> bool {
    current.swap(low, Ordering::AcqRel) != low
}

#[cfg(any(windows, test))]
struct WebviewMemoryPolicy {
    hide_controller: bool,
    low_memory: bool,
}

#[cfg(any(windows, test))]
fn webview_memory_policy(
    background: bool,
    idle: bool,
    window_visible: bool,
    native_audio: bool,
) -> WebviewMemoryPolicy {
    let in_tray = background && !window_visible;
    // Keep the controller visible to feed CPAL from the AudioWorklet even
    // when requesting a lower WebView2 memory target in the tray.
    WebviewMemoryPolicy {
        hide_controller: in_tray && !native_audio,
        low_memory: in_tray || ((background || idle) && !native_audio),
    }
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
pub(crate) fn sync_webview_memory(window: &tauri::WebviewWindow) {
    use tauri::Manager;
    let main = window.clone();
    let _ = window.with_webview(move |webview| unsafe {
        // Read the current route and window state on the UI thread so queued
        // route changes and tray restores cannot apply a stale policy.
        let policy = webview_memory_policy(
            LOW_MEMORY.load(Ordering::Acquire),
            IDLE_LOW_MEMORY.load(Ordering::Acquire),
            main.is_visible().unwrap_or(true),
            main.state::<crate::audio::AudioOutput>().has_session(),
        );
        let controller = webview.controller();
        let _ = controller.SetIsVisible(!policy.hide_controller);
        apply_webview_memory_level(&controller, policy.low_memory);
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
    if !transition_memory_mode(&LOW_MEMORY, low) {
        if !low && IDLE_LOW_MEMORY.swap(false, Ordering::AcqRel) {
            TRIM_GENERATION.fetch_add(1, Ordering::AcqRel);
            #[cfg(windows)]
            sync_webview_memory(window);
        }
        #[cfg(windows)]
        if low {
            // A minimized window can subsequently be hidden to the tray.
            sync_webview_memory(window);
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
        sync_webview_memory(window);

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
        sync_webview_memory(window);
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
        sync_webview_memory(window);

        if should_pulse_low_memory(focused) {
            let win = window.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_millis(1500)).await;
                if !LOW_MEMORY.load(Ordering::Acquire)
                    && TRIM_GENERATION.load(Ordering::Acquire) == gen
                    && win.is_focused().unwrap_or(true)
                    && IDLE_LOW_MEMORY.swap(false, Ordering::AcqRel)
                {
                    sync_webview_memory(&win);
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
    fn native_output_keeps_controller_visible_and_requests_low_memory_only_in_tray() {
        for (background, idle, visible, low) in [
            (false, true, true, false),
            (true, false, true, false),
            (true, false, false, true),
            (false, false, false, false), // restore before showing the window
            (false, false, true, false),
        ] {
            let policy = webview_memory_policy(background, idle, visible, true);
            assert!(!policy.hide_controller);
            assert_eq!(policy.low_memory, low);
        }
    }

    #[test]
    fn system_output_trims_in_background_and_only_hides_the_controller_in_the_tray() {
        for (background, idle, visible, hide, low) in [
            (true, false, false, true, true),
            (true, false, true, false, true),
            (false, true, true, false, true),
            (false, false, false, false, false), // restore before showing the window
        ] {
            let policy = webview_memory_policy(background, idle, visible, false);
            assert_eq!(policy.hide_controller, hide);
            assert_eq!(policy.low_memory, low);
        }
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
