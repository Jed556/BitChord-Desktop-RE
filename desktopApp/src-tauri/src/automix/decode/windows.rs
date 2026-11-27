use super::*;
use ::windows::{
    core::{s, w, Interface, HRESULT, PCSTR, PCWSTR},
    Win32::{
        Foundation::{FreeLibrary, HMODULE},
        Media::MediaFoundation::*,
        System::{Com::*, LibraryLoader::*},
        UI::Shell::SHCreateMemStream,
    },
};

// Media Foundation is optional on Windows N. Resolve its entry points lazily
// so a missing Media Feature Pack falls back instead of preventing app startup.
struct Module(HMODULE);
impl Module {
    unsafe fn load(name: PCWSTR) -> Result<Self, DecodeError> {
        LoadLibraryExW(name, None, LOAD_LIBRARY_SEARCH_SYSTEM32)
            .map(Self)
            .map_err(unsupported)
    }
    unsafe fn symbol(
        &self,
        name: PCSTR,
    ) -> Result<unsafe extern "system" fn() -> isize, DecodeError> {
        GetProcAddress(self.0, name).ok_or_else(|| {
            DecodeError::new("unsupported", "Windows media decoder API is unavailable")
        })
    }
}
impl Drop for Module {
    fn drop(&mut self) {
        unsafe {
            let _ = FreeLibrary(self.0);
        }
    }
}

struct Platform {
    plat: Module,
    reader: Module,
    shutdown: unsafe extern "system" fn() -> HRESULT,
}
impl Platform {
    unsafe fn new() -> Result<Self, DecodeError> {
        let plat = Module::load(w!("mfplat.dll"))?;
        let reader = Module::load(w!("mfreadwrite.dll"))?;
        let startup: unsafe extern "system" fn(u32, u32) -> HRESULT =
            std::mem::transmute(plat.symbol(s!("MFStartup"))?);
        let shutdown = std::mem::transmute(plat.symbol(s!("MFShutdown"))?);
        CoInitializeEx(None, COINIT_MULTITHREADED)
            .ok()
            .map_err(unsupported)?;
        if let Err(error) = startup(MF_VERSION, MFSTARTUP_FULL).ok() {
            CoUninitialize();
            return Err(unsupported(error));
        }
        Ok(Self {
            plat,
            reader,
            shutdown,
        })
    }
    unsafe fn media_type(&self) -> Result<IMFMediaType, DecodeError> {
        let create: unsafe extern "system" fn(*mut *mut std::ffi::c_void) -> HRESULT =
            std::mem::transmute(self.plat.symbol(s!("MFCreateMediaType"))?);
        let mut raw = std::ptr::null_mut();
        create(&mut raw).ok().map_err(unsupported)?;
        if raw.is_null() {
            return Err(DecodeError::new(
                "unsupported",
                "Windows returned no audio media type",
            ));
        }
        Ok(IMFMediaType::from_raw(raw))
    }
    unsafe fn byte_stream(&self, stream: &IStream) -> Result<IMFByteStream, DecodeError> {
        let create: unsafe extern "system" fn(
            *mut std::ffi::c_void,
            *mut *mut std::ffi::c_void,
        ) -> HRESULT = std::mem::transmute(self.plat.symbol(s!("MFCreateMFByteStreamOnStream"))?);
        let mut raw = std::ptr::null_mut();
        create(stream.as_raw(), &mut raw)
            .ok()
            .map_err(unsupported)?;
        if raw.is_null() {
            return Err(DecodeError::new(
                "unsupported",
                "Windows returned no audio stream",
            ));
        }
        Ok(IMFByteStream::from_raw(raw))
    }
    unsafe fn source_reader(&self, stream: &IMFByteStream) -> Result<IMFSourceReader, DecodeError> {
        let create: unsafe extern "system" fn(
            *mut std::ffi::c_void,
            *mut std::ffi::c_void,
            *mut *mut std::ffi::c_void,
        ) -> HRESULT = std::mem::transmute(
            self.reader
                .symbol(s!("MFCreateSourceReaderFromByteStream"))?,
        );
        let mut raw = std::ptr::null_mut();
        create(stream.as_raw(), std::ptr::null_mut(), &mut raw)
            .ok()
            .map_err(unsupported)?;
        if raw.is_null() {
            return Err(DecodeError::new(
                "unsupported",
                "Windows returned no audio reader",
            ));
        }
        Ok(IMFSourceReader::from_raw(raw))
    }
}
impl Drop for Platform {
    fn drop(&mut self) {
        unsafe {
            let _ = (self.shutdown)();
            CoUninitialize();
        }
    }
}
fn unsupported(error: ::windows::core::Error) -> DecodeError {
    DecodeError::new(
        "unsupported",
        format!("Native decoder unavailable: {}", error.code()),
    )
}
fn failed(error: ::windows::core::Error) -> DecodeError {
    DecodeError::new(
        "unsupported",
        format!("Native audio decode failed: {}", error.code()),
    )
}

