import { desktop, mediaUrl, nativeRequest } from './api';
import { encodeGifWithinBudget, type GifFrame } from './gifEncoder';
import type { GifEncodeRequest, GifEncodeResponse } from './gifEncoder.worker';

const GIF_SIZE = 144;
/**
 * In GIF89a, frame delays are integer centiseconds (1 cs = 10ms).
 * Chromium/Discord's Blink GIF decoder clamps delays <= 1cs (10ms) down to 100ms (10 fps),
 * making 2cs (20ms = 50 fps) the fastest possible un-throttled framerate for GIFs in Discord.
 */
const DEFAULT_FPS = 50;
const MIN_FPS = 12;
const MAX_FPS = 50;
const MIN_DELAY_CS = 2;
/** Seek-based fallback capture rate (used only when requestVideoFrameCallback is unavailable). */
const SEEK_CAPTURE_FPS = 30;
const MAX_SEEK_FRAMES = 300;
/** Hard cap for real-time capture (20 s at 50 fps). */
const MAX_CAPTURE_FRAMES = 1000;
/** Frames closer than this are never both visible in a 50 fps GIF, so skip them at capture time. */
const MIN_CAPTURE_SPACING_SEC = 0.019;
const PLAYBACK_STALL_MS = 2500;
/** Mean absolute per-channel difference below which two consecutive frames count as duplicates. */
const DUPLICATE_FRAME_THRESHOLD = 1.5;
/** Upper bound for the uploaded GIF; frames are thinned evenly until the file fits. */
const MAX_GIF_BYTES = 6 * 1024 * 1024;
const WORKER_TIMEOUT_MS = 60_000;
const MIN_FRAMES = 12;
const MAX_FRAMES = 450;
const DEFAULT_DURATION_SEC = 8.0;
const MAX_CLIP_DURATION_SEC = 20.0;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const MAX_CACHE_ENTRIES = 100;

interface CacheEntry {
  gifUrl: string;
  expiresAt: number;
}

const gifCache = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<string | null>>();

/**
 * Returns a previously converted public GIF URL for the given video URL if still valid.
 */
export function getCachedGifUrl(videoUrl: string | null | undefined): string | null {
  if (!videoUrl) return null;
  const entry = gifCache.get(videoUrl);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    gifCache.delete(videoUrl);
    return null;
  }
  return entry.gifUrl;
}

export function setCachedGifUrl(videoUrl: string, gifUrl: string, ttlMs = CACHE_TTL_MS): void {
  if (gifCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = gifCache.keys().next().value;
    if (oldest) gifCache.delete(oldest);
  }
  gifCache.set(videoUrl, { gifUrl, expiresAt: Date.now() + ttlMs });
}

