//! Device music and offline transfers. File paths are accepted only from the
//! native picker or our own download directory; the webview plays opaque ids.
use crate::backend::{Backend, Media};
use futures_util::StreamExt;
use lofty::{
    file::{AudioFile, TaggedFileExt},
    tag::{Accessor, ItemKey},
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs,
    io::Read,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;
use tokio::{
    io::AsyncWriteExt,
    sync::{Notify, Semaphore},
};

const AUDIO: &[&str] = &[
    "mp3", "flac", "m4a", "aac", "ogg", "oga", "opus", "wav", "webm",
];
fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}
fn extension(path: &Path) -> String {
    path.extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase()
}
pub fn mime(ext: &str) -> &'static str {
    match ext {
        "flac" => "audio/flac",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "m4a" | "mp4" => "audio/mp4",
        "ogg" | "oga" | "opus" => "audio/ogg",
        "webm" => "audio/webm",
        "aac" => "audio/aac",
        _ => "application/octet-stream",
    }
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredFile {
    pub id: String,
    pub track: Value,
    pub path: PathBuf,
    pub codec: String,
    pub sample_rate_hz: Option<u32>,
    pub bit_depth: Option<u8>,
    pub channels: Option<u8>,
    pub size: u64,
    pub added_at: u64,
    pub modified_at: u64,
    pub artwork: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lyrics: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_id: Option<String>,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadJob {
    pub id: String,
    #[serde(default)]
    pub cache: bool,
    pub track: Value,
    pub status: String,
    pub downloaded: u64,
    pub total: Option<u64>,
    pub error: Option<String>,
    pub file: Option<StoredFile>,
    pub created_at: u64,
}
#[derive(Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Disk {
    local: Vec<StoredFile>,
    jobs: Vec<DownloadJob>,
    folders: Vec<PathBuf>,
    files: Vec<PathBuf>,
}
#[derive(Clone)]
pub struct DeviceLibrary {
    disk: Arc<Mutex<Disk>>,
    root: PathBuf,
    running: Arc<Mutex<HashMap<String, Arc<Cancel>>>>,
    slots: Arc<Semaphore>,
    scan_lock: Arc<tokio::sync::Mutex<()>>,
    backend: Option<Backend>,
    music_directory: Option<PathBuf>,
}
struct Cancel {
    flag: AtomicBool,
    notify: Notify,
}
impl Cancel {
    fn new() -> Self {
        Self {
            flag: AtomicBool::new(false),
            notify: Notify::new(),
        }
    }
    fn stop(&self) {
        self.flag.store(true, Ordering::SeqCst);
        self.notify.notify_one();
    }
    async fn cancelled(&self) {
        if !self.flag.load(Ordering::SeqCst) {
            self.notify.notified().await;
        }
    }
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    local: Vec<StoredFile>,
    jobs: Vec<DownloadJob>,
    folders: Vec<PathBuf>,
    cached: Vec<StoredFile>,
}

