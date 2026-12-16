#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod audio;
mod automix;
mod backend;
mod discord;
mod jiosaavn;
mod library;
mod manifest;
mod memory;
mod providers;
mod scrobbling;
mod settings;
mod shell;
mod storage;
mod system;
mod updates;
use std::{
    fs,
    path::PathBuf,
    sync::atomic::{AtomicU64, Ordering},
};
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_opener::OpenerExt;

pub const PROFILE_ID: [u8; 16] = [
    0x42, 0x69, 0x74, 0x43, 0x68, 0x6f, 0x72, 0x64, 0x54, 0x61, 0x75, 0x72, 0x69, 0x31, 0x38, 0x31,
];
pub const WEBVIEW_BROWSER_ARGS: &str = "--disable-features=HardwareMediaKeyHandling,msWebOOUI,msPdfOOUI,msSmartScreenProtection,BackForwardCache,Prerender2,OptimizationHints,MediaRouter,Translate,AutofillServerCommunication,InterestFeedContentSuggestions,OptimizationGuideModelDownloading --disable-component-update --disable-extensions --disable-sync --disable-default-apps --disk-cache-size=33554432 --media-cache-size=16777216 --js-flags=--max-semi-space-size=8";
static WINDOW_ID: AtomicU64 = AtomicU64::new(1);

struct DesktopPaths {
    profile: PathBuf,
}

const INIT: &str = r#"
if (['tauri.localhost', 'localhost'].includes(location.hostname)) {
  const invoke = (command, args) => window.__TAURI_INTERNALS__.invoke(command, args);
  window.__BITCHORD_DESKTOP__ = {
    version: '1.9.1',
    signIn: (provider) => invoke('desktop_sign_in', { provider }),
  };
  window.open = (url) => {
    try { void invoke('desktop_open_url', { url: new URL(url, location.href).href }); } catch {}
    return null;
  };
  document.addEventListener('click', (event) => {
    const a = event.target.closest?.('a[href]');
    if (a && a.target === '_blank' && /^https?:/.test(a.href)) {
      event.preventDefault();
      void invoke('desktop_open_url', { url: a.href });
    }
  });
  document.addEventListener('contextmenu', (event) => event.preventDefault());
}
"#;

fn verify_main(window: &tauri::WebviewWindow) -> Result<(), String> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("Only the music player can open client windows".into())
    }
}

fn notify_auth_changed(app: &tauri::AppHandle) {
    providers::invalidate_youtube_cache(app);
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.eval("window.dispatchEvent(new Event('bitchord:auth-changed'))");
    }
}

fn open_client_window(app: &tauri::AppHandle, url: url::Url) -> Result<(), String> {
    if !matches!(url.scheme(), "https" | "http") {
        return Err("Unsupported link type".into());
    }
    if let Some(existing) = app.get_webview_window("signin") {
        existing.navigate(url).map_err(|e| e.to_string())?;
        existing.show().map_err(|e| e.to_string())?;
        existing.set_focus().map_err(|e| e.to_string())?;
        return Ok(());
    }
    let paths = app.state::<DesktopPaths>();
    let app_handle = app.clone();
    let load_handle = app.clone();
    WebviewWindowBuilder::new(app, "signin", WebviewUrl::External(url))
        .title("Sign in to BitChord")
        .inner_size(980.0, 760.0)
        .min_inner_size(520.0, 500.0)
        .user_agent(providers::USER_AGENT)
        .additional_browser_args(WEBVIEW_BROWSER_ARGS)
        .data_directory(paths.profile.clone())
        .data_store_identifier(PROFILE_ID)
        .initialization_script(providers::SPOTIFY_HOOK)
        .on_page_load(move |_, payload| {
            if matches!(payload.event(), tauri::webview::PageLoadEvent::Finished)
                && matches!(
                    payload.url().host_str(),
                    Some("music.youtube.com" | "www.youtube.com" | "open.spotify.com")
                )
            {
                notify_auth_changed(&load_handle);
            }
        })
        .on_new_window(move |url, _| {
            let app = app_handle.clone();
            tauri::async_runtime::spawn(async move {
                let _ = open_popup(&app, url);
            });
            tauri::webview::NewWindowResponse::Deny
        })
        .build()
        .map_err(|e| e.to_string())?;
    Ok(())
}

