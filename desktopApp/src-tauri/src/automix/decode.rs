//! Bounded native decode -> mono chunks plus the existing vocal model windows.
//! PCM crosses IPC as binary with backpressure; a complete stereo track is never retained.
use serde::Serialize;
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
use tauri::State;
use tokio::sync::{mpsc, oneshot, Semaphore};

#[cfg_attr(not(windows), allow(dead_code))]
mod timing;
#[cfg(windows)]
mod windows;

const RATE: usize = 44_100;
const WINDOW: usize = 958 * 1024;
const MAX_FRAMES: usize = RATE * 1200;
const CHUNK: usize = 32_768;
const STALE: Duration = Duration::from_secs(30);

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DecodeError {
    kind: &'static str,
    message: String,
}
impl DecodeError {
    fn new(kind: &'static str, message: impl Into<String>) -> Self {
        Self {
            kind,
            message: message.into(),
        }
    }
    fn cancelled() -> Self {
        Self::new("cancelled", "AutoMix decoding stopped")
    }
}
type Part = Result<Vec<u8>, DecodeError>;
struct Job {
    cancelled: Arc<AtomicBool>,
    receiver: tokio::sync::Mutex<mpsc::Receiver<Part>>,
    touched: Mutex<Instant>,
    finished: AtomicBool,
    done: tokio::sync::Notify,
}
pub struct DecodeService {
    jobs: Mutex<HashMap<String, Arc<Job>>>,
    serial: Arc<Semaphore>,
}
impl Default for DecodeService {
    fn default() -> Self {
        Self {
            jobs: Mutex::new(HashMap::new()),
            serial: Arc::new(Semaphore::new(1)),
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DecodeInfo {
    sample_rate: usize,
}

fn request_id(value: &str) -> Result<&str, DecodeError> {
    if value.len() != 36 || !value.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') {
        return Err(DecodeError::new(
            "invalid",
            "Invalid AutoMix decode request",
        ));
    }
    Ok(value)
}

#[tauri::command]
pub async fn desktop_automix_decode_start(
    window: tauri::WebviewWindow,
    service: State<'_, DecodeService>,
    request: tauri::ipc::Request<'_>,
) -> Result<DecodeInfo, DecodeError> {
    super::super::verify_main(&window).map_err(|e| DecodeError::new("invalid", e))?;
    let id = request_id(
        request
            .headers()
            .get("x-bitchord-decode-id")
            .and_then(|value| value.to_str().ok())
            .unwrap_or_default(),
    )?
    .to_owned();
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(DecodeError::new(
            "invalid",
            "Expected compressed audio bytes",
        ));
    };
    if bytes.is_empty() || bytes.len() > 96 * 1024 * 1024 {
        return Err(DecodeError::new(
            "limit",
            "AutoMix source exceeds the decode budget",
        ));
    }
    let (send, receive) = mpsc::channel(2);
    let job = Arc::new(Job {
        cancelled: Arc::new(AtomicBool::new(false)),
        receiver: tokio::sync::Mutex::new(receive),
        touched: Mutex::new(Instant::now()),
        finished: AtomicBool::new(false),
        done: tokio::sync::Notify::new(),
    });
    {
        let mut jobs = service.jobs.lock().unwrap();
        jobs.retain(|_, old| {
            let keep = old.touched.lock().unwrap().elapsed() < STALE;
            if !keep {
                old.cancelled.store(true, Ordering::Relaxed);
            }
            keep
        });
        if jobs.contains_key(&id) || jobs.len() >= 2 {
            return Err(DecodeError::new("busy", "AutoMix decoder is busy"));
        }
        jobs.insert(id.clone(), job.clone());
    }
    let bytes = bytes.clone();
    let serial = service.serial.clone();
    let (ready, initialized) = oneshot::channel();
    tauri::async_runtime::spawn(async move {
        let _permit = serial.acquire_owned().await.unwrap();
        let worker_job = job.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let job = worker_job;
            let mut ready = Some(ready);
            let sink = |mut part: Part| -> Result<(), DecodeError> {
                let deadline = Instant::now() + STALE;
                loop {
                    if job.cancelled.load(Ordering::Relaxed) {
                        return Err(DecodeError::cancelled());
                    }
                    match send.try_send(part) {
                        Ok(()) => return Ok(()),
                        Err(mpsc::error::TrySendError::Closed(_)) => {
                            return Err(DecodeError::cancelled())
                        }
                        Err(mpsc::error::TrySendError::Full(value)) => part = value,
                    }
                    if Instant::now() >= deadline {
                        return Err(DecodeError::cancelled());
                    }
                    std::thread::sleep(Duration::from_millis(2));
                }
            };
            let result = decode(
                bytes,
                &job.cancelled,
                || {
                    if let Some(ready) = ready.take() {
                        let _ = ready.send(Ok(DecodeInfo { sample_rate: RATE }));
                    }
                },
                &sink,
            );
            if let Err(error) = result {
                if let Some(ready) = ready.take() {
                    let _ = ready.send(Err(error));
                } else {
                    let _ = sink(Err(error));
                }
            }
        })
        .await
        .ok();
        job.finished.store(true, Ordering::Release);
        job.done.notify_one();
    });
    let result = initialized
        .await
        .unwrap_or_else(|_| Err(DecodeError::new("decode", "AutoMix decoder stopped")));
    if result.is_err() {
        service.jobs.lock().unwrap().remove(&id);
    }
    result
}