impl DeviceLibrary {
    fn persist(&self, disk: &Disk) -> Result<(), String> {
        let path = self.root.join("media-library.json");
        let temp = path.with_extension("tmp");
        fs::write(&temp, serde_json::to_vec(disk).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
        fs::rename(temp, path).map_err(|e| e.to_string())
    }
    fn snapshot(&self, backend: &Backend) -> Result<Snapshot, String> {
        let disk = self.disk.lock().map_err(|_| "Library is busy")?;
        let rewrite = |file: &StoredFile| {
            let mut file = file.clone();
            if file.artwork {
                file.track["thumbnail"] =
                    json!(format!("http://127.0.0.1:{}/art/{}", backend.port, file.id));
            }
            file
        };
        Ok(Snapshot {
            local: disk.local.iter().map(rewrite).collect(),
            jobs: disk
                .jobs
                .iter()
                .map(|j| {
                    let mut j = j.clone();
                    j.file = j.file.as_ref().map(rewrite);
                    j
                })
                .collect(),
            folders: disk.folders.clone(),
            cached: disk
                .jobs
                .iter()
                .filter(|j| j.cache && j.status == "completed")
                .filter_map(|j| j.file.as_ref())
                .map(rewrite)
                .collect(),
        })
    }
    fn update_job(
        &self,
        id: &str,
        f: impl FnOnce(&mut DownloadJob),
        save: bool,
    ) -> Result<(), String> {
        let mut disk = self.disk.lock().map_err(|_| "Library is busy")?;
        let row = disk
            .jobs
            .iter_mut()
            .find(|j| j.id == id)
            .ok_or("Download no longer exists")?;
        f(row);
        if save {
            self.persist(&disk)?;
        }
        Ok(())
    }
}
pub fn install(app: &tauri::AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let backend = app.state::<Backend>();
    let root = backend
        .path
        .parent()
        .ok_or("No app data folder")?
        .to_path_buf();
    fs::create_dir_all(root.join("downloads"))?;
    fs::create_dir_all(root.join("cache"))?;
    fs::create_dir_all(root.join("image-cache"))?;
    fs::create_dir_all(root.join("artwork"))?;
    let path = root.join("media-library.json");
    let mut disk: Disk = match fs::read(&path) {
        Ok(bytes) => match serde_json::from_slice(&bytes) {
            Ok(d) => d,
            Err(_) => {
                fs::copy(
                    &path,
                    root.join(format!("media-library.corrupt-{}.json", now())),
                )?;
                Disk::default()
            }
        },
        Err(_) => Disk::default(),
    };
    for job in &mut disk.jobs {
        if matches!(job.status.as_str(), "queued" | "downloading" | "pausing") {
            job.status = "paused".into();
        }
    }
    app.manage(DeviceLibrary {
        disk: Arc::new(Mutex::new(disk)),
        root,
        running: Arc::new(Mutex::new(HashMap::new())),
        slots: Arc::new(Semaphore::new(2)),
        scan_lock: Arc::new(tokio::sync::Mutex::new(())),
        backend: Some(backend.inner().clone()),
        music_directory: app.path().audio_dir().ok(),
    });
    Ok(())
}

fn metadata(
    path: &Path,
    id: String,
    previous: Option<&StoredFile>,
    hint: Option<Value>,
    root: &Path,
) -> Result<StoredFile, String> {
    let stat = fs::metadata(path).map_err(|e| e.to_string())?;
    if !stat.is_file() {
        return Err("Not an audio file".into());
    }
    let modified = stat
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_secs());
    let tagged = lofty::probe::Probe::open(path)
        .ok()
        .and_then(|p| p.guess_file_type().ok())
        .and_then(|p| p.read().ok());
    let mut first = [0_u8; 16];
    let n = fs::File::open(path)
        .and_then(|mut f| f.read(&mut first))
        .map_err(|e| e.to_string())?;
    let detected = if first.starts_with(b"fLaC") {
        "flac"
    } else if first.starts_with(b"RIFF") {
        "wav"
    } else if first.starts_with(b"OggS") {
        "ogg"
    } else if first.starts_with(&[0x1a, 0x45, 0xdf, 0xa3]) {
        "webm"
    } else if n >= 8 && &first[4..8] == b"ftyp" {
        "m4a"
    } else if tagged.is_some() {
        "audio"
    } else {
        return Err("The file is not a supported audio stream".into());
    };
    let tag = tagged
        .as_ref()
        .and_then(|t| t.primary_tag().or_else(|| t.first_tag()));
    let props = tagged.as_ref().map(|t| t.properties());
    let codec = if detected == "audio" {
        match tagged.as_ref().unwrap().file_type() {
            lofty::file::FileType::Mpeg => "mp3",
            lofty::file::FileType::Aac => "aac",
            _ => "audio",
        }
    } else {
        detected
    }
    .to_string();
    let title = tag
        .and_then(|t| t.title())
        .map(|v| v.into_owned())
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| {
            path.file_stem()
                .unwrap_or_default()
                .to_string_lossy()
                .to_string()
        });
    let artist = tag
        .and_then(|t| t.artist())
        .map(|v| v.into_owned())
        .unwrap_or_default();
    let album = tag.and_then(|t| t.album()).map(|v| v.into_owned());
    let mut track=hint.unwrap_or_else(||json!({"videoId":format!("bclocal:{id}"),"title":title,"artists":if artist.is_empty(){vec![]}else{vec![json!({"name":artist,"id":null})]},"album":album.map(|name|json!({"name":name,"id":null})),"thumbnail":null,"explicit":false,"index":tag.and_then(|t|t.track()),"plays":null}));
    let duration = props
        .map(|p| p.duration().as_secs_f64())
        .filter(|d| *d > 0.0);
    if duration.is_some() {
        track["durationSec"] = json!(duration);
    } else if track.get("durationSec").is_none() {
        track["durationSec"] = Value::Null;
    }
    // ReplayGain is a requested gain, while the shared player expects excess loudness.
    if let Some(gain) = tag
        .and_then(|t| t.get_string(ItemKey::ReplayGainTrackGain))
        .and_then(|s| s.split_whitespace().next()?.parse::<f64>().ok())
        .filter(|g| g.is_finite())
    {
        track["loudnessDb"] = json!(-gain);
    }
    let art_path = root.join("artwork").join(&id);
    let mut artwork = previous.is_some_and(|p| p.artwork) && art_path.exists();
    if let Some(pic) = tag.and_then(|t| t.pictures().first()) {
        let data = pic.data();
        if data.len() <= 5 * 1024 * 1024 && image_mime(data).is_some() {
            fs::write(&art_path, data).map_err(|e| e.to_string())?;
            artwork = true;
        }
    }
    let lyrics = tag
        .and_then(|t| t.get_string(ItemKey::Lyrics))
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 512 * 1024)
        .map(str::to_owned)
        .or_else(|| {
            let lrc = path.with_extension("lrc");
            fs::metadata(&lrc)
                .ok()
                .filter(|m| m.is_file() && m.len() <= 512 * 1024)
                .and_then(|_| fs::read_to_string(&lrc).ok())
                .map(|s| s.trim().to_owned())
                .filter(|s| !s.is_empty())
        });
    Ok(StoredFile {
        id,
        track,
        path: path.to_path_buf(),
        codec,
        sample_rate_hz: props.and_then(|p| p.sample_rate()),
        bit_depth: props.and_then(|p| p.bit_depth()),
        channels: props.and_then(|p| p.channels()),
        size: stat.len(),
        added_at: previous.map_or(now(), |p| p.added_at),
        modified_at: modified,
        artwork,
        lyrics,
        source_name: previous.and_then(|p| p.source_name.clone()),
        source_id: previous.and_then(|p| p.source_id.clone()),
    })
}
pub fn image_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        Some("image/jpeg")
    } else if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if bytes.len() > 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP" {
        Some("image/webp")
    } else {
        None
    }
}
fn scan_paths(roots: &[PathBuf], extras: &[PathBuf]) -> Vec<PathBuf> {
    let mut result = extras.to_vec();
    let mut stack: Vec<_> = roots.iter().map(|p| (p.clone(), 0)).collect();
    while let Some((dir, depth)) = stack.pop() {
        if result.len() >= 50_000 {
            break;
        }
        let Ok(entries) = fs::read_dir(dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            if kind.is_symlink() {
                continue;
            }
            let path = entry.path();
            if kind.is_dir() && depth < 4 {
                stack.push((path, depth + 1));
            } else if kind.is_file() && AUDIO.contains(&extension(&path).as_str()) {
                result.push(path);
            }
        }
    }
    let mut seen = std::collections::HashSet::new();
    result
        .into_iter()
        .filter_map(|p| p.canonicalize().ok())
        .filter(|p| seen.insert(p.to_string_lossy().to_lowercase()))
        .collect()
}