fn open_popup(app: &tauri::AppHandle, url: url::Url) -> Result<(), String> {
    if !matches!(url.scheme(), "https" | "http") {
        return Err("Unsupported link".into());
    }
    let paths = app.state::<DesktopPaths>();
    let label = format!("popup-{}", WINDOW_ID.fetch_add(1, Ordering::Relaxed));
    WebviewWindowBuilder::new(app, label, WebviewUrl::External(url))
        .title("BitChord")
        .inner_size(980.0, 760.0)
        .user_agent(providers::USER_AGENT)
        .additional_browser_args(WEBVIEW_BROWSER_ARGS)
        .data_directory(paths.profile.clone())
        .data_store_identifier(PROFILE_ID)
        .initialization_script(providers::SPOTIFY_HOOK)
        .build()
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
async fn desktop_sign_in(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    provider: String,
) -> Result<(), String> {
    verify_main(&window)?;
    if !["youtube", "spotify"].contains(&provider.as_str()) {
        return Err("Unknown account provider".into());
    }
    providers::save_connection(
        &app.state::<backend::Backend>(),
        &provider,
        serde_json::json!(true),
    )?;
    let url = match provider.as_str() {
        "youtube" => "https://accounts.google.com/ServiceLogin?ltmpl=music&service=youtube&passive=true&continue=https%3A%2F%2Fmusic.youtube.com%2F",
        "spotify" => "https://accounts.spotify.com/login?continue=https%3A%2F%2Fopen.spotify.com%2F",
        _ => return Err("Unknown account provider".into()),
    };
    open_client_window(&app, url.parse().map_err(|_| "Invalid provider URL")?)
}

#[tauri::command]
async fn desktop_open_url(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    url: String,
) -> Result<(), String> {
    verify_main(&window)?;
    dispatch_link(&app, url.parse().map_err(|_| "Invalid URL")?)
}

fn dispatch_link(app: &tauri::AppHandle, url: url::Url) -> Result<(), String> {
    if !matches!(url.scheme(), "http" | "https") {
        return Err("Only web links can open outside the player".into());
    }
    // These account flows still require the client's own cookie profile.
    if matches!(
        url.host_str(),
        Some("accounts.google.com" | "accounts.spotify.com")
    ) {
        let provider = if url.host_str() == Some("accounts.google.com") {
            "youtube"
        } else {
            "spotify"
        };
        let _ = providers::save_connection(
            &app.state::<backend::Backend>(),
            provider,
            serde_json::json!(true),
        );
        return open_client_window(app, url);
    }
    app.opener()
        .open_url(url.as_str(), None::<&str>)
        .map_err(|e| e.to_string())
}

fn single_instance_enabled(args: &[String]) -> bool {
    !args.iter().any(|arg| arg == "--spotify-session-check")
}

fn main() {
    #[cfg(all(windows, feature = "portable"))]
    updates::portable::finish_handoff();
    let launch_args: Vec<String> = std::env::args().collect();
    let mut builder = tauri::Builder::default();
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    if single_instance_enabled(&launch_args) {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            // The first plugin runs before startup services or a second webview.
            shell::show_main_window(app);
        }));
    }
    builder
        .plugin(
            tauri_plugin_autostart::Builder::new()
                .app_name("BitChord")
                .build(),
        )
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(audio::AudioOutput::default())
        .manage(discord::DiscordService::default())
        .manage(providers::ProviderService::default())
        .manage(updates::UpdateState::default())
        .invoke_handler(tauri::generate_handler![
            automix::desktop_automix_analyze,
            automix::decode::desktop_automix_decode_start,
            automix::decode::desktop_automix_decode_read,
            automix::decode::desktop_automix_decode_release,
            desktop_sign_in,
            desktop_open_url,
            backend::desktop_http,
            backend::desktop_stream_size,
            jiosaavn::desktop_jiosaavn_decrypt,
            backend::desktop_media_url,
            backend::desktop_store_get,
            backend::desktop_store_put,
            backend::desktop_window,
            backend::desktop_probe,
            discord::desktop_discord,
            library::desktop_library,
            library::desktop_scan_local,
            library::desktop_file_url,
            library::desktop_start_download,
            library::desktop_pause_download,
            library::desktop_remove_download,
            library::desktop_storage,
            library::desktop_storage_action,
            audio::desktop_audio_outputs,
            audio::desktop_audio_start,
            audio::desktop_audio_write,
            audio::desktop_audio_stop,
            audio::desktop_audio_status,
            system::desktop_system_status,
            system::desktop_system_settings,
            system::desktop_startup,
            system::desktop_art_url,
            system::desktop_export_data,
            system::desktop_import_data,
            providers::desktop_provider_state,
            providers::desktop_provider_connected,
            providers::desktop_youtube_fetch,
            providers::desktop_youtube_channel,
            providers::desktop_spotify_query,
            scrobbling::desktop_scrobbling,
            scrobbling::desktop_scrobble_configure,
            scrobbling::desktop_scrobble_login,
            scrobbling::desktop_scrobble,
            scrobbling::desktop_scrobble_love,
            providers::desktop_provider_token,
            shell::desktop_set_backdrop,
            shell::desktop_shell_sync,
            memory::desktop_trim_idle_memory,
            updates::desktop_update_prepare,
            updates::desktop_update_download,
            updates::desktop_update_install,
            updates::desktop_update_complete,
            updates::desktop_update_resume
        ])
        .setup(|app| {
            backend::install(app.handle())?;
            app.state::<updates::UpdateState>()
                .set_resume(updates::load_resume(app.handle(), env!("CARGO_PKG_VERSION")));
            app.manage(automix::decode::DecodeService::default());
            let args: Vec<_> = std::env::args().collect();
            let spotify_check = args.iter().position(|arg| arg == "--spotify-session-check");
            if spotify_check.is_none() {
                library::install(app.handle())?;
            }
            let data = app
                .state::<backend::Backend>()
                .path
                .parent()
                .ok_or("No app data folder")?
                .to_path_buf();

            let profile = data.join("WebView2");
            fs::create_dir_all(&profile)?;
            app.manage(DesktopPaths {
                profile: profile.clone(),
            });
            if let Some(index) = spotify_check {
                let output = args
                    .get(index + 1)
                    .ok_or("Spotify check requires an output JSON path")?
                    .clone();
                // A blank hidden view supplies the shared cookie store without
                // loading the player, its queue, or a second audio session.
                WebviewWindowBuilder::new(
                    app,
                    "main",
                    WebviewUrl::External("about:blank".parse()?),
                )
                .title("BitChord Spotify check")
                .visible(false)
                .skip_taskbar(true)
                .additional_browser_args(WEBVIEW_BROWSER_ARGS)
                .data_directory(profile)
                .data_store_identifier(PROFILE_ID)
                .build()?;
                let handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    let report = providers::spotify_session_diagnostics(&handle).await;
                    let success = report["signedIn"] == true
                        && report["hasUserProfile"] == true
                        && report["helperClosed"] == true;
                    let written = serde_json::to_vec_pretty(&report)
                        .ok()
                        .is_some_and(|json| fs::write(&output, json).is_ok());
                    handle.exit(if success && written { 0 } else { 1 });
                });
                return Ok(());
            }
            let handle = app.handle().clone();
            let main = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("BitChord")
                .inner_size(1280.0, 840.0)
                .min_inner_size(780.0, 560.0)
                .decorations(false)
                .transparent(true)
                .shadow(true)
                .additional_browser_args(WEBVIEW_BROWSER_ARGS)
                .data_directory(profile)
                .use_https_scheme(true)
                .data_store_identifier(PROFILE_ID)
                .initialization_script(INIT)
                .on_new_window(move |url, _| {
                    let app = handle.clone();
                    tauri::async_runtime::spawn(async move {
                        let _ = dispatch_link(&app, url);
                    });
                    tauri::webview::NewWindowResponse::Deny
                })
                .build()?;
            let backend = app.state::<backend::Backend>();
            let initial_backdrop = backend
                .preference("windowBackdrop")
                .as_str()
                .unwrap_or("OFF")
                .to_owned();
            let liquid_glass_active = backend
                .preference("liquidGlass")
                .as_bool()
                .unwrap_or(false)
                && !backend
                    .preference("reduceDynamicBlur")
                    .as_bool()
                    .unwrap_or(false)
                && !backend
                    .preference("glassPerformance")
                    .as_bool()
                    .unwrap_or(false);
            if initial_backdrop != "OFF" && !liquid_glass_active {
                shell::apply_window_backdrop(&main, &initial_backdrop, None);
            }
            if std::env::args().any(|arg| arg == "--inspect") {
                main.open_devtools();
            }
            shell::install_tray(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main" {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    let backend = window.app_handle().state::<backend::Backend>();
                    let stop_on_close = backend
                        .preference("stopMusicOnClose")
                        .as_bool()
                        .unwrap_or(false);
                    let tray_enabled = backend
                        .preference("trayIconEnabled")
                        .as_bool()
                        .unwrap_or(true);
                    if !stop_on_close && tray_enabled {
                        api.prevent_close();
                        let _ = window.hide();
                        if let Some(main_win) = window.app_handle().get_webview_window("main") {
                            memory::set_window_low_memory(&main_win, true);
                        }
                    }
                }
                if matches!(event, tauri::WindowEvent::Resized(_)) {
                    if let Some(main_win) = window.app_handle().get_webview_window("main") {
                        if window.is_minimized().unwrap_or(false) {
                            let backend = window.app_handle().state::<backend::Backend>();
                            let minimize_to_tray = backend
                                .preference("minimizeToTray")
                                .as_bool()
                                .unwrap_or(false);
                            let tray_enabled = backend
                                .preference("trayIconEnabled")
                                .as_bool()
                                .unwrap_or(true);
                            if minimize_to_tray && tray_enabled {
                                let _ = window.hide();
                            }
                            memory::set_window_low_memory(&main_win, true);
                        } else if window.is_visible().unwrap_or(false) {
                            memory::set_window_low_memory(&main_win, false);
                        }
                    }
                }
                if let tauri::WindowEvent::Focused(focused) = event {
                    if let Some(main_win) = window.app_handle().get_webview_window("main") {
                        let _ = main_win.eval(format!(
                            "window.dispatchEvent(new CustomEvent('bitchord:window-focus', {{ detail: {{ focused: {} }} }}))",
                            if *focused { "true" } else { "false" }
                        ));
                        if *focused
                            && !window.is_minimized().unwrap_or(false)
                            && window.is_visible().unwrap_or(false)
                        {
                            memory::restore_normal_memory_if_idle(&main_win);
                            memory::set_window_low_memory(&main_win, false);
                        }
                    }
                }
            }
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                window.app_handle().exit(0);
            }
            if (window.label() == "signin" || window.label().starts_with("popup-"))
                && matches!(
                    event,
                    tauri::WindowEvent::CloseRequested { .. } | tauri::WindowEvent::Destroyed
                )
            {
                notify_auth_changed(window.app_handle());
            }
        })
        .build(tauri::generate_context!())
        .expect("Unable to start BitChord")
        .run(|app, event| {
            #[cfg(target_os = "macos")]
            if matches!(event, tauri::RunEvent::Reopen { .. }) {
                shell::show_main_window(app);
            }
            #[cfg(not(target_os = "macos"))]
            let _ = (app, event);
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn single_instance_runs_for_app_launches_but_skips_spotify_session_check() {
        assert!(single_instance_enabled(&["BitChord".into()]));
        assert!(single_instance_enabled(&[
            "BitChord".into(),
            "--inspect".into(),
        ]));
        assert!(single_instance_enabled(&[
            "BitChord".into(),
            "--smoke-test".into(),
        ]));
        assert!(!single_instance_enabled(&[
            "BitChord".into(),
            "--spotify-session-check".into(),
            "out.json".into(),
        ]));
    }
}
