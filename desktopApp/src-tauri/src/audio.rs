//! Native output discovery and PCM routing. No capture device or microphone permission is used.
use cpal::{
    traits::{DeviceTrait, HostTrait, StreamTrait},
    FromSample, SampleFormat, SizedSample,
};
use serde::Serialize;
use std::{
    fmt,
    ops::AddAssign,
    sync::atomic::{AtomicBool, AtomicU32, AtomicU64, AtomicUsize, Ordering},
    sync::{Arc, Mutex},
};

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OutputDevice {
    id: String,
    name: String,
    kind: &'static str,
    transport: &'static str,
}

#[derive(Default, Clone)]
pub struct AudioOutput(Arc<Mutex<Option<Session>>>);
struct Session {
    id: u32,
    _stream: cpal::Stream,
    buffer: Arc<PcmBuffer>,
}
static NEXT_SESSION: AtomicU32 = AtomicU32::new(1);

/// Atomic counter supporting AddAssign and equality with u64 for tests and metrics.
#[derive(Default)]
pub struct Counter(AtomicU64);

impl Counter {
    pub fn new(val: u64) -> Self {
        Self(AtomicU64::new(val))
    }
    pub fn get(&self) -> u64 {
        self.0.load(Ordering::Relaxed)
    }
    pub fn add(&self, val: u64) {
        self.0.fetch_add(val, Ordering::Relaxed);
    }
}

impl AddAssign<u64> for Counter {
    fn add_assign(&mut self, rhs: u64) {
        self.0.fetch_add(rhs, Ordering::Relaxed);
    }
}

impl PartialEq<u64> for Counter {
    fn eq(&self, other: &u64) -> bool {
        self.0.load(Ordering::Relaxed) == *other
    }
}

impl PartialEq<Counter> for u64 {
    fn eq(&self, other: &Counter) -> bool {
        *self == other.0.load(Ordering::Relaxed)
    }
}

impl fmt::Debug for Counter {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.0.load(Ordering::Relaxed))
    }
}

impl fmt::Display for Counter {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.0.load(Ordering::Relaxed))
    }
}

/// Lock-free single-producer single-consumer ring buffer for stereo audio samples.
pub struct SamplesQueue {
    storage: Vec<AtomicU32>,
    read_pos: AtomicUsize,
    write_pos: AtomicUsize,
    capacity: usize,
}

impl SamplesQueue {
    pub fn new(capacity: usize) -> Self {
        let size = capacity + 1;
        let mut storage = Vec::with_capacity(size);
        for _ in 0..size {
            storage.push(AtomicU32::new(0));
        }
        Self {
            storage,
            read_pos: AtomicUsize::new(0),
            write_pos: AtomicUsize::new(0),
            capacity,
        }
    }

    pub fn len(&self) -> usize {
        let w = self.write_pos.load(Ordering::Acquire);
        let r = self.read_pos.load(Ordering::Acquire);
        let size = self.capacity + 1;
        if w >= r {
            w - r
        } else {
            size - (r - w)
        }
    }

    #[allow(dead_code)]
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    pub fn push_back(&self, value: f32) {
        let w = self.write_pos.load(Ordering::Relaxed);
        let size = self.capacity + 1;
        let next = (w + 1) % size;
        let r = self.read_pos.load(Ordering::Acquire);
        if next == r {
            // Buffer is full: advance read pointer to drop oldest sample cleanly.
            self.read_pos.store((r + 1) % size, Ordering::Release);
        }
        self.storage[w].store(value.to_bits(), Ordering::Relaxed);
        self.write_pos.store(next, Ordering::Release);
    }

    pub fn pop_front(&self) -> Option<f32> {
        let r = self.read_pos.load(Ordering::Relaxed);
        let w = self.write_pos.load(Ordering::Acquire);
        if r == w {
            return None;
        }
        let size = self.capacity + 1;
        let val = f32::from_bits(self.storage[r].load(Ordering::Relaxed));
        self.read_pos.store((r + 1) % size, Ordering::Release);
        Some(val)
    }

    pub fn drain(&self, range: std::ops::RangeTo<usize>) {
        let drop_count = range.end;
        let r = self.read_pos.load(Ordering::Relaxed);
        let size = self.capacity + 1;
        let current_len = self.len();
        let actual_drop = drop_count.min(current_len);
        let new_r = (r + actual_drop) % size;
        self.read_pos.store(new_r, Ordering::Release);
    }
}