#[tauri::command]
pub fn desktop_library(
    window: tauri::WebviewWindow,
    library: tauri::State<'_, DeviceLibrary>,
    backend: tauri::State<'_, Backend>,
) -> Result<Snapshot, String> {
    super::verify_main(&window)?;
    library.snapshot(&backend)
}
#[tauri::command]
pub async fn desktop_scan_local(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    choose: Option<String>,
) -> Result<Snapshot, String> {
    super::verify_main(&window)?;
    let library = app.state::<DeviceLibrary>().inner().clone();
    let backend = app.state::<Backend>().inner().clone();
    let _scan = library.scan_lock.lock().await;
    let selection = if let Some(kind) = choose {
        let handle = app.clone();
        Some(
            tauri::async_runtime::spawn_blocking(move || {
                if kind == "folder" {
                    handle
                        .dialog()
                        .file()
                        .set_title("Local music folder")
                        .blocking_pick_folder()
                        .map(|p| vec![p])
                        .map(|p| ("folder", p))
                } else {
                    handle
                        .dialog()
                        .file()
                        .set_title("Add audio files")
                        .add_filter("Audio", AUDIO)
                        .blocking_pick_files()
                        .map(|p| ("files", p))
                }
            })
            .await
            .map_err(|e| e.to_string())?,
        )
    } else {
        None
    };
    if let Some(selection) = selection {
        let Some((kind, paths)) = selection else {
            return library.snapshot(&backend);
        };
        let paths: Vec<PathBuf> = paths
            .into_iter()
            .filter_map(|p| p.into_path().ok())
            .collect();
        let mut disk = library.disk.lock().map_err(|_| "Library is busy")?;
        if kind == "folder" {
            disk.folders = paths;
        } else {
            disk.files.extend(paths);
        }
    }
    let (roots, extras, old) = {
        let disk = library.disk.lock().map_err(|_| "Library is busy")?;
        let roots = if disk.folders.is_empty() {
            if std::env::args().any(|arg| arg == "--smoke-test") {
                vec![library.root.join("test-music")]
            } else {
                [app.path().audio_dir().ok(), app.path().download_dir().ok()]
                    .into_iter()
                    .flatten()
                    .collect()
            }
        } else {
            disk.folders.clone()
        };
        (roots, disk.files.clone(), disk.local.clone())
    };
    let root = library.root.clone();
    let filter = backend
        .preference("filterNonMusicAudio")
        .as_bool()
        .unwrap_or(true);
    let songs = tauri::async_runtime::spawn_blocking(move || {
        let mut songs = Vec::new();
        for path in scan_paths(&roots, &extras) {
            let previous = old.iter().find(|p| {
                p.path
                    .to_string_lossy()
                    .eq_ignore_ascii_case(&path.to_string_lossy())
            });
            let id = previous.map_or_else(|| uuid::Uuid::new_v4().to_string(), |p| p.id.clone());
            if let Ok(song) = metadata(&path, id, previous, None, &root) {
                let location = path.to_string_lossy().replace('\\', "/").to_lowercase();
                let excluded = [
                    "/podcasts/",
                    "/audiobooks/",
                    "/recordings/",
                    "/notifications/",
                    "/ringtones/",
                    "/alarms/",
                    "/voice recorder/",
                ]
                .iter()
                .any(|p| location.contains(p));
                let short = song.track["durationSec"]
                    .as_f64()
                    .is_some_and(|d| d > 0.0 && d < 30.0);
                if !filter || (!short && !excluded) {
                    songs.push(song);
                }
            }
        }
        songs.sort_by_key(|s| s.track["title"].as_str().unwrap_or("").to_lowercase());
        songs
    })
    .await
    .map_err(|e| e.to_string())?;
    {
        let mut disk = library.disk.lock().map_err(|_| "Library is busy")?;
        disk.local = songs;
        library.persist(&disk)?;
    }
    library.snapshot(&backend)
}