#[tauri::command]
pub async fn desktop_automix_decode_read(
    window: tauri::WebviewWindow,
    service: State<'_, DecodeService>,
    id: String,
) -> Result<tauri::ipc::Response, DecodeError> {
    super::super::verify_main(&window).map_err(|e| DecodeError::new("invalid", e))?;
    request_id(&id)?;
    let job = service
        .jobs
        .lock()
        .unwrap()
        .get(&id)
        .cloned()
        .ok_or_else(DecodeError::cancelled)?;
    *job.touched.lock().unwrap() = Instant::now();
    let part = job
        .receiver
        .lock()
        .await
        .recv()
        .await
        .ok_or_else(|| DecodeError::new("decode", "AutoMix decode stream ended early"))??;
    Ok(tauri::ipc::Response::new(part))
}

#[tauri::command]
pub async fn desktop_automix_decode_release(
    window: tauri::WebviewWindow,
    service: State<'_, DecodeService>,
    id: String,
) -> Result<(), String> {
    super::super::verify_main(&window)?;
    let job = service.jobs.lock().unwrap().remove(&id);
    if let Some(job) = job {
        job.cancelled.store(true, Ordering::Relaxed);
        job.receiver.lock().await.close();
        if !job.finished.load(Ordering::Acquire) {
            let _ = tokio::time::timeout(Duration::from_secs(5), job.done.notified()).await;
        }
    }
    Ok(())
}

fn decode(
    bytes: Vec<u8>,
    cancelled: &AtomicBool,
    ready: impl FnMut(),
    sink: &impl Fn(Part) -> Result<(), DecodeError>,
) -> Result<(), DecodeError> {
    #[cfg(windows)]
    {
        windows::decode(bytes, cancelled, ready, sink)
    }
    #[cfg(not(windows))]
    {
        let _ = (bytes, cancelled, ready, sink);
        Err(DecodeError::new(
            "unsupported",
            "Native analysis decoder is unavailable on this platform",
        ))
    }
}

// Little endian header: kind (0 mono, 1 vocal, 2 end), sample offset, count,
// vocal slot (window index * 2 + channel). Each payload owns independent storage.
#[cfg_attr(not(windows), allow(dead_code))]
fn packet(kind: u32, offset: usize, count: usize, slot: usize) -> Vec<u8> {
    let mut bytes = Vec::with_capacity(16 + count * 4);
    for value in [kind, offset as u32, count as u32, slot as u32] {
        bytes.extend_from_slice(&value.to_le_bytes());
    }
    bytes
}