/// Bounded, lock-free stereo audio queue. The audio callback never contends on IPC locks.
pub struct PcmBuffer {
    pub samples: SamplesQueue,
    pub capacity: usize,
    pub preroll: usize,
    pub ready: AtomicBool,
    pub error: Mutex<Option<String>>,
    pub frames_written: Counter,
    pub frames_played: Counter,
    pub underruns: Counter,
    fade: AtomicU32,
    last_left: AtomicU32,
    last_right: AtomicU32,
    drift_counter: AtomicUsize,
}

impl PcmBuffer {
    fn new(rate: u32) -> Self {
        // 500ms stereo capacity gives resilience against IPC/render scheduling spikes.
        let capacity = rate as usize;
        let preroll = (rate as usize * 120 / 1000) * 2;
        Self {
            samples: SamplesQueue::new(capacity),
            capacity,
            preroll,
            ready: AtomicBool::new(false),
            error: Mutex::new(None),
            frames_written: Counter::new(0),
            frames_played: Counter::new(0),
            underruns: Counter::new(0),
            fade: AtomicU32::new(1.0f32.to_bits()),
            last_left: AtomicU32::new(0),
            last_right: AtomicU32::new(0),
            drift_counter: AtomicUsize::new(0),
        }
    }
    fn push(&self, bytes: &[u8]) -> Result<(), String> {
        if let Ok(guard) = self.error.lock() {
            if let Some(error) = guard.as_ref() {
                return Err(error.clone());
            }
        }
        if bytes.is_empty() || bytes.len() % 8 != 0 || bytes.len() > 32768 {
            return Err("Invalid stereo PCM packet".into());
        }
        let incoming = bytes.len() / 4;
        if incoming > self.capacity {
            return Err("PCM packet is too large".into());
        }
        if self.samples.len() + incoming > self.capacity {
            let drop = self.samples.len() + incoming - self.capacity;
            self.samples.drain(..drop);
        }
        for sample in bytes.chunks_exact(4) {
            let value = f32::from_le_bytes(sample.try_into().unwrap());
            self.samples.push_back(if value.is_finite() {
                value.clamp(-1.0, 1.0)
            } else {
                0.0
            });
        }
        self.frames_written.add((incoming / 2) as u64);
        Ok(())
    }
    fn render<T: SizedSample + FromSample<f32>>(&self, data: &mut [T], channels: usize) {
        let current_samples = self.samples.len();
        let was_ready = self.ready.load(Ordering::Acquire);
        if !was_ready && current_samples >= self.preroll {
            self.ready.store(true, Ordering::Release);
        }
        let is_ready = self.ready.load(Ordering::Acquire);

        let target_high = self.capacity * 4 / 5;

        for frame in data.chunks_mut(channels) {
            if !is_ready || self.samples.len() < 2 {
                if is_ready {
                    self.underruns.add(1);
                    self.ready.store(false, Ordering::Release);
                }
                // Smooth fade down on underrun to prevent harsh step clicks
                let current_fade = f32::from_bits(self.fade.load(Ordering::Relaxed));
                if current_fade > 0.0 {
                    let new_fade = (current_fade - 1.0 / 64.0).max(0.0);
                    self.fade.store(new_fade.to_bits(), Ordering::Relaxed);
                    let last_l = f32::from_bits(self.last_left.load(Ordering::Relaxed)) * new_fade;
                    let last_r = f32::from_bits(self.last_right.load(Ordering::Relaxed)) * new_fade;
                    frame.fill(T::from_sample(0.0));
                    frame[0] = T::from_sample(if channels == 1 { (last_l + last_r) * 0.5 } else { last_l });
                    if channels > 1 {
                        frame[1] = T::from_sample(last_r);
                    }
                } else {
                    frame.fill(T::from_sample(0.0));
                }
                continue;
            }

            // Smooth fade up only if recovering from an underrun
            let has_underruns = self.underruns.get() > 0;
            let fade_factor = if has_underruns {
                let current_fade = f32::from_bits(self.fade.load(Ordering::Relaxed));
                if current_fade < 1.0 {
                    let next_fade = (current_fade + 1.0 / 64.0).min(1.0);
                    self.fade.store(next_fade.to_bits(), Ordering::Relaxed);
                    next_fade
                } else {
                    1.0
                }
            } else {
                1.0
            };

            let mut left = self.samples.pop_front().unwrap();
            let mut right = self.samples.pop_front().unwrap();

            // Clock drift adjustment: gently skip 1 stereo frame every 512 frames if queue is overflowing
            let q_len = self.samples.len();
            let drift = self.drift_counter.fetch_add(1, Ordering::Relaxed);
            if drift % 512 == 0 && q_len > target_high && q_len >= 4 {
                let _ = self.samples.pop_front();
                let _ = self.samples.pop_front();
            }

            self.last_left.store(left.to_bits(), Ordering::Relaxed);
            self.last_right.store(right.to_bits(), Ordering::Relaxed);

            if fade_factor < 1.0 {
                left *= fade_factor;
                right *= fade_factor;
            }

            self.frames_played.add(1);
            frame.fill(T::from_sample(0.0));
            frame[0] = T::from_sample(if channels == 1 {
                (left + right) * 0.5
            } else {
                left
            });
            if channels > 1 {
                frame[1] = T::from_sample(right);
            }
        }
    }
}