#[tauri::command]
pub fn desktop_file_url(
    window: tauri::WebviewWindow,
    library: tauri::State<'_, DeviceLibrary>,
    backend: tauri::State<'_, Backend>,
    id: String,
) -> Result<String, String> {
    super::verify_main(&window)?;
    let file = {
        let mut disk = library.disk.lock().map_err(|_| "Library is busy")?;
        let file = disk
            .local
            .iter()
            .chain(
                disk.jobs
                    .iter()
                    .filter(|j| j.status == "completed")
                    .filter_map(|j| j.file.as_ref()),
            )
            .find(|f| f.id == id)
            .cloned()
            .ok_or("This file is not in the library")?;
        if let Some(job) = disk
            .jobs
            .iter_mut()
            .find(|j| j.cache && j.file.as_ref().is_some_and(|f| f.id == id))
        {
            job.created_at = now();
            library.persist(&disk)?;
        }
        file
    };
    if !file.path.is_file() {
        return Err("The audio file was moved or removed. Refresh the library.".into());
    }
    let mut media = backend.media.lock().map_err(|_| "Playback is busy")?;
    let path = file.path;
    let content_type = mime(&file.codec);
    let token = media
        .find_id(|m| m.file.as_ref() == Some(&path))
        .unwrap_or_else(|| {
            media.insert(Media {
                url: String::new(),
                headers: HashMap::new(),
                file: Some(path),
                mime: Some(content_type.into()),
            })
        });
    Ok(format!("http://127.0.0.1:{}/media/{token}", backend.port))
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadSource {
    pub url: String,
    pub source_name: Option<String>,
    pub source_id: Option<String>,
    #[serde(default)]
    pub headers: HashMap<String, String>,
    pub codec: Option<String>,
    pub mime_type: Option<String>,
    pub manifest: Option<String>,
    #[serde(default)]
    pub range_query: bool,
    pub total_bytes: Option<u64>,
}
fn output_extension(source: &DownloadSource) -> String {
    let codec = source.codec.as_deref().unwrap_or("").to_lowercase();
    let mime = source.mime_type.as_deref().unwrap_or("");
    if codec.contains("flac") {
        "flac"
    } else if mime.contains("webm") {
        "webm"
    } else if mime.contains("ogg") || codec.contains("opus") || codec.contains("vorbis") {
        "ogg"
    } else if codec.contains("mp3") {
        "mp3"
    } else if codec.contains("wav") || mime.contains("wav") {
        "wav"
    } else if codec.contains("aac") && mime.contains("aac") {
        "aac"
    } else {
        "m4a"
    }
    .into()
}
fn validate_source(source: &DownloadSource) -> Result<(), String> {
    let url = url::Url::parse(&source.url).map_err(|_| "Invalid download URL")?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err("Downloads require an HTTP audio source".into());
    }
    if source.range_query
        && source
            .total_bytes
            .is_none_or(|n| n == 0 || n > 4 * 1024 * 1024 * 1024)
    {
        return Err("A ranged download requires a valid audio file size".into());
    }
    if source.headers.len() > 64 {
        return Err("Too many source headers".into());
    }
    Ok(())
}
#[tauri::command]
pub fn desktop_start_download(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    track: Value,
    source: DownloadSource,
    cache: Option<bool>,
) -> Result<Snapshot, String> {
    super::verify_main(&window)?;
    validate_source(&source)?;
    let cache = cache.unwrap_or(false);
    if !cache
        && app
            .state::<Backend>()
            .preference("wifiOnlyDownloads")
            .as_bool()
            .unwrap_or(true)
        && crate::system::is_metered() == Some(true)
    {
        return Err("Downloads are paused on a metered connection. Change Downloads settings to allow them.".into());
    }
    if !cache && track["allowDownloads"] == false {
        return Err("This source does not allow downloads".into());
    }
    let video_id = track["videoId"]
        .as_str()
        .filter(|s| !s.is_empty() && s.len() < 4096)
        .ok_or("Missing track id")?
        .to_string();
    let library = app.state::<DeviceLibrary>().inner().clone();
    let backend = app.state::<Backend>().inner().clone();
    let id = {
        let mut disk = library.disk.lock().map_err(|_| "Library is busy")?;
        if let Some(job) = disk.jobs.iter().find(|j| {
            j.track["videoId"] == video_id
                && j.cache == cache
                && matches!(
                    j.status.as_str(),
                    "queued" | "downloading" | "pausing" | "completed"
                )
        }) {
            if job.status != "completed" || job.file.as_ref().is_some_and(|f| f.path.is_file()) {
                return library.snapshot_after_unlock(disk, &backend);
            }
        }
        let existing = disk
            .jobs
            .iter_mut()
            .find(|j| j.track["videoId"] == video_id && j.cache == cache);
        let id = if let Some(job) = existing {
            job.status = "queued".into();
            job.error = None;
            job.total = source.total_bytes;
            if source.manifest.is_some()
                || !library
                    .root
                    .join(if cache { "cache" } else { "downloads" })
                    .join(format!("{}.part", job.id))
                    .exists()
            {
                job.downloaded = 0;
            }
            job.id.clone()
        } else {
            let id = uuid::Uuid::new_v4().to_string();
            disk.jobs.push(DownloadJob {
                id: id.clone(),
                cache,
                track: track.clone(),
                status: "queued".into(),
                downloaded: 0,
                total: source.total_bytes,
                error: None,
                file: None,
                created_at: now(),
            });
            id
        };
        library.persist(&disk)?;
        id
    };
    let cancel = Arc::new(Cancel::new());
    library
        .running
        .lock()
        .map_err(|_| "Downloads are busy")?
        .insert(id.clone(), cancel.clone());
    let work = library.clone();
    let client = backend.client.clone();
    tauri::async_runtime::spawn(async move {
        let result = tokio::select! {r=async{let _slot=work.slots.acquire().await.map_err(|e|e.to_string())?;work.update_job(&id,|j|j.status="downloading".into(),true)?;download_file(&work,&client,&id,track,source).await}=>r,_=cancel.cancelled()=>Err("Paused".into())};
        if let Err(error) = result {
            let paused = cancel.flag.load(Ordering::SeqCst);
            let _ = work.update_job(
                &id,
                |j| {
                    j.status = if paused { "paused" } else { "error" }.into();
                    j.error = if paused { None } else { Some(error) };
                },
                true,
            );
        }
        if let Ok(mut running) = work.running.lock() {
            running.remove(&id);
        }
    });
    library.snapshot(&backend)
}
impl DeviceLibrary {
    fn snapshot_after_unlock(
        &self,
        guard: std::sync::MutexGuard<'_, Disk>,
        backend: &Backend,
    ) -> Result<Snapshot, String> {
        drop(guard);
        self.snapshot(backend)
    }
}
#[tauri::command]
pub fn desktop_pause_download(
    window: tauri::WebviewWindow,
    library: tauri::State<'_, DeviceLibrary>,
    id: String,
) -> Result<(), String> {
    super::verify_main(&window)?;
    if let Some(cancel) = library
        .running
        .lock()
        .map_err(|_| "Downloads are busy")?
        .get(&id)
    {
        library.update_job(&id, |j| j.status = "pausing".into(), true)?;
        cancel.stop();
    }
    Ok(())
}
#[tauri::command]
pub async fn desktop_remove_download(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    id: String,
) -> Result<(), String> {
    super::verify_main(&window)?;
    let library = app.state::<DeviceLibrary>().inner().clone();
    if library
        .running
        .lock()
        .map_err(|_| "Downloads are busy")?
        .contains_key(&id)
    {
        return Err("Pause this download and wait for it to stop before removing it".into());
    }
    let job = {
        let disk = library.disk.lock().map_err(|_| "Library is busy")?;
        disk.jobs
            .iter()
            .find(|j| j.id == id)
            .cloned()
            .ok_or("Download not found")?
    };
    let directory = if job.cache { "cache" } else { "downloads" };
    let path = job
        .file
        .map(|f| f.path)
        .unwrap_or_else(|| library.root.join(directory).join(format!("{id}.part")));
    let allowed = library
        .root
        .join(directory)
        .canonicalize()
        .map_err(|e| e.to_string())?;
    if path.exists() {
        let resolved = path.canonicalize().map_err(|e| e.to_string())?;
        if resolved.parent() != Some(allowed.as_path()) {
            return Err("This path is outside BitChord's download folder".into());
        }
        tauri::async_runtime::spawn_blocking(move || {
            trash::delete(resolved).map_err(|e| e.to_string())
        })
        .await
        .map_err(|e| e.to_string())??;
    }
    let segments = library.root.join(directory).join(format!("{id}.segments"));
    if segments.exists() {
        let resolved = segments.canonicalize().map_err(|e| e.to_string())?;
        if resolved.parent() != Some(allowed.as_path()) {
            return Err("Invalid temporary download folder".into());
        }
        tauri::async_runtime::spawn_blocking(move || {
            trash::delete(resolved).map_err(|e| e.to_string())
        })
        .await
        .map_err(|e| e.to_string())??;
    }
    let mut disk = library.disk.lock().map_err(|_| "Library is busy")?;
    disk.jobs.retain(|j| j.id != id);
    library.persist(&disk)
}