#[cfg_attr(not(windows), allow(dead_code))]
struct Collector {
    frames: usize,
    mono: Vec<u8>,
    head: Vec<[f32; 2]>,
    tail: Vec<[f32; 2]>,
}
#[cfg_attr(not(windows), allow(dead_code))]
impl Collector {
    fn new() -> Self {
        Self {
            frames: 0,
            mono: packet(0, 0, 0, 0),
            head: Vec::with_capacity(2 * WINDOW),
            tail: Vec::with_capacity(3 * WINDOW),
        }
    }
    fn push(
        &mut self,
        pcm: &[f32],
        channels: usize,
        sink: &impl Fn(Part) -> Result<(), DecodeError>,
    ) -> Result<(), DecodeError> {
        if self.frames + pcm.len() / channels > MAX_FRAMES {
            return Err(DecodeError::new(
                "limit",
                "AutoMix analysis supports up to 20 minutes",
            ));
        }
        for frame in pcm.chunks_exact(channels) {
            if frame.iter().any(|x| !x.is_finite() || x.abs() > 32.0) {
                return Err(DecodeError::new("decode", "Invalid decoded audio samples"));
            }
            let stereo = [frame[0], *frame.get(1).unwrap_or(&frame[0])];
            if self.frames < 2 * WINDOW {
                self.head.push(stereo);
            } else if self.tail.len() < 3 * WINDOW {
                self.tail.push(stereo);
            } else {
                self.tail[(self.frames - 2 * WINDOW) % (3 * WINDOW)] = stereo;
            }
            let mono = if channels == 1 {
                frame[0]
            } else {
                frame[0] / 2.0 + frame[1] / 2.0
            };
            self.mono.extend_from_slice(&mono.to_le_bytes());
            self.frames += 1;
            if self.mono.len() == 16 + CHUNK * 4 {
                self.flush(sink)?;
            }
        }
        Ok(())
    }
    fn flush(
        &mut self,
        sink: &impl Fn(Part) -> Result<(), DecodeError>,
    ) -> Result<(), DecodeError> {
        let count = (self.mono.len() - 16) / 4;
        if count == 0 {
            return Ok(());
        }
        self.mono[4..8].copy_from_slice(&((self.frames - count) as u32).to_le_bytes());
        self.mono[8..12].copy_from_slice(&(count as u32).to_le_bytes());
        sink(Ok(std::mem::replace(&mut self.mono, packet(0, 0, 0, 0))))
    }
    fn finish(
        mut self,
        sink: &impl Fn(Part) -> Result<(), DecodeError>,
    ) -> Result<(), DecodeError> {
        self.flush(sink)?;
        if self.frames == 0 {
            return Err(DecodeError::new(
                "decode",
                "Audio source contains no samples",
            ));
        }
        let mut starts = Vec::new();
        for start in [0, WINDOW] {
            if start + WINDOW <= self.frames {
                starts.push(start);
            }
        }
        for k in 1..=3 {
            if self.frames >= (k + 2) * WINDOW {
                starts.push(self.frames - k * WINDOW);
            }
        }
        for (index, start) in starts.into_iter().enumerate() {
            if index == 2 {
                self.head = Vec::new();
            }
            for channel in 0..2 {
                let mut bytes = packet(1, start, WINDOW, index * 2 + channel);
                for position in start..start + WINDOW {
                    let value = if position < self.head.len() {
                        self.head[position][channel]
                    } else {
                        self.tail[(position - 2 * WINDOW) % (3 * WINDOW)][channel]
                    };
                    bytes.extend_from_slice(&value.to_le_bytes());
                }
                sink(Ok(bytes))?;
            }
        }
        sink(Ok(packet(2, self.frames, 0, 0)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn header(bytes: &[u8], index: usize) -> usize {
        u32::from_le_bytes(bytes[index * 4..index * 4 + 4].try_into().unwrap()) as usize
    }
    fn stereo(at: usize) -> [f32; 2] {
        [(at % 997) as f32 / 1024.0, -((at % 991) as f32) / 1024.0]
    }

    #[test]
    fn streamed_mono_and_every_vocal_window_match_the_original_sample_offsets() {
        let frames = RATE * 130 + 73;
        let seen = std::cell::Cell::new(0);
        let windows = std::cell::Cell::new(0);
        let sink = |part: Part| {
            let bytes = part?;
            let kind = header(&bytes, 0);
            let offset = header(&bytes, 1);
            let count = header(&bytes, 2);
            let slot = header(&bytes, 3);
            if kind == 0 {
                assert_eq!(offset, seen.get());
                assert!(count <= CHUNK);
                seen.set(offset + count);
            } else if kind == 1 {
                assert_eq!(count, WINDOW);
                let starts = [
                    0,
                    WINDOW,
                    frames - WINDOW,
                    frames - 2 * WINDOW,
                    frames - 3 * WINDOW,
                ];
                assert_eq!(offset, starts[slot / 2]);
                windows.set(windows.get() + 1);
            } else {
                assert_eq!(offset, frames);
                return Ok(());
            }
            for (i, sample) in bytes[16..].chunks_exact(4).enumerate() {
                let pair = stereo(offset + i);
                let expected = if kind == 0 {
                    pair[0] / 2.0 + pair[1] / 2.0
                } else {
                    pair[slot % 2]
                };
                assert_eq!(f32::from_le_bytes(sample.try_into().unwrap()), expected);
            }
            Ok(())
        };
        let mut collector = Collector::new();
        for start in (0..frames).step_by(7813) {
            let block: Vec<f32> = (start..(start + 7813).min(frames))
                .flat_map(stereo)
                .collect();
            collector.push(&block, 2, &sink).unwrap();
            assert!(collector.head.len() <= 2 * WINDOW);
            assert!(collector.tail.len() <= 3 * WINDOW);
        }
        collector.finish(&sink).unwrap();
        assert_eq!(seen.get(), frames);
        assert_eq!(windows.get(), 10);
    }

    #[test]
    fn short_mono_has_no_incomplete_vocal_windows_and_keeps_original_amplitude() {
        let mut collector = Collector::new();
        let output = std::cell::RefCell::new(Vec::new());
        let sink = |part: Part| {
            output.borrow_mut().push(part?);
            Ok(())
        };
        collector.push(&[0.8; 127], 1, &sink).unwrap();
        collector.finish(&sink).unwrap();
        let output = output.borrow();
        assert_eq!(output.len(), 2);
        assert_eq!(header(&output[0], 2), 127);
        assert_eq!(&output[0][16..20], &0.8f32.to_le_bytes());
        assert_eq!(header(&output[1], 1), 127);
    }

    #[test]
    fn corrupt_samples_and_over_budget_tracks_stop_before_allocating_more_pcm() {
        let mut collector = Collector::new();
        assert!(collector.push(&[f32::NAN], 1, &|_| Ok(())).is_err());
        collector.frames = MAX_FRAMES;
        assert_eq!(
            collector.push(&[0.0], 1, &|_| Ok(())).unwrap_err().kind,
            "limit"
        );
    }

    #[test]
    #[ignore = "native codec parity diagnostic: requires BITCHORD_DECODE_FIXTURES directory"]
    fn dump_native_codec_fixtures() {
        use std::{fs, io::Write};
        let directory =
            std::path::PathBuf::from(std::env::var_os("BITCHORD_DECODE_FIXTURES").unwrap());
        for input in fs::read_dir(&directory)
            .unwrap()
            .flatten()
            .map(|entry| entry.path())
        {
            if !matches!(
                input.extension().and_then(|x| x.to_str()),
                Some("wav" | "flac" | "mp3" | "m4a" | "webm" | "ogg")
            ) {
                continue;
            }
            let name = input.file_name().unwrap().to_string_lossy();
            let file = std::cell::RefCell::new(
                fs::File::create(directory.join(format!("{name}.native.f32"))).unwrap(),
            );
            let frames = std::cell::Cell::new(0);
            let started = Instant::now();
            let result = decode(
                fs::read(&input).unwrap(),
                &AtomicBool::new(false),
                || {},
                &|part| {
                    let part = part?;
                    match header(&part, 0) {
                        0 => file.borrow_mut().write_all(&part[16..]).unwrap(),
                        1 => fs::write(
                            directory.join(format!("{name}.vocal-{}.f32", header(&part, 3))),
                            &part[16..],
                        )
                        .unwrap(),
                        2 => frames.set(header(&part, 1)),
                        _ => unreachable!(),
                    }
                    Ok(())
                },
            );
            let report = serde_json::json!({ "frames": frames.get(), "elapsedMs": started.elapsed().as_millis(), "error": result.err() });
            fs::write(
                directory.join(format!("{name}.native.json")),
                serde_json::to_vec_pretty(&report).unwrap(),
            )
            .unwrap();
            println!("{name}: {report}");
        }
    }
}