pub(crate) fn output_transport(description: &cpal::DeviceDescription) -> &'static str {
    use cpal::InterfaceType;
    match description.interface_type() {
        InterfaceType::Bluetooth => "bluetooth",
        InterfaceType::Usb => "usb",
        InterfaceType::Hdmi => "hdmi",
        InterfaceType::DisplayPort => "displayport",
        InterfaceType::Spdif => "spdif",
        InterfaceType::BuiltIn | InterfaceType::Pci => "builtin",
        InterfaceType::Line | InterfaceType::FireWire | InterfaceType::Thunderbolt => "wired",
        _ => "unknown",
    }
}

fn describe(device: &cpal::Device) -> Result<OutputDevice, String> {
    let description = device.description().map_err(|e| e.to_string())?;
    let kind = match description.device_type() {
        cpal::DeviceType::Speaker => "speaker",
        cpal::DeviceType::Headphones | cpal::DeviceType::Headset => "headphones",
        _ => "unknown",
    };
    Ok(OutputDevice {
        id: format!("native:{}", device.id().map_err(|e| e.to_string())?),
        name: description.name().to_owned(),
        kind,
        transport: output_transport(&description),
    })
}
fn devices() -> Result<Vec<OutputDevice>, String> {
    let host = cpal::default_host();
    let mut outputs: Vec<_> = host
        .output_devices()
        .map_err(|e| e.to_string())?
        .filter_map(|device| describe(&device).ok())
        .collect();
    outputs.sort_by(|a, b| {
        a.name
            .to_lowercase()
            .cmp(&b.name.to_lowercase())
            .then(a.id.cmp(&b.id))
    });
    outputs.dedup_by(|a, b| a.id == b.id);
    Ok(outputs)
}

#[tauri::command]
pub async fn desktop_audio_outputs(
    window: tauri::WebviewWindow,
) -> Result<Vec<OutputDevice>, String> {
    super::verify_main(&window)?;
    tauri::async_runtime::spawn_blocking(devices)
        .await
        .map_err(|e| e.to_string())?
}