fn format_reqwest_error(err: &reqwest::Error) -> String {
    use std::error::Error;
    let mut parts = vec![err.to_string()];
    let mut source = err.source();
    while let Some(cause) = source {
        let text = cause.to_string();
        if !text.is_empty() && !parts.last().is_some_and(|prev| prev.contains(&text)) {
            parts.push(text);
        }
        source = cause.source();
    }
    parts.join(": ")
}
fn is_retryable_reqwest(err: &reqwest::Error) -> bool {
    err.is_decode() || err.is_body() || err.is_timeout() || err.is_connect() || err.is_request()
}
fn apply_source_headers(
    mut req: reqwest::RequestBuilder,
    headers: &HashMap<String, String>,
    close_connection: bool,
) -> reqwest::RequestBuilder {
    for (k, v) in headers {
        if matches!(
            k.to_ascii_lowercase().as_str(),
            "accept-encoding" | "host" | "content-length"
        ) {
            continue;
        }
        req = req.header(k, v);
    }
    if close_connection {
        req = req.header(reqwest::header::CONNECTION, "close");
    }
    req
}
async fn fetch_range_chunk(
    client: &reqwest::Client,
    source: &DownloadSource,
    start: u64,
    end: u64,
) -> Result<Vec<u8>, String> {
    let mut last_error = String::new();
    for attempt in 0..3 {
        let mut url = url::Url::parse(&source.url).map_err(|e| e.to_string())?;
        url.query_pairs_mut()
            .append_pair("range", &format!("{start}-{end}"));
        let req = apply_source_headers(client.get(url), &source.headers, attempt > 0);
        let response = match tokio::time::timeout(Duration::from_secs(30), req.send()).await {
            Ok(Ok(res)) => res,
            Ok(Err(e)) => {
                let retryable = is_retryable_reqwest(&e);
                last_error = format_reqwest_error(&e);
                if retryable && attempt < 2 {
                    tokio::time::sleep(Duration::from_millis(250 * (attempt + 1) as u64)).await;
                    continue;
                }
                return Err(last_error);
            }
            Err(_) => {
                last_error = "Download chunk request timed out".into();
                if attempt < 2 {
                    tokio::time::sleep(Duration::from_millis(250 * (attempt + 1) as u64)).await;
                    continue;
                }
                return Err(last_error);
            }
        };
        let status = response.status();
        if !status.is_success() {
            last_error = format!("Download HTTP {status}");
            if (status.as_u16() == 429 || status.is_server_error()) && attempt < 2 {
                tokio::time::sleep(Duration::from_millis(250 * (attempt + 1) as u64)).await;
                continue;
            }
            return Err(last_error);
        }
        let mut bytes = Vec::new();
        let mut stream = response.bytes_stream();
        let mut retryable_stream = false;
        let mut stream_err = None;
        loop {
            match tokio::time::timeout(Duration::from_secs(30), stream.next()).await {
                Ok(Some(Ok(part))) => {
                    if bytes.len() + part.len() > 1024 * 1024 {
                        return Err("The source ignored the audio range".into());
                    }
                    bytes.extend_from_slice(&part);
                }
                Ok(Some(Err(e))) => {
                    retryable_stream = is_retryable_reqwest(&e);
                    stream_err = Some(format_reqwest_error(&e));
                    break;
                }
                Ok(None) => break,
                Err(_) => {
                    retryable_stream = true;
                    stream_err = Some("Download chunk stream timed out".into());
                    break;
                }
            }
        }
        if let Some(err) = stream_err {
            last_error = err;
            if retryable_stream && attempt < 2 {
                tokio::time::sleep(Duration::from_millis(250 * (attempt + 1) as u64)).await;
                continue;
            }
            return Err(last_error);
        }
        if bytes.is_empty() || bytes.len() as u64 > end - start + 1 {
            return Err("The source returned an invalid audio range".into());
        }
        return Ok(bytes);
    }
    Err(last_error)
}
async fn download_direct_with_retries(
    library: &DeviceLibrary,
    client: &reqwest::Client,
    id: &str,
    source: &DownloadSource,
    part: &Path,
) -> Result<u64, String> {
    let http_info = part
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .join(format!("{id}.http.json"));
    let mut last_error = String::new();
    for attempt in 0..3 {
        let mut offset = fs::metadata(part).map_or(0, |m| m.len());
        if source.total_bytes == Some(offset) {
            return Ok(offset);
        }
        let prior = fs::read(&http_info)
            .ok()
            .and_then(|v| serde_json::from_slice::<Value>(&v).ok());
        let mut request = apply_source_headers(
            client.get(&source.url),
            &source.headers,
            attempt > 0,
        );
        if offset > 0 {
            if let Some(etag) = prior.as_ref().and_then(|v| v["etag"].as_str()) {
                request = request.header("If-Range", etag);
            }
            request = request.header("Range", format!("bytes={offset}-"));
        }
        let response = match tokio::time::timeout(Duration::from_secs(30), request.send()).await {
            Ok(Ok(res)) => res,
            Ok(Err(e)) => {
                let retryable = is_retryable_reqwest(&e);
                last_error = format_reqwest_error(&e);
                if retryable && attempt < 2 {
                    tokio::time::sleep(Duration::from_millis(300 * (attempt + 1) as u64)).await;
                    continue;
                }
                return Err(last_error);
            }
            Err(_) => {
                last_error = "Download request timed out".into();
                if attempt < 2 {
                    tokio::time::sleep(Duration::from_millis(300 * (attempt + 1) as u64)).await;
                    continue;
                }
                return Err(last_error);
            }
        };
        let status = response.status();
        if !status.is_success() {
            last_error = format!("Download HTTP {status}");
            if (status.as_u16() == 429 || status.is_server_error()) && attempt < 2 {
                tokio::time::sleep(Duration::from_millis(300 * (attempt + 1) as u64)).await;
                continue;
            }
            return Err(last_error);
        }
        if offset > 0 && status != 206 {
            offset = 0;
        }
        if offset > 0 && status == 206 {
            let range = response
                .headers()
                .get("content-range")
                .and_then(|h| h.to_str().ok())
                .unwrap_or("");
            if !range.starts_with(&format!("bytes {offset}-")) {
                return Err("The source returned the wrong resume range".into());
            }
        }
        let remote_total = response
            .headers()
            .get("content-range")
            .and_then(|h| h.to_str().ok())
            .and_then(|h| h.rsplit('/').next())
            .and_then(|n| n.parse::<u64>().ok())
            .or_else(|| response.content_length().map(|n| n + offset));
        if offset > 0
            && prior
                .as_ref()
                .and_then(|p| p["size"].as_u64())
                .zip(remote_total)
                .is_some_and(|(old, new)| old != new)
        {
            fs::write(part, []).map_err(|e| e.to_string())?;
            return Err("The source audio changed. Retry to restart the download.".into());
        }
        let etag = response.headers().get("etag").and_then(|v| v.to_str().ok());
        fs::write(
            &http_info,
            serde_json::to_vec(&json!({"etag": etag, "size": remote_total}))
                .map_err(|e| e.to_string())?,
        )
        .map_err(|e| e.to_string())?;
        let total = source.total_bytes.or(remote_total);
        let mut file = tokio::fs::OpenOptions::new()
            .create(true)
            .write(true)
            .append(offset > 0)
            .truncate(offset == 0)
            .open(part)
            .await
            .map_err(|e| e.to_string())?;
        let mut stream = response.bytes_stream();
        let mut done = offset;
        let mut stream_error: Option<(String, bool)> = None;
        loop {
            match tokio::time::timeout(Duration::from_secs(30), stream.next()).await {
                Ok(Some(Ok(bytes))) => {
                    done += bytes.len() as u64;
                    if done > 4 * 1024 * 1024 * 1024 {
                        return Err("The download exceeds 4 GB".into());
                    }
                    file.write_all(&bytes).await.map_err(|e| e.to_string())?;
                    library.update_job(
                        id,
                        |j| {
                            j.downloaded = done;
                            j.total = total;
                        },
                        false,
                    )?;
                }
                Ok(Some(Err(e))) => {
                    stream_error = Some((format_reqwest_error(&e), is_retryable_reqwest(&e)));
                    break;
                }
                Ok(None) => break,
                Err(_) => {
                    stream_error = Some(("Download stream timed out".into(), true));
                    break;
                }
            }
        }
        file.flush().await.map_err(|e| e.to_string())?;
        drop(file);
        if let Some((err, retryable)) = stream_error {
            last_error = err;
            if retryable && attempt < 2 {
                tokio::time::sleep(Duration::from_millis(300 * (attempt + 1) as u64)).await;
                continue;
            }
            return Err(last_error);
        }
        if let Some(expected) = total {
            if done != expected {
                last_error =
                    "The source closed before the full audio file arrived. Retry to resume.".into();
                if done < expected && attempt < 2 {
                    tokio::time::sleep(Duration::from_millis(300 * (attempt + 1) as u64)).await;
                    continue;
                }
                return Err(last_error);
            }
        }
        return Ok(done);
    }
    Err(last_error)
}
async fn download_file(
    library: &DeviceLibrary,
    client: &reqwest::Client,
    id: &str,
    track: Value,
    source: DownloadSource,
) -> Result<(), String> {
    let cache = library
        .disk
        .lock()
        .map_err(|_| "Library is busy")?
        .jobs
        .iter()
        .find(|j| j.id == id)
        .is_some_and(|j| j.cache);
    let dir = library.root.join(if cache { "cache" } else { "downloads" });
    let part = dir.join(format!("{id}.part"));
    let mut ext = output_extension(&source);
    if source.manifest.is_some()
        || source
            .url
            .split('?')
            .next()
            .is_some_and(|u| u.ends_with(".mpd") || u.ends_with(".m3u8"))
    {
        ext = crate::manifest::save(client, &source, &part, &dir, id, |done, total| {
            let _ = library.update_job(
                id,
                |j| {
                    j.downloaded = done;
                    j.total = total;
                },
                false,
            );
        })
        .await?;
    } else {
        let signature_path = dir.join(format!("{id}.resume.json"));
        let signature =
            json!({"codec":source.codec,"mime":source.mime_type,"size":source.total_bytes});
        let old_signature = fs::read(&signature_path)
            .ok()
            .and_then(|v| serde_json::from_slice::<Value>(&v).ok());
        let mut offset = fs::metadata(&part).map_or(0, |m| m.len());
        if old_signature.as_ref() != Some(&signature)
            || source.total_bytes.is_some_and(|n| offset > n)
        {
            fs::write(&part, []).map_err(|e| e.to_string())?;
            offset = 0;
        }
        fs::write(
            signature_path,
            serde_json::to_vec(&signature).map_err(|e| e.to_string())?,
        )
        .map_err(|e| e.to_string())?;
        if source.total_bytes != Some(offset) {
            if source.range_query {
                let mut done = offset;
                while source
                    .total_bytes
                    .map_or(done == 0, |n| done < n)
                {
                    let end = source
                        .total_bytes
                        .map_or(done + 1024 * 1024 - 1, |n| (done + 1024 * 1024).min(n) - 1);
                    let bytes = fetch_range_chunk(client, &source, done, end).await?;
                    let mut file = tokio::fs::OpenOptions::new()
                        .create(true)
                        .write(true)
                        .append(done > 0)
                        .truncate(done == 0)
                        .open(&part)
                        .await
                        .map_err(|e| e.to_string())?;
                    file.write_all(&bytes).await.map_err(|e| e.to_string())?;
                    file.flush().await.map_err(|e| e.to_string())?;
                    done += bytes.len() as u64;
                    library.update_job(
                        id,
                        |j| {
                            j.downloaded = done;
                            j.total = source.total_bytes;
                        },
                        false,
                    )?;
                }
            } else {
                download_direct_with_retries(library, client, id, &source, &part).await?;
            }
        }
    }
    let part_copy = part.clone();
    let root = library.root.clone();
    let file_id = id.to_string();
    let hint = track.clone();
    let mut stored = tauri::async_runtime::spawn_blocking(move || {
        metadata(&part_copy, file_id, None, Some(hint), &root)
    })
    .await
    .map_err(|e| e.to_string())??;
    stored.source_name = source.source_name.clone();
    stored.source_id = source.source_id.clone();
    if AUDIO.contains(&stored.codec.as_str()) {
        ext = stored.codec.clone();
    }
    if !stored.artwork {
        if let Some(url) = track["thumbnail"]
            .as_str()
            .filter(|s| s.starts_with("https://") || s.starts_with("http://"))
        {
            if let Ok(response) = client
                .get(url)
                .timeout(Duration::from_secs(10))
                .send()
                .await
            {
                if response.status().is_success()
                    && response
                        .content_length()
                        .is_some_and(|n| n <= 5 * 1024 * 1024)
                {
                    if let Ok(bytes) = response.bytes().await {
                        if bytes.len() <= 5 * 1024 * 1024 && image_mime(&bytes).is_some() {
                            fs::write(library.root.join("artwork").join(id), bytes)
                                .map_err(|e| e.to_string())?;
                            stored.artwork = true;
                        }
                    }
                }
            }
        }
    }
    let final_path = dir.join(format!("{id}.{ext}"));
    fs::rename(&part, &final_path).map_err(|e| e.to_string())?;
    stored.path = final_path;
    let size = stored.size;
    let export_error = if !cache && library.export_downloads_enabled() {
        library.export_file(&stored).err()
    } else {
        None
    };
    library.update_job(
        id,
        |j| {
            j.file = Some(stored);
            j.downloaded = size;
            j.total = Some(size);
            j.status = "completed".into();
            j.error = export_error;
        },
        true,
    )?;
    if cache {
        library.prune_cache()?;
    }
    Ok(())
}