export function clearGifCacheForTests(): void {
  gifCache.clear();
  inFlight.clear();
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function buildMultipartBody(
  fields: Record<string, string>,
  fileField: string,
  fileName: string,
  mimeType: string,
  fileBytes: Uint8Array,
  boundary = '----BitChordGifBoundary9f8e7d6c5b4a',
): { body: Uint8Array; contentType: string } {
  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [];

  for (const [name, value] of Object.entries(fields)) {
    parts.push(
      encoder.encode(
        `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
      ),
    );
  }

  parts.push(
    encoder.encode(
      `--${boundary}\r\nContent-Disposition: form-data; name="${fileField}"; filename="${fileName}"\r\nContent-Type: ${mimeType}\r\n\r\n`,
    ),
  );
  parts.push(fileBytes);
  parts.push(encoder.encode(`\r\n--${boundary}--\r\n`));

  let totalLength = 0;
  for (const part of parts) totalLength += part.length;

  const combined = new Uint8Array(totalLength);
  let offset = 0;
  for (const part of parts) {
    combined.set(part, offset);
    offset += part.length;
  }

  return {
    body: combined,
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

interface UploadTarget {
  url: string;
  fields: Record<string, string>;
  fileField: string;
}

const UPLOAD_TARGETS: UploadTarget[] = [
  {
    url: 'https://litterbox.catbox.moe/resources/internals/api.php',
    fields: { reqtype: 'fileupload', time: '12h' },
    fileField: 'fileToUpload',
  },
  {
    url: 'https://uguu.se/upload?output=text',
    fields: {},
    fileField: 'files[]',
  },
  {
    url: 'https://catbox.moe/user/api.php',
    fields: { reqtype: 'fileupload' },
    fileField: 'fileToUpload',
  },
];

function parseUploadedGifUrl(raw: string): string | null {
  const text = raw.trim().split(/\r?\n/)[0]?.trim() ?? '';
  if (/^https?:\/\/\S+\.gif(?:\?\S*)?$/i.test(text)) {
    return text;
  }
  return null;
}

/**
 * Uploads encoded GIF bytes to a temporary public image host so Discord's media proxy can reach it.
 */
export async function uploadGifBytes(gifBytes: Uint8Array): Promise<string | null> {
  for (const target of UPLOAD_TARGETS) {
    try {
      const { body, contentType } = buildMultipartBody(
        target.fields,
        target.fileField,
        'artwork.gif',
        'image/gif',
        gifBytes,
      );

      if (desktop) {
        const res = await nativeRequest(target.url, {
          method: 'POST',
          headers: { 'Content-Type': contentType },
          body: bytesToBase64(body),
          bodyEncoding: 'base64',
        });
        if (res.status >= 200 && res.status < 300) {
          const uploaded = parseUploadedGifUrl(res.body);
          if (uploaded) return uploaded;
        }
      } else if (typeof fetch !== 'undefined') {
        const res = await fetch(target.url, {
          method: 'POST',
          headers: { 'Content-Type': contentType },
          body: body as unknown as BodyInit,
        });
        if (res.ok) {
          const uploaded = parseUploadedGifUrl(await res.text());
          if (uploaded) return uploaded;
        }
      }
    } catch {
      // Try next host in fallback chain
    }
  }
  return null;
}

function isHlsUrl(url: string): boolean {
  return (
    url.includes('.m3u8') ||
    url.includes('/m3u8') ||
    url.includes('application/vnd.apple.mpegurl')
  );
}

/**
 * Computes frame sample timestamps and centisecond-aligned delays matching the target framerate.
 * Requests >= 50 fps (e.g. 50 or 60 fps) use a uniform 20ms (2 cs = 50 fps) delay per frame
 * to eliminate centisecond rounding judder and avoid Chromium's <=10ms GIF throttle.
 */
export function computeFrameSchedule(
  durationSec: number,
  targetFps = DEFAULT_FPS,
  maxFrames = MAX_FRAMES,
): {
  frameCount: number;
  timestampsSec: number[];
  delaysMs: number[];
  effectiveFps: number;
  delayMs: number;
} {
  const safeDuration =
    Number.isFinite(durationSec) && durationSec > 0 ? durationSec : DEFAULT_DURATION_SEC;
  const clipDuration = Math.max(0.5, Math.min(safeDuration, MAX_CLIP_DURATION_SEC));
  const clampedFps = Math.max(MIN_FPS, Math.min(MAX_FPS, targetFps >= 50 ? 50 : targetFps));
  const frameCount = Math.max(
    MIN_FRAMES,
    Math.min(maxFrames, Math.round(clipDuration * clampedFps)),
  );
  const effectiveFps = frameCount / clipDuration;

  const timestampsSec: number[] = [];
  const delaysMs: number[] = [];
  const maxSafeTime = Math.max(0, safeDuration - 0.03);

  for (let i = 0; i < frameCount; i++) {
    const t =
      frameCount > 1
        ? Math.min((i / (frameCount - 1)) * clipDuration, maxSafeTime)
        : 0;
    timestampsSec.push(t);

    const startCs = Math.round((i / frameCount) * clipDuration * 100);
    const endCs = Math.round(((i + 1) / frameCount) * clipDuration * 100);
    delaysMs.push(Math.max(20, (endCs - startCs) * 10));
  }

  const defaultDelayMs = delaysMs[0] ?? 20;
  return { frameCount, timestampsSec, delaysMs, effectiveFps, delayMs: defaultDelayMs };
}

/**
 * Upsamples decoded video frames to a smooth 50 fps (20ms uniform delay) stream
 * using adaptive sub-frame blending (blending smooth motion while snapping hard cuts).
 */
export function interpolateFrames(
  sourceFrames: Uint8Array[],
  targetCount: number,
  delays: number | number[] = 20,
  smoothLoopClosing = false,
): GifFrame[] {
  const delayAt = (i: number): number =>
    Array.isArray(delays) ? (delays[i] ?? delays[delays.length - 1] ?? 20) : delays;
  if (sourceFrames.length === 0) return [];
  if (sourceFrames.length === 1 || targetCount <= sourceFrames.length) {
    return sourceFrames.map((data, i) => ({ data, delayMs: delayAt(i) }));
  }

  const out: GifFrame[] = [];
  const byteLength = sourceFrames[0]!.length;
  const maxIdx = sourceFrames.length - 1;

  for (let i = 0; i < targetCount; i++) {
    const delayMs = delayAt(i);
    const pos = (i / (targetCount - 1)) * maxIdx;
    const idxA = Math.min(maxIdx, Math.floor(pos));
    const idxB = Math.min(maxIdx, idxA + 1);
    const alpha = pos - idxA;

    const frameA = sourceFrames[idxA]!;
    const frameB = sourceFrames[idxB]!;

    if (idxA === idxB || alpha < 0.05) {
      out.push({ data: frameA, delayMs });
      continue;
    }
    if (alpha > 0.95) {
      out.push({ data: frameB, delayMs });
      continue;
    }

    const blended = new Uint8Array(byteLength);
    const wB = Math.round(alpha * 256);
    const wA = 256 - wB;

    for (let p = 0; p < byteLength; p += 4) {
      const rA = frameA[p]!;
      const gA = frameA[p + 1]!;
      const bA = frameA[p + 2]!;
      const rB = frameB[p]!;
      const gB = frameB[p + 1]!;
      const bB = frameB[p + 2]!;

      const diff = Math.abs(rA - rB) + Math.abs(gA - gB) + Math.abs(bA - bB);
      if (diff < 240) {
        blended[p] = (rA * wA + rB * wB) >> 8;
        blended[p + 1] = (gA * wA + gB * wB) >> 8;
        blended[p + 2] = (bA * wA + bB * wB) >> 8;
      } else {
        const pickB = alpha >= 0.5;
        blended[p] = pickB ? rB : rA;
        blended[p + 1] = pickB ? gB : gA;
        blended[p + 2] = pickB ? bB : bA;
      }
      blended[p + 3] = 255;
    }
    out.push({ data: blended, delayMs });
  }

  // Softly crossfade the final 4 frames into frame 0 when trimmed from a longer clip so the loop is seamless
  if (smoothLoopClosing && out.length >= 12) {
    const first = out[0]!.data;
    const tail = 4;
    for (let k = 0; k < tail; k++) {
      const idx = out.length - tail + k;
      const cur = out[idx]!.data;
      const blended = new Uint8Array(byteLength);
      const wFirst = Math.round(((k + 1) / (tail + 1)) * 192);
      const wCur = 256 - wFirst;
      for (let p = 0; p < byteLength; p += 4) {
        blended[p] = (cur[p]! * wCur + first[p]! * wFirst) >> 8;
        blended[p + 1] = (cur[p + 1]! * wCur + first[p + 1]! * wFirst) >> 8;
        blended[p + 2] = (cur[p + 2]! * wCur + first[p + 2]! * wFirst) >> 8;
        blended[p + 3] = 255;
      }
      out[idx] = { data: blended, delayMs: out[idx]!.delayMs };
    }
  }

  return out;
}

export interface CapturedFrame {
  data: Uint8Array;
  /** Presentation time of the frame within the source video, in seconds. */
  timeSec: number;
}

/**
 * Converts real frame timestamps into GIF centisecond delays without blending.
 * Each frame starts at its natural (rounded) time, so rounding error never accumulates
 * (30 fps -> 3,3,4 cs; 24 fps -> 4,4,4,5 cs). Frames that would be shown for < 2 cs are pushed
 * forward or dropped, which turns 60 fps sources into a uniform 50 fps stream.
 */
export function scheduleFromTimestamps(
  timesSec: number[],
  clipDurationSec: number,
): { keep: number[]; delaysCs: number[] } {
  const n = timesSec.length;
  if (n === 0) return { keep: [], delaysCs: [] };

  const origin = timesSec[0]!;
  const endCs = Math.max(MIN_DELAY_CS, Math.round((clipDurationSec - origin) * 100));
  const natural = timesSec.map((t) => Math.round((t - origin) * 100));
  const keep: number[] = [0];
  const starts: number[] = [0];

  for (let i = 1; i < n; i++) {
    const snapped = Math.max(natural[i]!, starts[starts.length - 1]! + MIN_DELAY_CS);
    // The next frame must still start after this one; the final frame must leave >= 2 cs.
    const limit = i + 1 < n ? natural[i + 1]! : endCs - MIN_DELAY_CS + 1;
    if (snapped < limit) {
      keep.push(i);
      starts.push(snapped);
    }
  }

  while (keep.length > 1 && endCs - starts[starts.length - 1]! < MIN_DELAY_CS) {
    keep.pop();
    starts.pop();
  }

  const delaysCs = starts.map((start, k) => (k + 1 < starts.length ? starts[k + 1]! : endCs) - start);
  return { keep, delaysCs };
}

function framesNearlyEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  let samples = 0;
  // Sample every 7th pixel; enough to tell codec noise from real motion at 144x144
  for (let p = 0; p < a.length; p += 28) {
    diff += Math.abs(a[p]! - b[p]!) + Math.abs(a[p + 1]! - b[p + 1]!) + Math.abs(a[p + 2]! - b[p + 2]!);
    samples += 3;
  }
  return samples > 0 && diff / samples < DUPLICATE_FRAME_THRESHOLD;
}

/**
 * Turns captured frames into timed GIF frames: sorts by time, drops near-duplicates
 * (their time folds into the previous frame) and assigns centisecond-accurate delays.
 */
export function buildTimedFrames(captured: CapturedFrame[], clipDurationSec: number): GifFrame[] {
  const ordered = captured
    .filter((f) => Number.isFinite(f.timeSec) && f.timeSec < clipDurationSec)
    .sort((a, b) => a.timeSec - b.timeSec);

  const distinct: CapturedFrame[] = [];
  for (const frame of ordered) {
    const prev = distinct[distinct.length - 1];
    if (prev && (frame.timeSec <= prev.timeSec || framesNearlyEqual(prev.data, frame.data))) continue;
    distinct.push(frame);
  }
  if (distinct.length === 0) return [];

  const { keep, delaysCs } = scheduleFromTimestamps(
    distinct.map((f) => f.timeSec),
    clipDurationSec,
  );
  return keep.map((idx, k) => ({ data: distinct[idx]!.data, delayMs: delaysCs[k]! * 10 }));
}

/**
 * Softly crossfades the final 4 frames into frame 0 so a clip trimmed from a longer video loops seamlessly.
 */
export function applyLoopCrossfade(frames: GifFrame[]): GifFrame[] {
  if (frames.length < 12) return frames;
  const first = frames[0]!.data;
  const byteLength = first.length;
  const tail = 4;
  const out = frames.slice();
  for (let k = 0; k < tail; k++) {
    const idx = out.length - tail + k;
    const cur = out[idx]!.data;
    const blended = new Uint8Array(byteLength);
    const wFirst = Math.round(((k + 1) / (tail + 1)) * 192);
    const wCur = 256 - wFirst;
    for (let p = 0; p < byteLength; p += 4) {
      blended[p] = (cur[p]! * wCur + first[p]! * wFirst) >> 8;
      blended[p + 1] = (cur[p + 1]! * wCur + first[p + 1]! * wFirst) >> 8;
      blended[p + 2] = (cur[p + 2]! * wCur + first[p + 2]! * wFirst) >> 8;
      blended[p + 3] = 255;
    }
    out[idx] = { data: blended, delayMs: out[idx]!.delayMs };
  }
  return out;
}

function drawCenterCropped(
  ctx: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  size: number,
): Uint8Array {
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  const vw = video.videoWidth || size;
  const vh = video.videoHeight || size;
  const scale = Math.max(size / vw, size / vh);
  const sw = size / scale;
  const sh = size / scale;
  const sx = (vw - sw) / 2;
  const sy = (vh - sh) / 2;
  ctx.drawImage(video, sx, sy, sw, sh, 0, 0, size, size);
  const imageData = ctx.getImageData(0, 0, size, size);
  return new Uint8Array(imageData.data.buffer.slice(0));
}

function seekTo(video: HTMLVideoElement, timeSec: number, timeoutMs = 2000): Promise<boolean> {
  return new Promise((resolve) => {
    if (Math.abs(video.currentTime - timeSec) < 0.04 && video.readyState >= 2) {
      resolve(true);
      return;
    }
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onError);
      resolve(ok);
    };
    const onSeeked = () => finish(true);
    const onError = () => finish(false);
    const timer = setTimeout(() => finish(false), timeoutMs);
    video.addEventListener('seeked', onSeeked, { once: true });
    video.addEventListener('error', onError, { once: true });
    try {
      // Always use precise seeking: fastSeek snaps to keyframes and yields duplicate frames.
      video.currentTime = timeSec;
    } catch {
      finish(false);
    }
  });
}

type FrameCallbackVideo = HTMLVideoElement & {
  requestVideoFrameCallback?: (cb: (now: number, meta: { mediaTime: number }) => void) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
};

/**
 * Captures every decoded frame (with its real presentation time) by playing the clip in real time
 * and hooking requestVideoFrameCallback. Returns null when unsupported or when playback stalls
 * (e.g. the window is hidden), so the caller can fall back to seek-based capture.
 */
async function captureByPlayback(
  video: HTMLVideoElement,
  ctx: CanvasRenderingContext2D,
  clipDuration: number,
): Promise<CapturedFrame[] | null> {
  const v = video as FrameCallbackVideo;
  if (typeof v.requestVideoFrameCallback !== 'function') return null;
  await seekTo(video, 0, 2000);

  const frames: CapturedFrame[] = [];
  return new Promise((resolve) => {
    let settled = false;
    let handle = 0;
    let lastTime = -1;
    let lastProgress = Date.now();

    const coversClip = () => frames.length >= 4 && lastTime >= clipDuration * 0.9;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearInterval(watchdog);
      clearTimeout(deadline);
      video.removeEventListener('ended', onEnded);
      try {
        v.cancelVideoFrameCallback?.(handle);
        video.pause();
      } catch {
        // Ignore teardown errors
      }
      resolve(ok && frames.length >= 4 ? frames : null);
    };
    const onEnded = () => finish(true);
    const onFrame = (_now: number, meta: { mediaTime: number }) => {
      if (settled) return;
      lastProgress = Date.now();
      const t = meta.mediaTime;
      if (t >= clipDuration || (lastTime >= 0 && t < lastTime)) {
        finish(true);
        return;
      }
      if (lastTime < 0 || t - lastTime >= MIN_CAPTURE_SPACING_SEC) {
        try {
          frames.push({ data: drawCenterCropped(ctx, video, GIF_SIZE), timeSec: t });
        } catch {
          finish(false);
          return;
        }
        lastTime = t;
        if (frames.length >= MAX_CAPTURE_FRAMES) {
          finish(true);
          return;
        }
      }
      handle = v.requestVideoFrameCallback!(onFrame);
    };

    const watchdog = setInterval(() => {
      if (Date.now() - lastProgress > PLAYBACK_STALL_MS) finish(coversClip());
    }, 500);
    const deadline = setTimeout(() => finish(coversClip()), (clipDuration * 1.5 + 5) * 1000);

    video.addEventListener('ended', onEnded);
    video.loop = false;
    video.playbackRate = 1;
    handle = v.requestVideoFrameCallback!(onFrame);
    void video.play().catch(() => finish(false));
  });
}

/**
 * Frame-accurate seek-based capture, used when real-time playback capture is unavailable.
 */
async function captureBySeeking(
  video: HTMLVideoElement,
  ctx: CanvasRenderingContext2D,
  clipDuration: number,
  rawDuration: number,
): Promise<CapturedFrame[] | null> {
  const count = Math.max(
    MIN_FRAMES,
    Math.min(MAX_SEEK_FRAMES, Math.round(clipDuration * SEEK_CAPTURE_FPS)),
  );
  const maxSafeTime = Math.max(0, rawDuration - 0.03);
  const frames: CapturedFrame[] = [];
  for (let i = 0; i < count; i++) {
    const t = Math.min((i / count) * clipDuration, maxSafeTime);
    await seekTo(video, t, 2000);
    try {
      frames.push({ data: drawCenterCropped(ctx, video, GIF_SIZE), timeSec: t });
    } catch {
      return null;
    }
  }
  return frames;
}

async function extractFramesFromSource(sourceUrl: string): Promise<GifFrame[] | null> {
  if (typeof document === 'undefined') return null;

  const canvas = document.createElement('canvas');
  canvas.width = GIF_SIZE;
  canvas.height = GIF_SIZE;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.crossOrigin = 'anonymous';
  video.preload = 'auto';
  // Keep the element in the document (invisible) so the compositor presents frames and
  // requestVideoFrameCallback fires reliably during real-time capture.
  video.style.cssText =
    'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0;pointer-events:none;z-index:-1';
  document.body?.appendChild(video);

  let detectedDuration: number | null = null;
  let hlsInstance: import('hls.js').default | null = null;

  const cleanup = () => {
    try {
      video.pause();
      hlsInstance?.destroy();
      video.removeAttribute('src');
      video.load();
      video.remove();
      canvas.width = 0;
      canvas.height = 0;
    } catch {
      // Ignore cleanup errors
    }
  };

  try {
    const ready = await new Promise<boolean>((resolve) => {
      let settled = false;
      const done = (ok: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        video.removeEventListener('loadeddata', onReady);
        video.removeEventListener('canplay', onReady);
        video.removeEventListener('error', onError);
        resolve(ok);
      };
      const onReady = () => done(true);
      const onError = () => done(false);
      const timer = setTimeout(() => done(false), 12_000);

      const onMetadata = () => {
        if (Number.isFinite(video.duration) && video.duration > 0) {
          detectedDuration = video.duration;
        }
      };
      video.addEventListener('loadedmetadata', onMetadata);
      video.addEventListener('durationchange', onMetadata);
      video.addEventListener('loadeddata', onReady, { once: true });
      video.addEventListener('canplay', onReady, { once: true });
      video.addEventListener('error', onError, { once: true });

      if (isHlsUrl(sourceUrl)) {
        void import('hls.js')
          .then(({ default: Hls }) => {
            if (settled) return;
            if (Hls.isSupported()) {
              hlsInstance = new Hls({
                capLevelToPlayerSize: true,
                startLevel: 0,
                maxBufferLength: 22,
                maxMaxBufferLength: 25,
                backBufferLength: 0,
                enableWorker: true,
              });
              hlsInstance.on(Hls.Events.LEVEL_LOADED, (_, data) => {
                const total = data.details?.totalduration;
                if (typeof total === 'number' && Number.isFinite(total) && total > 0) {
                  detectedDuration = total;
                }
              });
              hlsInstance.on(Hls.Events.MANIFEST_PARSED, () => {
                if (!detectedDuration && Number.isFinite(video.duration) && video.duration > 0) {
                  detectedDuration = video.duration;
                }
              });
              hlsInstance.on(Hls.Events.ERROR, (_, data) => {
                if (data.fatal) done(false);
              });
              hlsInstance.loadSource(sourceUrl);
              hlsInstance.attachMedia(video);
            } else if (video.canPlayType('application/vnd.apple.mpegurl') !== '') {
              video.src = sourceUrl;
            } else {
              done(false);
            }
          })
          .catch(() => done(false));
      } else {
        void (desktop ? mediaUrl(sourceUrl).catch(() => sourceUrl) : Promise.resolve(sourceUrl))
          .then((resolvedUrl) => {
            if (settled) return;
            video.src = resolvedUrl;
          })
          .catch(() => done(false));
      }
    });

    if (!ready) return null;

    const rawDuration =
      (detectedDuration && Number.isFinite(detectedDuration) && detectedDuration > 0)
        ? detectedDuration
        : (Number.isFinite(video.duration) && video.duration > 0)
        ? video.duration
        : DEFAULT_DURATION_SEC;
    const clipDuration = Math.min(rawDuration, MAX_CLIP_DURATION_SEC);

    // Prefer real-time capture of every decoded frame; fall back to frame-accurate seeking.
    let captured = await captureByPlayback(video, ctx, clipDuration);
    if (!captured) captured = await captureBySeeking(video, ctx, clipDuration, rawDuration);
    if (!captured || captured.length < 4) return null;

    const frames = buildTimedFrames(captured, clipDuration);
    captured.length = 0;
    if (frames.length < 4) return null;
    return rawDuration > clipDuration + 0.05 ? applyLoopCrossfade(frames) : frames;
  } finally {
    cleanup();
  }
}

let nextEncodeId = 0;

function encodeInWorker(frames: GifFrame[]): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./gifEncoder.worker.ts', import.meta.url), {
      type: 'module',
    });
    const id = ++nextEncodeId;
    const finish = (result: Uint8Array | Error) => {
      clearTimeout(timer);
      worker.terminate();
      if (result instanceof Error) reject(result);
      else resolve(result);
    };
    const timer = setTimeout(() => finish(new Error('GIF encoder worker timed out')), WORKER_TIMEOUT_MS);
    worker.onmessage = ({ data }: MessageEvent<GifEncodeResponse>) => {
      if (data.id !== id) return;
      finish('error' in data ? new Error(data.error) : data.bytes);
    };
    worker.onerror = (event) => finish(new Error(event.message || 'GIF encoder worker failed'));
    const request: GifEncodeRequest = {
      id,
      width: GIF_SIZE,
      height: GIF_SIZE,
      frames,
      maxBytes: MAX_GIF_BYTES,
      minFrames: MIN_FRAMES,
    };
    // Frames are structured-cloned (not transferred) so the main-thread fallback still works.
    worker.postMessage(request);
  });
}

/**
 * Encodes frames off the main thread when possible, thinning them to fit the upload byte budget.
 */
async function encodeFrames(frames: GifFrame[]): Promise<Uint8Array> {
  if (typeof Worker !== 'undefined') {
    try {
      return await encodeInWorker(frames);
    } catch {
      // Fall back to encoding on the main thread
    }
  }
  return encodeGifWithinBudget(GIF_SIZE, GIF_SIZE, frames, {
    maxBytes: MAX_GIF_BYTES,
    minFrames: MIN_FRAMES,
  }).bytes;
}

/**
 * Automatically converts a video artwork URL (.mp4, .m3u8, .webm) into an animated GIF that keeps the
 * source's real frame rate (up to 50 fps, the Discord GIF ceiling) and uploads it to obtain a public
 * .gif URL compatible with Discord Rich Presence.
 */
export async function convertVideoToGifUrl(
  videoUrl: string,
  fallbackUrl?: string | null,
): Promise<string | null> {
  const cached = getCachedGifUrl(videoUrl);
  if (cached) return cached;

  const existing = inFlight.get(videoUrl);
  if (existing) return existing;

  const task = (async (): Promise<string | null> => {
    try {
      let frames = await extractFramesFromSource(videoUrl);
      if (!frames && fallbackUrl && fallbackUrl !== videoUrl) {
        frames = await extractFramesFromSource(fallbackUrl);
      }
      if (!frames || frames.length === 0) return null;

      const gifBytes = await encodeFrames(frames);
      const uploadedUrl = await uploadGifBytes(gifBytes);
      if (uploadedUrl) {
        setCachedGifUrl(videoUrl, uploadedUrl);
        return uploadedUrl;
      }
      return null;
    } catch {
      return null;
    } finally {
      inFlight.delete(videoUrl);
    }
  })();

  inFlight.set(videoUrl, task);
  return task;
}