pub(super) fn decode(
    bytes: Vec<u8>,
    cancelled: &AtomicBool,
    mut ready: impl FnMut(),
    sink: &impl Fn(Part) -> Result<(), DecodeError>,
) -> Result<(), DecodeError> {
    unsafe {
        if cancelled.load(Ordering::Relaxed) {
            return Err(DecodeError::cancelled());
        }
        let timing = timing::Timing::read(&bytes)?;
        let platform = Platform::new()?;
        let stream = SHCreateMemStream(Some(&bytes))
            .ok_or_else(|| DecodeError::new("unsupported", "Cannot open native audio stream"))?;
        drop(bytes);
        let byte_stream = platform.byte_stream(&stream)?;
        let reader = platform.source_reader(&byte_stream)?;
        let audio = MF_SOURCE_READER_FIRST_AUDIO_STREAM.0 as u32;
        reader
            .SetStreamSelection(MF_SOURCE_READER_ALL_STREAMS.0 as u32, false)
            .map_err(unsupported)?;
        reader
            .SetStreamSelection(audio, true)
            .map_err(unsupported)?;
        let native = reader.GetNativeMediaType(audio, 0).map_err(unsupported)?;
        let channels = native
            .GetUINT32(&MF_MT_AUDIO_NUM_CHANNELS)
            .map_err(unsupported)? as usize;
        if !(1..=2).contains(&channels) {
            return Err(DecodeError::new(
                "unsupported",
                "Use Web Audio for multichannel analysis",
            ));
        }
        let output = platform.media_type()?;
        output
            .SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Audio)
            .map_err(unsupported)?;
        output
            .SetGUID(&MF_MT_SUBTYPE, &MFAudioFormat_Float)
            .map_err(unsupported)?;
        output
            .SetUINT32(&MF_MT_AUDIO_NUM_CHANNELS, channels as u32)
            .map_err(unsupported)?;
        output
            .SetUINT32(&MF_MT_AUDIO_SAMPLES_PER_SECOND, RATE as u32)
            .map_err(unsupported)?;
        output
            .SetUINT32(&MF_MT_AUDIO_BITS_PER_SAMPLE, 32)
            .map_err(unsupported)?;
        output
            .SetUINT32(&MF_MT_AUDIO_BLOCK_ALIGNMENT, channels as u32 * 4)
            .map_err(unsupported)?;
        output
            .SetUINT32(
                &MF_MT_AUDIO_AVG_BYTES_PER_SECOND,
                RATE as u32 * channels as u32 * 4,
            )
            .map_err(unsupported)?;
        reader
            .SetCurrentMediaType(audio, None, &output)
            .map_err(unsupported)?;
        let actual = reader.GetCurrentMediaType(audio).map_err(unsupported)?;
        if actual
            .GetUINT32(&MF_MT_AUDIO_SAMPLES_PER_SECOND)
            .map_err(unsupported)?
            != RATE as u32
            || actual
                .GetUINT32(&MF_MT_AUDIO_NUM_CHANNELS)
                .map_err(unsupported)?
                != channels as u32
            || actual.GetGUID(&MF_MT_SUBTYPE).map_err(unsupported)? != MFAudioFormat_Float
        {
            return Err(DecodeError::new(
                "unsupported",
                "Native decoder did not supply the analysis format",
            ));
        }
        ready();
        let mut collector = Collector::new();
        let mut native_frames = 0usize;
        let deadline = Instant::now() + Duration::from_secs(90);
        loop {
            if cancelled.load(Ordering::Relaxed) {
                return Err(DecodeError::cancelled());
            }
            if Instant::now() >= deadline {
                return Err(DecodeError::new(
                    "decode",
                    "Native analysis decode timed out",
                ));
            }
            let mut flags = 0;
            let mut sample = None;
            reader
                .ReadSample(audio, 0, None, Some(&mut flags), None, Some(&mut sample))
                .map_err(failed)?;
            if flags
                & (MF_SOURCE_READERF_ERROR.0 | MF_SOURCE_READERF_CURRENTMEDIATYPECHANGED.0) as u32
                != 0
            {
                return Err(DecodeError::new(
                    "unsupported",
                    "Native audio format changed during decoding",
                ));
            }
            if let Some(sample) = sample {
                let buffer = sample.ConvertToContiguousBuffer().map_err(failed)?;
                let mut data = std::ptr::null_mut();
                let mut length = 0;
                buffer
                    .Lock(&mut data, None, Some(&mut length))
                    .map_err(failed)?;
                // Always unlock before propagating a collector error/cancellation.
                let result = if length as usize % (channels * 4) != 0
                    || (length != 0
                        && (data.is_null() || (data as usize) % std::mem::align_of::<f32>() != 0))
                {
                    Err(DecodeError::new("decode", "Invalid native PCM block"))
                } else if length == 0 {
                    Ok(())
                } else {
                    let pcm = std::slice::from_raw_parts(data as *const f32, length as usize / 4);
                    let count = pcm.len() / channels;
                    let from = timing.skip.saturating_sub(native_frames).min(count);
                    let to = (timing.skip + timing.frames)
                        .saturating_sub(native_frames)
                        .min(count);
                    native_frames += count;
                    collector.push(
                        &pcm[from * channels..to.max(from) * channels],
                        channels,
                        sink,
                    )
                };
                buffer.Unlock().map_err(failed)?;
                result?;
            }
            if flags & MF_SOURCE_READERF_ENDOFSTREAM.0 as u32 != 0 {
                break;
            }
        }
        // A different system decoder must not silently change trimming behavior.
        if native_frames.abs_diff(timing.native_frames) > 1
            || collector.frames.abs_diff(timing.frames) > 1
        {
            return Err(DecodeError::new(
                "unsupported",
                "Windows decoder timing differs from this container",
            ));
        }
        // A resampler may round its final partial frame down rather than up.
        if collector.frames < timing.frames {
            collector.push(&vec![0.0; channels], channels, sink)?;
        }
        collector.finish(sink)
    }
}