impl DeviceLibrary {
    fn export_downloads_enabled(&self) -> bool {
        self.backend
            .as_ref()
            .is_some_and(|b| b.preference("exportDownloads").as_bool() == Some(true))
    }
    fn export_file(&self, file: &StoredFile) -> Result<(), String> {
        let directory = self
            .music_directory
            .as_ref()
            .ok_or("No music folder is configured on this system")?
            .join("BitChord");
        fs::create_dir_all(&directory).map_err(|e| e.to_string())?;
        let title = file.track["title"].as_str().unwrap_or("Song");
        let name: String = title
            .chars()
            .filter(|c| !c.is_control() && !"<>:\"/\\|?*".contains(*c))
            .take(100)
            .collect();
        let name = name.trim_end_matches(['.', ' ']);
        let name = if name.is_empty() { "Song" } else { name };
        let destination = directory.join(format!(
            "BC {name} [{}].{}",
            &file.id[..8.min(file.id.len())],
            extension(&file.path)
        ));
        if !destination.exists() {
            fs::copy(&file.path, destination)
                .map_err(|e| format!("Download saved; exporting to Music/BitChord failed: {e}"))?;
        }
        Ok(())
    }
    fn prune_cache(&self) -> Result<(), String> {
        let limit = self
            .backend
            .as_ref()
            .and_then(|b| b.preference("audioCacheLimitMb").as_u64())
            .unwrap_or(512)
            * 1024
            * 1024;
        self.prune_cache_to(limit)
    }
    fn prune_cache_to(&self, limit: u64) -> Result<(), String> {
        if limit == 0 {
            return Ok(());
        }
        let mut disk = self.disk.lock().map_err(|_| "Library is busy")?;
        let mut rows: Vec<_> = disk
            .jobs
            .iter()
            .filter(|j| j.cache && j.status == "completed")
            .filter_map(|j| {
                j.file
                    .as_ref()
                    .map(|f| (j.id.clone(), j.created_at, f.size, f.path.clone()))
            })
            .collect();
        rows.sort_by_key(|r| r.1);
        let mut used: u64 = rows.iter().map(|r| r.2).sum();
        let protected = rows.last().map(|r| r.0.clone());
        let root = self
            .root
            .join("cache")
            .canonicalize()
            .map_err(|e| e.to_string())?;
        for (id, _, size, path) in rows {
            if used <= limit {
                break;
            }
            if Some(&id) == protected.as_ref() {
                continue;
            }
            if let Ok(resolved) = path.canonicalize() {
                if resolved.parent() != Some(root.as_path()) {
                    continue;
                }
                if fs::remove_file(&resolved).is_err() {
                    continue;
                }
            }
            disk.jobs.retain(|j| j.id != id);
            used = used.saturating_sub(size);
        }
        self.persist(&disk)
    }
}
fn folder_bytes(path: &Path) -> u64 {
    fs::read_dir(path)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| e.metadata().ok())
        .filter(|m| m.is_file())
        .map(|m| m.len())
        .sum()
}
#[tauri::command]
pub fn desktop_storage(
    window: tauri::WebviewWindow,
    library: tauri::State<'_, DeviceLibrary>,
) -> Result<Value, String> {
    super::verify_main(&window)?;
    let disk = library.disk.lock().map_err(|_| "Library is busy")?;
    Ok(
        json!({"dataDirectory":library.root,"cacheBytes":folder_bytes(&library.root.join("cache")),"imageBytes":folder_bytes(&library.root.join("image-cache"))+folder_bytes(&library.root.join("artwork")),"downloadBytes":folder_bytes(&library.root.join("downloads")),"cachedSongs":disk.jobs.iter().filter(|j|j.cache&&j.status=="completed").count(),"downloadedSongs":disk.jobs.iter().filter(|j|!j.cache&&j.status=="completed").count(),"localSongs":disk.local.len()}),
    )
}
#[tauri::command]
pub async fn desktop_storage_action(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    action: String,
) -> Result<(), String> {
    super::verify_main(&window)?;
    let library = app.state::<DeviceLibrary>().inner().clone();
    match action.as_str() {
        "prune" => library.prune_cache(),
        "all-folders" => {
            let mut disk = library.disk.lock().map_err(|_| "Library is busy")?;
            disk.folders.clear();
            library.persist(&disk)
        }
        "export-downloads" => {
            let files: Vec<_> = library
                .disk
                .lock()
                .map_err(|_| "Library is busy")?
                .jobs
                .iter()
                .filter(|j| !j.cache && j.status == "completed")
                .filter_map(|j| j.file.clone())
                .collect();
            tauri::async_runtime::spawn_blocking(move || {
                for file in files {
                    library.export_file(&file)?;
                }
                Ok(())
            })
            .await
            .map_err(|e| e.to_string())?
        }
        "clear-songs" | "clear-images" => {
            if action == "clear-songs" {
                let ids: Vec<_> = library
                    .disk
                    .lock()
                    .map_err(|_| "Library is busy")?
                    .jobs
                    .iter()
                    .filter(|j| j.cache)
                    .map(|j| j.id.clone())
                    .collect();
                if let Ok(running) = library.running.lock() {
                    for id in &ids {
                        if let Some(cancel) = running.get(id) {
                            cancel.stop();
                        }
                    }
                }
                for _ in 0..40 {
                    let active = library
                        .running
                        .lock()
                        .map_err(|_| "Cache is busy")?
                        .keys()
                        .any(|id| ids.contains(id));
                    if !active {
                        break;
                    }
                    tokio::time::sleep(Duration::from_millis(50)).await;
                }
                if library
                    .running
                    .lock()
                    .map_err(|_| "Cache is busy")?
                    .keys()
                    .any(|id| ids.contains(id))
                {
                    return Err("Wait for the active cache transfer to stop, then try again".into());
                }
            }
            let folders = if action == "clear-songs" {
                vec!["cache"]
            } else {
                vec!["image-cache", "artwork"]
            };
            let root = library.root.canonicalize().map_err(|e| e.to_string())?;
            let copy = library.clone();
            let images = action == "clear-images";
            tauri::async_runtime::spawn_blocking(move || {
                for folder in folders {
                    let target = root.join(folder);
                    if target.exists() {
                        let resolved = target.canonicalize().map_err(|e| e.to_string())?;
                        if resolved.parent() != Some(root.as_path()) {
                            return Err("Invalid cache folder".to_owned());
                        }
                        trash::delete(&resolved).map_err(|e| e.to_string())?;
                    }
                    fs::create_dir_all(target).map_err(|e| e.to_string())?;
                }
                let mut disk = copy.disk.lock().map_err(|_| "Library is busy")?;
                if images {
                    for file in &mut disk.local {
                        file.artwork = false;
                    }
                    for job in &mut disk.jobs {
                        if let Some(file) = job.file.as_mut() {
                            file.artwork = false;
                        }
                    }
                } else {
                    disk.jobs.retain(|j| !j.cache);
                }
                copy.persist(&disk)
            })
            .await
            .map_err(|e| e.to_string())?
        }
        _ => Err("Unknown storage action".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn legacy_library_files_load_without_source_metadata() {
        let file: StoredFile = serde_json::from_value(json!({
            "id": "legacy", "track": {"videoId": "old-track"}, "path": "song.flac",
            "codec": "flac", "sampleRateHz": 48000, "bitDepth": 16, "channels": 2,
            "size": 1000, "addedAt": 1, "modifiedAt": 1, "artwork": false
        }))
        .unwrap();
        assert!(file.source_name.is_none());
        assert!(file.source_id.is_none());
        let source: DownloadSource =
            serde_json::from_value(json!({"url": "https://example.com/audio"})).unwrap();
        assert!(source.source_name.is_none());
        assert!(source.source_id.is_none());
    }
    #[test]
    fn unsafe_download_protocols_are_rejected() {
        for url in [
            "file:///C:/secret",
            "data:audio/flac;base64,AAAA",
            "ftp://host/music",
        ] {
            assert!(validate_source(&DownloadSource {
                url: url.into(),
                source_name: None,
                source_id: None,
                headers: HashMap::new(),
                codec: None,
                mime_type: None,
                manifest: None,
                range_query: false,
                total_bytes: None
            })
            .is_err());
        }
    }
    #[test]
    fn image_types_are_verified_from_bytes() {
        assert_eq!(image_mime(b"<svg onload='x'>"), None);
        assert_eq!(image_mime(b"\x89PNG\r\n\x1a\n"), Some("image/png"));
    }
}

#[cfg(test)]
mod transfer_tests {
    use super::*;
    use std::{
        io::{Read, Write},
        net::TcpListener,
    };
    #[test]
    fn local_scan_reads_tags_and_download_resumes_original_bytes() {
        let root =
            std::env::temp_dir().join(format!("bitchord-library-test-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(root.join("downloads")).unwrap();
        fs::create_dir_all(root.join("artwork")).unwrap();
        let audio = include_bytes!("../tests/fixtures/sample.flac");
        let input = root.join("local.flac");
        fs::write(&input, audio).unwrap();
        let file = metadata(&input, "fixture".into(), None, None, &root).unwrap();
        assert_eq!(file.codec, "flac");
        assert_eq!(file.sample_rate_hz, Some(48000));
        assert_eq!(file.channels, Some(2));
        assert_eq!(file.track["durationSec"], 3.0);
        assert_eq!(scan_paths(&[root.clone()], &[]).len(), 1);
        let library = DeviceLibrary {
            root: root.clone(),
            disk: Arc::new(Mutex::new(Disk::default())),
            running: Arc::new(Mutex::new(HashMap::new())),
            slots: Arc::new(Semaphore::new(2)),
            scan_lock: Arc::new(tokio::sync::Mutex::new(())),
            backend: None,
            music_directory: None,
        };
        let track =
            json!({"videoId":"fixture:audio","title":"Fixture","artists":[],"thumbnail":null});
        let id = uuid::Uuid::new_v4().to_string();
        library.disk.lock().unwrap().jobs.push(DownloadJob {
            id: id.clone(),
            cache: false,
            track: track.clone(),
            status: "downloading".into(),
            downloaded: 0,
            total: None,
            error: None,
            file: None,
            created_at: now(),
        });
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = std::thread::spawn(move || {
            let (mut connection, _) = listener.accept().unwrap();
            let mut buffer = [0; 4096];
            let n = connection.read(&mut buffer).unwrap();
            let request = String::from_utf8_lossy(&buffer[..n]).to_ascii_lowercase();
            assert!(request.contains("range: bytes=8192-"));
            write!(connection,"HTTP/1.1 206 Partial Content\r\nContent-Type: audio/flac\r\nContent-Length: {}\r\nContent-Range: bytes 8192-{}/{}\r\nConnection: close\r\n\r\n",audio.len()-8192,audio.len()-1,audio.len()).unwrap();
            connection.write_all(&audio[8192..]).unwrap();
        });
        let source = DownloadSource {
            url: format!("http://127.0.0.1:{port}/audio"),
            source_name: Some("Fixture provider · Hi-Fi".into()),
            source_id: Some("fixture-provider".into()),
            headers: HashMap::new(),
            codec: Some("flac".into()),
            mime_type: Some("audio/flac".into()),
            manifest: None,
            range_query: false,
            total_bytes: Some(audio.len() as u64),
        };
        fs::write(
            root.join("downloads").join(format!("{id}.part")),
            &audio[..8192],
        )
        .unwrap();
        fs::write(
            root.join("downloads").join(format!("{id}.resume.json")),
            serde_json::to_vec(&json!({"codec":"flac","mime":"audio/flac","size":audio.len()}))
                .unwrap(),
        )
        .unwrap();
        let runtime = tokio::runtime::Runtime::new().unwrap();
        runtime
            .block_on(download_file(
                &library,
                &reqwest::Client::new(),
                &id,
                track,
                source,
            ))
            .unwrap();
        server.join().unwrap();
        let file = library.disk.lock().unwrap().jobs[0].file.clone().unwrap();
        assert_eq!(fs::read(&file.path).unwrap(), audio);
        assert_eq!(
            file.source_name.as_deref(),
            Some("Fixture provider · Hi-Fi")
        );
        assert_eq!(file.source_id.as_deref(), Some("fixture-provider"));
        let persisted: Disk =
            serde_json::from_slice(&fs::read(root.join("media-library.json")).unwrap()).unwrap();
        let saved = persisted.jobs[0].file.as_ref().unwrap();
        assert_eq!(saved.source_name, file.source_name);
        assert_eq!(saved.source_id, file.source_id);
        assert_eq!(library.disk.lock().unwrap().jobs[0].status, "completed");
        // This exact fixture directory was created by this test.
        fs::remove_dir_all(root).unwrap();
    }
}

#[cfg(test)]
mod cache_tests {
    use super::*;
    #[test]
    fn eviction_keeps_saved_downloads_and_paths_outside_the_cache() {
        let root =
            std::env::temp_dir().join(format!("bitchord-cache-test-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(root.join("cache")).unwrap();
        fs::create_dir_all(root.join("downloads")).unwrap();
        fs::create_dir_all(root.join("artwork")).unwrap();
        let library = DeviceLibrary {
            root: root.clone(),
            music_directory: None,
            backend: None,
            disk: Arc::new(Mutex::new(Disk::default())),
            running: Arc::new(Mutex::new(HashMap::new())),
            slots: Arc::new(Semaphore::new(2)),
            scan_lock: Arc::new(tokio::sync::Mutex::new(())),
        };
        for (id, cache, at, folder) in [
            ("old", true, 1, "cache"),
            ("saved", false, 0, "downloads"),
            ("new", true, 3, "cache"),
            ("outside", true, 0, ""),
        ] {
            let path = root.join(folder).join(format!("{id}.flac"));
            fs::write(&path, include_bytes!("../tests/fixtures/sample.flac")).unwrap();
            let mut file = metadata(&path, id.into(), None, None, &root).unwrap();
            file.size = 60;
            library.disk.lock().unwrap().jobs.push(DownloadJob {
                id: id.into(),
                cache,
                track: file.track.clone(),
                status: "completed".into(),
                downloaded: 60,
                total: Some(60),
                error: None,
                file: Some(file),
                created_at: at,
            });
        }
        library.prune_cache_to(100).unwrap();
        assert!(!root.join("cache/old.flac").exists());
        assert!(root.join("cache/new.flac").exists());
        assert!(root.join("downloads/saved.flac").exists());
        assert!(root.join("outside.flac").exists());
        assert!(!library
            .disk
            .lock()
            .unwrap()
            .jobs
            .iter()
            .any(|j| j.id == "old"));
        fs::remove_dir_all(root).unwrap();
    }
}
