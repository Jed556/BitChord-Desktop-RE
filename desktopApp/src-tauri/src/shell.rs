use serde::Deserialize;
use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent},
    utils::config::WindowEffectsConfig,
    window::Effect,
    AppHandle, Manager, WebviewWindow, Wry,
};

#[derive(Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct ShellSyncPayload {
    pub title: String,
    pub artist: String,
    pub album: String,
    pub artwork_url: Option<String>,
    pub playing: bool,
    pub has_track: bool,
    pub position_ms: i64,
    pub duration_ms: i64,
    pub discord_rpc_enabled: bool,
    pub tray_visible: bool,
}

pub struct TrayHandles {
    pub tray: TrayIcon,
    pub now_playing: MenuItem<Wry>,
    pub play_pause: MenuItem<Wry>,
    pub next: MenuItem<Wry>,
    pub previous: MenuItem<Wry>,
    pub discord_rpc: CheckMenuItem<Wry>,
}

pub fn dispatch(app: &AppHandle, event: &str) {
    if let Some(w) = app.get_webview_window("main") {
        let script = format!("window.dispatchEvent(new Event('{event}'))");
        let _ = w.eval(&script);
    }
}

pub fn show_main_window(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        crate::memory::set_window_low_memory(&w, false);
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

pub fn format_now_playing_label(title: &str, artist: &str, has_track: bool) -> String {
    if !has_track || title.trim().is_empty() {
        return "Not playing".into();
    }
    let label = if artist.trim().is_empty() {
        title.trim().to_owned()
    } else {
        format!("{} - {}", title.trim(), artist.trim())
    };
    if label.chars().count() > 64 {
        let shortened: String = label.chars().take(63).collect();
        format!("{shortened}…")
    } else {
        label
    }
}

pub fn format_tray_tooltip(title: &str, artist: &str, has_track: bool) -> String {
    if has_track && !title.trim().is_empty() {
        let np_text = format_now_playing_label(title, artist, has_track);
        format!("BitChord • {np_text}")
    } else {
        "BitChord".into()
    }
}

pub fn install_tray(app: &mut tauri::App) -> tauri::Result<()> {
    let now_playing = MenuItem::with_id(app, "now_playing", "Not playing", false, None::<&str>)?;
    let sep_top = PredefinedMenuItem::separator(app)?;
    let play_pause = MenuItem::with_id(app, "play", "Play", false, None::<&str>)?;
    let next = MenuItem::with_id(app, "next", "Next", false, None::<&str>)?;
    let previous = MenuItem::with_id(app, "previous", "Previous", false, None::<&str>)?;
    let sep_discord = PredefinedMenuItem::separator(app)?;
    let discord_rpc = CheckMenuItem::with_id(
        app,
        "discord_rpc",
        "Discord Rich Presence",
        true,
        false,
        None::<&str>,
    )?;
    let sep_mid = PredefinedMenuItem::separator(app)?;
    let show = MenuItem::with_id(app, "show", "Open BitChord", true, None::<&str>)?;
    let settings = MenuItem::with_id(app, "settings", "Settings", true, None::<&str>)?;
    let sep_bottom = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", "Quit BitChord", true, None::<&str>)?;

    let menu = Menu::with_items(
        app,
        &[
            &now_playing,
            &sep_top,
            &play_pause,
            &next,
            &previous,
            &sep_discord,
            &discord_rpc,
            &sep_mid,
            &show,
            &settings,
            &sep_bottom,
            &quit,
        ],
    )?;

    let mut builder = TrayIconBuilder::with_id("bitchord")
        .tooltip("BitChord")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "play" => dispatch(app, "bitchord:toggle-play"),
            "next" => dispatch(app, "bitchord:media-next"),
            "previous" => dispatch(app, "bitchord:media-previous"),
            "discord_rpc" => dispatch(app, "bitchord:toggle-discord-rpc"),
            "show" => show_main_window(app),
            "settings" => {
                show_main_window(app);
                dispatch(app, "bitchord:navigate-settings");
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if matches!(
                event,
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                }
            ) {
                show_main_window(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    let tray = builder.build(app)?;
    let visible = app
        .state::<crate::backend::Backend>()
        .preference("trayIconEnabled")
        .as_bool()
        .unwrap_or(true);
    let _ = tray.set_visible(visible);

    app.manage(TrayHandles {
        tray,
        now_playing,
        play_pause,
        next,
        previous,
        discord_rpc,
    });
    Ok(())
}

pub fn apply_window_backdrop(
    window: &WebviewWindow,
    backdrop: &str,
    theme: Option<tauri::Theme>,
) -> bool {
    let normalized = backdrop.trim().to_ascii_uppercase();
    let effects = match normalized.as_str() {
        "MICA" => Some(WindowEffectsConfig {
            effects: vec![Effect::Mica, Effect::UnderWindowBackground],
            ..Default::default()
        }),
        "ACRYLIC" => Some(WindowEffectsConfig {
            effects: vec![Effect::Acrylic, Effect::HudWindow],
            ..Default::default()
        }),
        _ => None,
    };
    let effects_ok = window.set_effects(effects).is_ok();

    #[cfg(windows)]
    {
        if let Ok(hwnd) = window.hwnd() {
            let dark = matches!(
                theme.or_else(|| window.theme().ok()),
                Some(tauri::Theme::Dark)
            );
            let dwm_ok = win_shell::set_dwm_backdrop(hwnd, &normalized, dark);
            return dwm_ok || effects_ok;
        }
    }

    #[cfg(not(windows))]
    let _ = theme;

    effects_ok
}

#[tauri::command]
pub async fn desktop_set_backdrop(
    window: WebviewWindow,
    backdrop: String,
    theme: String,
) -> Result<bool, String> {
    super::verify_main(&window)?;
    let theme = match theme.as_str() {
        "light" => tauri::Theme::Light,
        "dark" => tauri::Theme::Dark,
        _ => return Err("Invalid window theme".into()),
    };
    window
        .set_theme(Some(theme.clone()))
        .map_err(|e| e.to_string())?;
    Ok(apply_window_backdrop(&window, &backdrop, Some(theme)))
}

#[tauri::command]
pub async fn desktop_shell_sync(
    app: AppHandle,
    window: WebviewWindow,
    state: ShellSyncPayload,
) -> Result<(), String> {
    super::verify_main(&window)?;
    if let Some(handles) = app.try_state::<TrayHandles>() {
        let np_text = format_now_playing_label(&state.title, &state.artist, state.has_track);
        let _ = handles.now_playing.set_text(&np_text);
        let _ = handles
            .play_pause
            .set_text(if state.playing { "Pause" } else { "Play" });
        let _ = handles.play_pause.set_enabled(state.has_track);
        let _ = handles.next.set_enabled(state.has_track);
        let _ = handles.previous.set_enabled(state.has_track);
        let _ = handles.discord_rpc.set_checked(state.discord_rpc_enabled);
        let tooltip = format_tray_tooltip(&state.title, &state.artist, state.has_track);
        let _ = handles.tray.set_tooltip(Some(&tooltip));
        let _ = handles.tray.set_visible(state.tray_visible);
    }

    #[cfg(windows)]
    {
        let app_clone = app.clone();
        let win_clone = window.clone();
        let _ = window.run_on_main_thread(move || {
            if let Ok(hwnd) = win_clone.hwnd() {
                win_shell::sync_main_thread(&app_clone, hwnd, &state);
            }
        });
    }

    Ok(())
}

#[cfg(windows)]
pub mod win_shell {
    use super::{dispatch, ShellSyncPayload};
    use std::cell::RefCell;
    use std::sync::OnceLock;
    use tauri::AppHandle;
    use windows::{
        core::{h, w, BOOL, HSTRING},
        Foundation::{TimeSpan, TypedEventHandler, Uri},
        Media::{
            MediaPlaybackStatus, MediaPlaybackType, SystemMediaTransportControls,
            SystemMediaTransportControlsButton, SystemMediaTransportControlsButtonPressedEventArgs,
            SystemMediaTransportControlsTimelineProperties,
        },
        Storage::Streams::RandomAccessStreamReference,
        Win32::{
            Foundation::{HWND, LPARAM, LRESULT, TRUE, WPARAM},
            Graphics::{
                Dwm::{
                    DwmExtendFrameIntoClientArea, DwmSetWindowAttribute, DWMSBT_MAINWINDOW,
                    DWMSBT_NONE, DWMSBT_TRANSIENTWINDOW, DWMWA_SYSTEMBACKDROP_TYPE,
                    DWMWA_USE_IMMERSIVE_DARK_MODE,
                },
                Gdi::{
                    CreateBitmap, CreateDIBSection, DeleteObject, BITMAPINFO, BITMAPINFOHEADER,
                    BI_RGB, DIB_RGB_COLORS, HGDIOBJ,
                },
            },
            System::{
                Com::{
                    CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER,
                    COINIT_APARTMENTTHREADED,
                },
                WinRT::{ISystemMediaTransportControlsInterop, RoGetActivationFactory},
            },
            UI::{
                Controls::MARGINS,
                Shell::{
                    DefSubclassProc, ITaskbarList3, SetWindowSubclass, TaskbarList, THBF_DISABLED,
                    THBF_ENABLED, THBN_CLICKED, THB_FLAGS, THB_ICON, THB_TOOLTIP, THUMBBUTTON,
                },
                WindowsAndMessaging::{
                    CreateIconIndirect, RegisterWindowMessageW, HICON, ICONINFO, WM_APPCOMMAND,
                    WM_COMMAND,
                },
            },
        },
    };

    const SUBCLASS_ID: usize = 0x4243_5442;
    const ID_THUMB_PREV: u32 = 1001;
    const ID_THUMB_PLAY_PAUSE: u32 = 1002;
    const ID_THUMB_NEXT: u32 = 1003;

    const APPCOMMAND_MEDIA_NEXTTRACK: u32 = 11;
    const APPCOMMAND_MEDIA_PREVIOUSTRACK: u32 = 12;
    const APPCOMMAND_MEDIA_STOP: u32 = 13;
    const APPCOMMAND_MEDIA_PLAY_PAUSE: u32 = 14;
    const APPCOMMAND_MEDIA_PLAY: u32 = 46;
    const APPCOMMAND_MEDIA_PAUSE: u32 = 47;

    static APP_HANDLE: OnceLock<AppHandle> = OnceLock::new();
    static TASKBAR_BUTTON_CREATED_MSG: OnceLock<u32> = OnceLock::new();

    #[derive(Clone, Copy)]
    pub enum IconKind {
        Previous,
        Play,
        Pause,
        Next,
    }

    struct WinShellState {
        hwnd: isize,
        subclassed: bool,
        thumb_added: bool,
        taskbar: Option<ITaskbarList3>,
        icon_prev: HICON,
        icon_play: HICON,
        icon_pause: HICON,
        icon_next: HICON,
        smtc: Option<SystemMediaTransportControls>,
        last_playing: bool,
        last_has_track: bool,
        last_title: String,
        last_artist: String,
        last_album: String,
        last_art: Option<String>,
    }

    thread_local! {
        static SHELL_STATE: RefCell<Option<WinShellState>> = const { RefCell::new(None) };
    }

    pub fn set_dwm_backdrop(hwnd: HWND, backdrop: &str, dark: bool) -> bool {
        unsafe {
            let dark = BOOL::from(dark);
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_USE_IMMERSIVE_DARK_MODE,
                &dark as *const _ as *const _,
                std::mem::size_of::<BOOL>() as u32,
            );
            let (kind, full_glass) = match backdrop {
                "MICA" => (DWMSBT_MAINWINDOW.0, true),
                "ACRYLIC" => (DWMSBT_TRANSIENTWINDOW.0, true),
                _ => (DWMSBT_NONE.0, false),
            };
            let hr = DwmSetWindowAttribute(
                hwnd,
                DWMWA_SYSTEMBACKDROP_TYPE,
                &kind as *const _ as *const _,
                std::mem::size_of::<i32>() as u32,
            );
            let margins = if full_glass {
                MARGINS {
                    cxLeftWidth: -1,
                    cxRightWidth: -1,
                    cyTopHeight: -1,
                    cyBottomHeight: -1,
                }
            } else {
                MARGINS {
                    cxLeftWidth: 1,
                    cxRightWidth: 1,
                    cyTopHeight: 1,
                    cyBottomHeight: 1,
                }
            };
            let _ = DwmExtendFrameIntoClientArea(hwnd, &margins);
            hr.is_ok()
        }
    }

    pub fn render_glyph_pixels(size: usize, kind: IconKind) -> Vec<u32> {
        let mut pixels = vec![0u32; size * size];
        let s = size as f32;
        for y in 0..size {
            for x in 0..size {
                let fx = (x as f32 + 0.5) / s;
                let fy = (y as f32 + 0.5) / s;
                let inside = match kind {
                    IconKind::Play => {
                        fx >= 0.28 && fx <= 0.78 && (fy - 0.5).abs() <= (0.78 - fx) * 0.58
                    }
                    IconKind::Pause => {
                        fy >= 0.22
                            && fy <= 0.78
                            && ((fx >= 0.26 && fx <= 0.43) || (fx >= 0.57 && fx <= 0.74))
                    }
                    IconKind::Previous => {
                        let bar = fx >= 0.20 && fx <= 0.30 && fy >= 0.24 && fy <= 0.76;
                        let tri =
                            fx >= 0.32 && fx <= 0.78 && (fy - 0.5).abs() <= (fx - 0.32) * 0.56;
                        bar || tri
                    }
                    IconKind::Next => {
                        let bar = fx >= 0.70 && fx <= 0.80 && fy >= 0.24 && fy <= 0.76;
                        let tri =
                            fx >= 0.22 && fx <= 0.68 && (fy - 0.5).abs() <= (0.68 - fx) * 0.56;
                        bar || tri
                    }
                };
                if inside {
                    pixels[y * size + x] = 0xFF_FF_FF_FF;
                }
            }
        }
        pixels
    }

    unsafe fn create_media_icon(kind: IconKind) -> HICON {
        const SIZE: usize = 24;
        let bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: SIZE as i32,
                biHeight: -(SIZE as i32),
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut bits: *mut core::ffi::c_void = std::ptr::null_mut();
        let Ok(color_bmp) = CreateDIBSection(None, &bmi, DIB_RGB_COLORS, &mut bits, None, 0) else {
            return HICON::default();
        };
        if !bits.is_null() {
            let src = render_glyph_pixels(SIZE, kind);
            std::ptr::copy_nonoverlapping(src.as_ptr(), bits as *mut u32, SIZE * SIZE);
        }
        let mask_bmp = CreateBitmap(SIZE as i32, SIZE as i32, 1, 1, None);
        let info = ICONINFO {
            fIcon: TRUE,
            xHotspot: 0,
            yHotspot: 0,
            hbmMask: mask_bmp,
            hbmColor: color_bmp,
        };
        let icon = CreateIconIndirect(&info).unwrap_or_default();
        let _ = DeleteObject(HGDIOBJ(color_bmp.0));
        let _ = DeleteObject(HGDIOBJ(mask_bmp.0));
        icon
    }

    fn fill_tip(target: &mut [u16; 260], text: &str) {
        target.fill(0);
        for (i, ch) in text.encode_utf16().take(259).enumerate() {
            target[i] = ch;
        }
    }

    fn build_thumb_buttons(state: &WinShellState) -> [THUMBBUTTON; 3] {
        let flags = if state.last_has_track {
            THBF_ENABLED
        } else {
            THBF_DISABLED
        };
        let mask = THB_ICON | THB_TOOLTIP | THB_FLAGS;

        let mut prev = THUMBBUTTON {
            dwMask: mask,
            iId: ID_THUMB_PREV,
            hIcon: state.icon_prev,
            dwFlags: flags,
            ..Default::default()
        };
        fill_tip(&mut prev.szTip, "Previous");

        let mut play_pause = THUMBBUTTON {
            dwMask: mask,
            iId: ID_THUMB_PLAY_PAUSE,
            hIcon: if state.last_playing {
                state.icon_pause
            } else {
                state.icon_play
            },
            dwFlags: flags,
            ..Default::default()
        };
        fill_tip(
            &mut play_pause.szTip,
            if state.last_playing { "Pause" } else { "Play" },
        );

        let mut next = THUMBBUTTON {
            dwMask: mask,
            iId: ID_THUMB_NEXT,
            hIcon: state.icon_next,
            dwFlags: flags,
            ..Default::default()
        };
        fill_tip(&mut next.szTip, "Next");

        [prev, play_pause, next]
    }

    unsafe fn refresh_taskbar_buttons(state: &mut WinShellState) {
        let hwnd = HWND(state.hwnd as *mut _);
        if state.taskbar.is_none() {
            let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            if let Ok(tb) =
                CoCreateInstance::<_, ITaskbarList3>(&TaskbarList, None, CLSCTX_INPROC_SERVER)
            {
                if tb.HrInit().is_ok() {
                    state.taskbar = Some(tb);
                }
            }
        }
        let Some(ref taskbar) = state.taskbar else {
            return;
        };
        let buttons = build_thumb_buttons(state);
        if !state.thumb_added {
            if taskbar.ThumbBarAddButtons(hwnd, &buttons).is_ok() {
                state.thumb_added = true;
            }
        } else {
            let _ = taskbar.ThumbBarUpdateButtons(hwnd, &buttons);
        }
    }

    unsafe extern "system" fn window_subclass_proc(
        hwnd: HWND,
        umsg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
        _uidsubclass: usize,
        _dwrefdata: usize,
    ) -> LRESULT {
        if let Some(&tb_msg) = TASKBAR_BUTTON_CREATED_MSG.get() {
            if umsg == tb_msg && tb_msg != 0 {
                SHELL_STATE.with(|cell| {
                    if let Some(state) = cell.borrow_mut().as_mut() {
                        state.thumb_added = false;
                        unsafe { refresh_taskbar_buttons(state) };
                    }
                });
            }
        }
        if umsg == WM_COMMAND {
            let notif = ((wparam.0 >> 16) & 0xffff) as u32;
            let id = (wparam.0 & 0xffff) as u32;
            if notif == THBN_CLICKED {
                if let Some(app) = APP_HANDLE.get() {
                    match id {
                        ID_THUMB_PREV => dispatch(app, "bitchord:media-previous"),
                        ID_THUMB_PLAY_PAUSE => dispatch(app, "bitchord:toggle-play"),
                        ID_THUMB_NEXT => dispatch(app, "bitchord:media-next"),
                        _ => {}
                    }
                    return LRESULT(0);
                }
            }
        } else if umsg == WM_APPCOMMAND {
            let cmd = ((lparam.0 >> 16) & 0xfff) as u32;
            if let Some(app) = APP_HANDLE.get() {
                let handled = match cmd {
                    APPCOMMAND_MEDIA_PLAY_PAUSE => {
                        dispatch(app, "bitchord:toggle-play");
                        true
                    }
                    APPCOMMAND_MEDIA_PLAY => {
                        dispatch(app, "bitchord:media-play");
                        true
                    }
                    APPCOMMAND_MEDIA_PAUSE | APPCOMMAND_MEDIA_STOP => {
                        dispatch(app, "bitchord:media-pause");
                        true
                    }
                    APPCOMMAND_MEDIA_NEXTTRACK => {
                        dispatch(app, "bitchord:media-next");
                        true
                    }
                    APPCOMMAND_MEDIA_PREVIOUSTRACK => {
                        dispatch(app, "bitchord:media-previous");
                        true
                    }
                    _ => false,
                };
                if handled {
                    return LRESULT(1);
                }
            }
        }
        unsafe { DefSubclassProc(hwnd, umsg, wparam, lparam) }
    }

    unsafe fn init_smtc(hwnd: HWND) -> Option<SystemMediaTransportControls> {
        let interop: ISystemMediaTransportControlsInterop =
            RoGetActivationFactory(h!("Windows.Media.SystemMediaTransportControls")).ok()?;
        let smtc: SystemMediaTransportControls = interop.GetForWindow(hwnd).ok()?;
        let _ = smtc.SetIsEnabled(true);
        let _ = smtc.SetIsPlayEnabled(true);
        let _ = smtc.SetIsPauseEnabled(true);
        let _ = smtc.SetIsNextEnabled(true);
        let _ = smtc.SetIsPreviousEnabled(true);
        let _ = smtc.SetIsStopEnabled(true);
        let handler = TypedEventHandler::<
            SystemMediaTransportControls,
            SystemMediaTransportControlsButtonPressedEventArgs,
        >::new(|_, args| {
            if let (Some(args), Some(app)) = (args.as_ref(), APP_HANDLE.get()) {
                if let Ok(button) = args.Button() {
                    match button {
                        SystemMediaTransportControlsButton::Play => {
                            dispatch(app, "bitchord:media-play")
                        }
                        SystemMediaTransportControlsButton::Pause
                        | SystemMediaTransportControlsButton::Stop => {
                            dispatch(app, "bitchord:media-pause")
                        }
                        SystemMediaTransportControlsButton::Next => {
                            dispatch(app, "bitchord:media-next")
                        }
                        SystemMediaTransportControlsButton::Previous => {
                            dispatch(app, "bitchord:media-previous")
                        }
                        _ => {}
                    }
                }
            }
            Ok(())
        });
        let _ = smtc.ButtonPressed(&handler);
        Some(smtc)
    }

    pub fn sync_main_thread(app: &AppHandle, hwnd: HWND, payload: &ShellSyncPayload) {
        let _ = APP_HANDLE.set(app.clone());
        let _ = TASKBAR_BUTTON_CREATED_MSG
            .get_or_init(|| unsafe { RegisterWindowMessageW(w!("TaskbarButtonCreated")) });

        SHELL_STATE.with(|cell| unsafe {
            let mut borrow = cell.borrow_mut();
            let state = borrow.get_or_insert_with(|| WinShellState {
                hwnd: hwnd.0 as isize,
                subclassed: false,
                thumb_added: false,
                taskbar: None,
                icon_prev: create_media_icon(IconKind::Previous),
                icon_play: create_media_icon(IconKind::Play),
                icon_pause: create_media_icon(IconKind::Pause),
                icon_next: create_media_icon(IconKind::Next),
                smtc: init_smtc(hwnd),
                last_playing: false,
                last_has_track: false,
                last_title: String::new(),
                last_artist: String::new(),
                last_album: String::new(),
                last_art: None,
            });

            if !state.subclassed {
                if SetWindowSubclass(hwnd, Some(window_subclass_proc), SUBCLASS_ID, 0).as_bool() {
                    state.subclassed = true;
                }
            }

            let buttons_changed = !state.thumb_added
                || state.last_playing != payload.playing
                || state.last_has_track != payload.has_track;
            state.last_playing = payload.playing;
            state.last_has_track = payload.has_track;

            if buttons_changed {
                refresh_taskbar_buttons(state);
            }

            if let Some(ref smtc) = state.smtc {
                let status = if !payload.has_track {
                    MediaPlaybackStatus::Closed
                } else if payload.playing {
                    MediaPlaybackStatus::Playing
                } else {
                    MediaPlaybackStatus::Paused
                };
                let _ = smtc.SetPlaybackStatus(status);

                let meta_changed = state.last_title != payload.title
                    || state.last_artist != payload.artist
                    || state.last_album != payload.album
                    || state.last_art != payload.artwork_url;

                if meta_changed {
                    state.last_title = payload.title.clone();
                    state.last_artist = payload.artist.clone();
                    state.last_album = payload.album.clone();
                    state.last_art = payload.artwork_url.clone();

                    if let Ok(updater) = smtc.DisplayUpdater() {
                        let _ = updater.SetType(MediaPlaybackType::Music);
                        if let Ok(music) = updater.MusicProperties() {
                            let _ = music.SetTitle(&HSTRING::from(payload.title.as_str()));
                            let _ = music.SetArtist(&HSTRING::from(payload.artist.as_str()));
                            let _ = music.SetAlbumTitle(&HSTRING::from(payload.album.as_str()));
                        }
                        if let Some(ref art) = payload.artwork_url {
                            if art.starts_with("http://") || art.starts_with("https://") {
                                if let Ok(uri) = Uri::CreateUri(&HSTRING::from(art.as_str())) {
                                    if let Ok(stream_ref) =
                                        RandomAccessStreamReference::CreateFromUri(&uri)
                                    {
                                        let _ = updater.SetThumbnail(&stream_ref);
                                    }
                                }
                            }
                        }
                        let _ = updater.Update();
                    }
                }

                if payload.has_track && payload.duration_ms > 0 {
                    if let Ok(timeline) = SystemMediaTransportControlsTimelineProperties::new() {
                        let dur_ticks = payload.duration_ms.max(0) * 10_000;
                        let pos_ticks = payload.position_ms.clamp(0, payload.duration_ms) * 10_000;
                        let _ = timeline.SetStartTime(TimeSpan { Duration: 0 });
                        let _ = timeline.SetMinSeekTime(TimeSpan { Duration: 0 });
                        let _ = timeline.SetPosition(TimeSpan {
                            Duration: pos_ticks,
                        });
                        let _ = timeline.SetMaxSeekTime(TimeSpan {
                            Duration: dur_ticks,
                        });
                        let _ = timeline.SetEndTime(TimeSpan {
                            Duration: dur_ticks,
                        });
                        let _ = smtc.UpdateTimelineProperties(&timeline);
                    }
                }
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_now_playing_label_cleanly() {
        assert_eq!(format_now_playing_label("", "", false), "Not playing");
        assert_eq!(
            format_now_playing_label("Digital Love", "Daft Punk", true),
            "Digital Love - Daft Punk"
        );
        assert_eq!(
            format_now_playing_label("Track Only", "", true),
            "Track Only"
        );
        assert_eq!(format_tray_tooltip("", "", false), "BitChord");
        assert_eq!(
            format_tray_tooltip("Digital Love", "Daft Punk", true),
            "BitChord • Digital Love - Daft Punk"
        );
        assert_eq!(
            format_tray_tooltip("Track Only", "", true),
            "BitChord • Track Only"
        );
        for text in [
            format_now_playing_label("Digital Love", "Daft Punk", true),
            format_tray_tooltip("Digital Love", "Daft Punk", true),
            format_tray_tooltip("Track Only", "", true),
        ] {
            assert!(!text.contains('—'));
        }
    }

    #[cfg(windows)]
    #[test]
    fn renders_non_empty_taskbar_glyphs() {
        for kind in [
            win_shell::IconKind::Previous,
            win_shell::IconKind::Play,
            win_shell::IconKind::Pause,
            win_shell::IconKind::Next,
        ] {
            let pixels = win_shell::render_glyph_pixels(24, kind);
            assert_eq!(pixels.len(), 24 * 24);
            assert!(pixels.iter().any(|&px| px == 0xFF_FF_FF_FF));
            assert!(pixels.iter().any(|&px| px == 0));
        }
    }
}