fn build<T: SizedSample + FromSample<f32>>(
    device: &cpal::Device,
    config: cpal::StreamConfig,
    buffer: Arc<PcmBuffer>,
) -> Result<cpal::Stream, String> {
    let channels = config.channels as usize;
    let errors = buffer.clone();
    device
        .build_output_stream(
            config,
            move |data: &mut [T], _| {
                buffer.render(data, channels);
            },
            move |error| {
                // Xruns are recoverable. Device removal causes the renderer to restore the system route.
                if !matches!(
                    error.kind(),
                    cpal::ErrorKind::Xrun | cpal::ErrorKind::RealtimeDenied
                ) {
                    if let Ok(mut queue_error) = errors.error.lock() {
                        *queue_error = Some(error.to_string());
                    }
                }
            },
            None,
        )
        .map_err(|e| e.to_string())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StartedOutput {
    session: u32,
    device: OutputDevice,
    sample_rate: u32,
}

impl AudioOutput {
    #[cfg(windows)]
    pub(crate) fn has_session(&self) -> bool {
        self.0.lock().is_ok_and(|current| current.is_some())
    }

    fn start(&self, id: String, rate: u32) -> Result<StartedOutput, String> {
        if !(8000..=192000).contains(&rate) {
            return Err("Unsupported playback sample rate".into());
        }
        let id = id
            .strip_prefix("native:")
            .ok_or("Select a native audio output")?;
        let device_id = id.parse().map_err(|_| "Invalid audio output ID")?;
        let device = cpal::default_host()
            .device_by_id(&device_id)
            .ok_or("Audio output is disconnected")?;
        let description = describe(&device)?;
        // Keep the Web Audio sample rate, avoiding an extra resampler or any lossy encoding.
        // CPAL's shared-mode backends perform any conversion required by the system mixer.
        let mut configs: Vec<_> = device
            .supported_output_configs()
            .map_err(|e| e.to_string())?
            .filter(|c| c.min_sample_rate() <= rate && rate <= c.max_sample_rate())
            .collect();
        configs.sort_by_key(|c| {
            (
                c.channels() != 2,
                c.channels() > 2,
                match c.sample_format() {
                    SampleFormat::F32 => 0,
                    SampleFormat::I32 => 1,
                    SampleFormat::I24 => 2,
                    SampleFormat::F64 => 3,
                    _ => 4,
                },
                c.channels(),
            )
        });
        let supported = configs.first().ok_or("This output does not support the player's sample rate. Check its format in system sound settings.")?;
        let format = supported.sample_format();
        let config = supported.with_sample_rate(rate).config();
        let buffer = Arc::new(PcmBuffer::new(rate));
        let stream = match format {
            SampleFormat::F32 => build::<f32>(&device, config, buffer.clone()),
            SampleFormat::F64 => build::<f64>(&device, config, buffer.clone()),
            SampleFormat::I16 => build::<i16>(&device, config, buffer.clone()),
            SampleFormat::I24 => build::<cpal::I24>(&device, config, buffer.clone()),
            SampleFormat::I32 => build::<i32>(&device, config, buffer.clone()),
            SampleFormat::I8 => build::<i8>(&device, config, buffer.clone()),
            SampleFormat::I64 => build::<i64>(&device, config, buffer.clone()),
            SampleFormat::U8 => build::<u8>(&device, config, buffer.clone()),
            SampleFormat::U16 => build::<u16>(&device, config, buffer.clone()),
            SampleFormat::U32 => build::<u32>(&device, config, buffer.clone()),
            SampleFormat::U64 => build::<u64>(&device, config, buffer.clone()),
            _ => Err("Unsupported audio output format".into()),
        }?;
        stream.play().map_err(|e| e.to_string())?;
        let id = NEXT_SESSION.fetch_add(1, Ordering::Relaxed);
        let old = self
            .0
            .lock()
            .map_err(|_| "Audio output is busy")?
            .replace(Session {
                id,
                _stream: stream,
                buffer,
            });
        drop(old);
        Ok(StartedOutput {
            session: id,
            device: description,
            sample_rate: rate,
        })
    }
    fn write(&self, packet: &[u8]) -> Result<(), String> {
        if packet.len() < 12 {
            return Err("Invalid audio packet".into());
        }
        let id = u32::from_le_bytes(packet[..4].try_into().unwrap());
        let buffer = {
            let current = self.0.lock().map_err(|_| "Audio output is busy")?;
            let Some(current) = current.as_ref().filter(|s| s.id == id) else {
                return Ok(()); // Ignore an old route's in-flight packet after a device switch.
            };
            current.buffer.clone()
        };
        buffer.push(&packet[4..])
    }
    fn stop(&self) -> Result<(), String> {
        let old = self.0.lock().map_err(|_| "Audio output is busy")?.take();
        drop(old);
        Ok(())
    }
}

#[tauri::command]
pub async fn desktop_audio_start(
    window: tauri::WebviewWindow,
    audio: tauri::State<'_, AudioOutput>,
    device_id: String,
    sample_rate: u32,
) -> Result<StartedOutput, String> {
    super::verify_main(&window)?;
    let audio = audio.inner().clone();
    let started = tauri::async_runtime::spawn_blocking(move || audio.start(device_id, sample_rate))
        .await
        .map_err(|e| e.to_string())??;
    #[cfg(windows)]
    crate::memory::sync_webview_memory(&window);
    Ok(started)
}
#[tauri::command]
pub fn desktop_audio_write(
    window: tauri::WebviewWindow,
    audio: tauri::State<'_, AudioOutput>,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    super::verify_main(&window)?;
    match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => audio.write(bytes),
        _ => Err("Expected binary PCM".into()),
    }
}
#[tauri::command]
pub fn desktop_audio_stop(
    window: tauri::WebviewWindow,
    audio: tauri::State<'_, AudioOutput>,
) -> Result<(), String> {
    super::verify_main(&window)?;
    audio.stop()?;
    #[cfg(windows)]
    crate::memory::sync_webview_memory(&window);
    Ok(())
}
#[tauri::command]
pub fn desktop_audio_status(
    window: tauri::WebviewWindow,
    audio: tauri::State<'_, AudioOutput>,
) -> Result<serde_json::Value, String> {
    super::verify_main(&window)?;
    let current = audio.0.lock().map_err(|_| "Audio output is busy")?;
    let Some(current) = current.as_ref() else {
        return Ok(serde_json::json!({"active":false}));
    };
    let err = current.buffer.error.lock().ok().and_then(|e| e.clone());
    Ok(
        serde_json::json!({
            "active": true,
            "session": current.id,
            "framesWritten": current.buffer.frames_written.get(),
            "framesPlayed": current.buffer.frames_played.get(),
            "queuedFrames": current.buffer.samples.len() / 2,
            "underruns": current.buffer.underruns.get(),
            "error": err
        }),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    fn bytes(samples: &[f32]) -> Vec<u8> {
        samples.iter().flat_map(|s| s.to_le_bytes()).collect()
    }
    #[test]
    fn pcm_is_stereo_and_not_lossily_encoded() {
        let mut queue = PcmBuffer::new(8000);
        queue.preroll = 2;
        queue
            .push(&bytes(&[0.12345678, -0.8765432, 0.5, -0.5]))
            .unwrap();
        let mut output = [0.0f32; 4];
        queue.render(&mut output, 2);
        assert_eq!(output, [0.12345678, -0.8765432, 0.5, -0.5]);
        assert_eq!(queue.frames_played, 2);
    }
    #[test]
    fn jitter_buffer_prevents_partial_playback_and_stale_backlog() {
        let queue = PcmBuffer::new(8000);
        queue.push(&bytes(&[0.5; 200])).unwrap();
        let mut output = [1.0f32; 200];
        queue.render(&mut output, 2);
        assert_eq!(output, [0.0; 200]);
        queue.push(&bytes(&vec![0.25; queue.capacity])).unwrap();
        assert_eq!(queue.samples.len(), queue.capacity);
        queue.render(&mut output, 2);
        assert_eq!(output, [0.25; 200]);
    }
    #[test]
    fn invalid_and_nonfinite_packets_cannot_reach_the_device() {
        let mut queue = PcmBuffer::new(8000);
        assert!(queue.push(&[0; 7]).is_err());
        assert!(queue.push(&vec![0; 40000]).is_err());
        queue.preroll = 2;
        queue
            .push(&bytes(&[f32::NAN, f32::INFINITY, 2.0, -2.0]))
            .unwrap();
        let mut output = [1.0f32; 4];
        queue.render(&mut output, 2);
        assert_eq!(output, [0.0, 0.0, 1.0, -1.0]);
    }
    #[test]
    fn mono_downmix_and_extra_channels_are_defined() {
        let mut queue = PcmBuffer::new(8000);
        queue.preroll = 2;
        queue.push(&bytes(&[0.5, -0.25])).unwrap();
        let mut mono = [0.0f32; 1];
        queue.render(&mut mono, 1);
        assert_eq!(mono, [0.125]);
        queue.push(&bytes(&[0.5, -0.25])).unwrap();
        let mut surround = [1.0f32; 6];
        queue.render(&mut surround, 6);
        assert_eq!(surround, [0.5, -0.25, 0.0, 0.0, 0.0, 0.0]);
    }
    #[test]
    fn old_session_packets_are_ignored() {
        let output = AudioOutput::default();
        let mut packet = 999u32.to_le_bytes().to_vec();
        packet.extend(bytes(&[0.25, -0.25]));
        assert!(output.write(&packet).is_ok());
        assert!(output.stop().is_ok());
    }
}
