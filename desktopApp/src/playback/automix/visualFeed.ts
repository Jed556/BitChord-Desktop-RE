import { createStore as create } from 'zustand/vanilla';
import { sizedArtwork } from '@/lib/artwork';

export const AUTO_MIX_ARTWORK_TUNING = {
  START_LAG_AFTER_SWAP: 0.6,
  WINDOW_SECONDS: 2.6,
  MIN_WINDOW_SECONDS: 0.8,
  MIN_PREPARE_LEAD_SECONDS: 1.5,
  LINEAR_REVEAL_WEIGHT: 0.25,
  OUTGOING_END_SCALE: 1,
  INCOMING_START_SCALE: 1,
  BLUR_START_PX: 20,
  BLUR_END_PROGRESS: 0.85,
  BLUR_RADIUS_STEPS: 64,
  NOISE_SCALE: 2.6,
  NOISE_SOFTNESS: 0.2,
  NOISE_LOW: 0.18,
  NOISE_HIGH: 0.82,
  NOISE_SEED_SPAN: 32,
  NOISE_OCTAVES: 3,
  MAX_PROGRESS_EXTRAPOLATION_SECONDS: 0.12,
} as const;

export interface AutoMixVisualTrack {
  entryId: string;
  videoId: string;
  artworkUrl: string | null;
}

export type AutoMixVisualPhase = 'armed' | 'mixing' | 'completed' | 'cancelled';

export interface AutoMixArtworkWindow {
  startSec: number;
  endSec: number;
}

export interface AutoMixVisualState {
  generation: number;
  outgoing: AutoMixVisualTrack;
  incoming: AutoMixVisualTrack;
  phase: AutoMixVisualPhase;
  overlapStartSec: number | null;
  overlapEndSec: number | null;
  audioSec: number;
  swapSec: number | null;
  artworkWindow: AutoMixArtworkWindow | null;
  artworkProgress: number;
  sampledAtMs: number;
}

interface AutoMixVisualStore {
  state: AutoMixVisualState | null;
  skipArtworkThrough: number;
  skipMiniThrough: number;
}

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

const posMod = (n: number, m: number): number => ((n % m) + m) % m;

const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

const smoothstep = (edge0: number, edge1: number, x: number): number => {
  const span = edge1 - edge0;
  if (span <= 0) return x >= edge1 ? 1 : 0;
  const t = clamp((x - edge0) / span, 0, 1);
  return t * t * (3 - 2 * t);
};

/** Computes the cover-dissolve window after the AutoMix midpoint swap on the audio clock. */
export function windowAfter(
  swap: number,
  end: number,
  preparedForSeconds: number,
): AutoMixArtworkWindow | null {
  const remaining = end - swap;
  if (!Number.isFinite(remaining) || remaining < AUTO_MIX_ARTWORK_TUNING.MIN_WINDOW_SECONDS) {
    return null;
  }
  const prepareLag = clamp(
    AUTO_MIX_ARTWORK_TUNING.MIN_PREPARE_LEAD_SECONDS - Math.max(0, preparedForSeconds),
    0,
    remaining - AUTO_MIX_ARTWORK_TUNING.MIN_WINDOW_SECONDS,
  );
  const duration = Math.min(AUTO_MIX_ARTWORK_TUNING.WINDOW_SECONDS, remaining - prepareLag);
  const lag = Math.max(
    prepareLag,
    Math.min(AUTO_MIX_ARTWORK_TUNING.START_LAG_AFTER_SWAP, remaining - duration),
  );
  const startSec = swap + lag;
  return {
    startSec,
    endSec: Math.min(end, startSec + duration),
  };
}

export function easeAutoMix(progress: number): number {
  const p = clamp(progress, 0, 1);
  return p * p * (3 - 2 * p);
}

/** Easing curve from AutoMixArtworkTuning.revealProgress(). */
export function revealProgress(progress: number): number {
  const p = clamp(progress, 0, 1);
  const smooth = easeAutoMix(p);
  return smooth + (p - smooth) * AUTO_MIX_ARTWORK_TUNING.LINEAR_REVEAL_WEIGHT;
}

/** Quadratic blur-to-sharp radius peaking at 20px and settling by 85% reveal progress. */
export function blurRadiusPx(eased: number): number {
  if (eased <= 0 || eased >= AUTO_MIX_ARTWORK_TUNING.BLUR_END_PROGRESS) return 0;
  const remaining = 1 - eased / AUTO_MIX_ARTWORK_TUNING.BLUR_END_PROGRESS;
  return AUTO_MIX_ARTWORK_TUNING.BLUR_START_PX * remaining * remaining;
}

function hashCell(cellX: number, cellY: number): number {
  let n = posMod(cellX * 127 + cellY * 197, 251);
  n = posMod(n * (n + 73) + cellX * 97 + cellY * 53, 251);
  n = posMod(n * (n + 37) + cellX * 31 + cellY * 109, 251);
  return n / 251;
}

function valueNoise(x: number, y: number): number {
  const cx = Math.floor(x);
  const cy = Math.floor(y);
  const fx0 = x - cx;
  const fy0 = y - cy;
  const fx = fx0 * fx0 * (3 - 2 * fx0);
  const fy = fy0 * fy0 * (3 - 2 * fy0);
  return mix(
    mix(hashCell(cx, cy), hashCell(cx + 1, cy), fx),
    mix(hashCell(cx, cy + 1), hashCell(cx + 1, cy + 1), fx),
    fy,
  );
}

function seededPair(generation: number): [number, number] {
  let state = (generation >>> 0) + 0x9e3779b9;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return [
    next() * AUTO_MIX_ARTWORK_TUNING.NOISE_SEED_SPAN,
    next() * AUTO_MIX_ARTWORK_TUNING.NOISE_SEED_SPAN,
  ];
}

/** Precomputes a normalized 3-octave organic reveal field matching AndroidAutoMixReveal. */
export function buildMottledNoiseField(size: number, generation: number): Float32Array {
  const field = new Float32Array(size * size);
  const [seedX, seedY] = seededPair(generation);
  const { NOISE_SCALE, NOISE_OCTAVES, NOISE_LOW, NOISE_HIGH } = AUTO_MIX_ARTWORK_TUNING;
  const span = NOISE_HIGH - NOISE_LOW;

  for (let y = 0; y < size; y++) {
    const ny = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const nx = (x + 0.5) / size;
      let px = nx * NOISE_SCALE + seedX;
      let py = ny * NOISE_SCALE + seedY;
      let noise = 0;
      let weight = 0.5;
      let total = 0;
      for (let octave = 0; octave < NOISE_OCTAVES; octave++) {
        noise += valueNoise(px, py) * weight;
        total += weight;
        px = px * 2 + 3.9;
        py = py * 2 + 5.1;
        weight *= 0.5;
      }
      field[y * size + x] = clamp((noise / total - NOISE_LOW) / span, 0, 1);
    }
  }
  return field;
}

/** Updates an RGBA buffer's alpha channel for the current eased AutoMix reveal progress. */
export function fillMottledAlphaBuffer(
  field: Float32Array,
  eased: number,
  rgba: Uint8ClampedArray,
): void {
  if (eased <= 0) {
    for (let i = 0; i < field.length; i++) rgba[i * 4 + 3] = 0;
    return;
  }
  if (eased >= 1) {
    for (let i = 0; i < field.length; i++) rgba[i * 4 + 3] = 255;
    return;
  }
  const softness = AUTO_MIX_ARTWORK_TUNING.NOISE_SOFTNESS;
  const threshold = 1 + softness + (-softness - (1 + softness)) * eased;
  const edge0 = threshold - softness;
  const edge1 = threshold + softness;
  for (let i = 0; i < field.length; i++) {
    const alpha = smoothstep(edge0, edge1, field[i]!);
    rgba[i * 4 + 3] = Math.round(alpha * 255);
  }
}

/** Computes monotonic artwork reveal progress (0..1) from an audio clock reading. */
export function computeArtworkProgress(state: AutoMixVisualState, nowAudioSec: number): number {
  const window = state.artworkWindow;
  if (!window || state.phase !== 'mixing') return state.artworkProgress;
  const span = window.endSec - window.startSec;
  if (span <= 0) return state.artworkProgress;
  const raw = clamp((nowAudioSec - window.startSec) / span, 0, 1);
  return Math.max(state.artworkProgress, raw);
}

export const useAutoMixVisual = create<AutoMixVisualStore>()(() => ({
  state: null,
  skipArtworkThrough: 0,
  skipMiniThrough: 0,
}));

let nextGeneration = 0;
let armedAtMs = 0;
let audioClockReader: (() => number) | null = null;
const retainedPreloads: HTMLImageElement[] = [];

function preloadUrl(url: string): void {
  if (typeof Image === 'undefined') return;
  const img = new Image();
  img.referrerPolicy = 'no-referrer';
  img.decoding = 'async';
  img.src = url;
  retainedPreloads.push(img);
  while (retainedPreloads.length > 2) {
    const dropped = retainedPreloads.shift();
    if (dropped) dropped.src = '';
  }
}

function clearRetainedPreloads(): void {
  while (retainedPreloads.length > 0) {
    const img = retainedPreloads.pop();
    if (img) img.src = '';
  }
}

function pending(generation: number | null | undefined): AutoMixVisualState | null {
  const current = useAutoMixVisual.getState().state;
  if (!current) return null;
  if (generation != null && current.generation !== generation) return null;
  return current.phase === 'armed' || current.phase === 'mixing' ? current : null;
}

export const autoMixVisualFeed = {
  setAudioClock(reader: (() => number) | null): void {
    audioClockReader = reader;
  },

  readAudioSeconds(state: AutoMixVisualState): number {
    if (audioClockReader) {
      const live = audioClockReader();
      if (Number.isFinite(live)) return Math.max(state.audioSec, live);
    }
    if (state.phase !== 'mixing' || state.sampledAtMs <= 0) return state.audioSec;
    const ahead = clamp(
      (performance.now() - state.sampledAtMs) / 1000,
      0,
      AUTO_MIX_ARTWORK_TUNING.MAX_PROGRESS_EXTRAPOLATION_SECONDS,
    );
    return state.audioSec + ahead;
  },

  arm(
    outgoing: AutoMixVisualTrack,
    incoming: AutoMixVisualTrack,
    overlapStartSec: number | null = null,
    overlapEndSec: number | null = null,
  ): number {
    const generation = ++nextGeneration;
    armedAtMs = performance.now();
    if (incoming.artworkUrl) {
      const large = sizedArtwork(incoming.artworkUrl, 540, 1);
      const mini = sizedArtwork(incoming.artworkUrl, 64, 1, 226);
      preloadUrl(large);
      if (mini !== large) preloadUrl(mini);
    }
    useAutoMixVisual.setState((store) => ({
      ...store,
      state: {
        generation,
        outgoing,
        incoming,
        phase: 'armed',
        overlapStartSec,
        overlapEndSec,
        audioSec: overlapStartSec ?? 0,
        swapSec: null,
        artworkWindow: null,
        artworkProgress: 0,
        sampledAtMs: armedAtMs,
      },
    }));
    return generation;
  },

  start(generation: number | null, audioSec: number, overlapEndSec?: number): void {
    const previous = pending(generation);
    if (!previous || previous.phase === 'mixing') return;
    useAutoMixVisual.setState((store) => ({
      ...store,
      state: {
        ...previous,
        phase: 'mixing',
        overlapStartSec: previous.overlapStartSec ?? audioSec,
        overlapEndSec: overlapEndSec ?? previous.overlapEndSec,
        audioSec,
        sampledAtMs: performance.now(),
      },
    }));
  },

  swap(generation: number | null, audioSec: number, endSec: number): void {
    const previous = pending(generation);
    if (!previous) return;
    const nowMs = performance.now();
    const at = Math.max(previous.audioSec, audioSec);
    const artworkWindow = windowAfter(at, endSec, (nowMs - armedAtMs) / 1000);
    useAutoMixVisual.setState((store) => ({
      ...store,
      state: {
        ...previous,
        phase: 'mixing',
        overlapStartSec: previous.overlapStartSec ?? at,
        overlapEndSec: endSec,
        audioSec: at,
        swapSec: at,
        artworkWindow,
        sampledAtMs: nowMs,
      },
    }));
  },

  advance(generation: number | null, audioSec: number, endSec: number): void {
    const previous = pending(generation);
    if (!previous || previous.phase !== 'mixing') return;
    const nowMs = performance.now();
    const at = Math.max(previous.audioSec, audioSec);
    let nextWindow = previous.artworkWindow;
    if (nextWindow && previous.artworkProgress < 1 && endSec < nextWindow.endSec) {
      if (previous.artworkProgress === 0 && at <= nextWindow.startSec) {
        nextWindow = windowAfter(at, endSec, (nowMs - armedAtMs) / 1000);
      } else if (endSec - nextWindow.startSec >= AUTO_MIX_ARTWORK_TUNING.MIN_WINDOW_SECONDS) {
        nextWindow = { ...nextWindow, endSec };
      } else {
        nextWindow = null;
      }
    }
    const progress =
      nextWindow === null
        ? 0
        : Math.max(
            previous.artworkProgress,
            clamp(
              (at - nextWindow.startSec) / Math.max(1e-6, nextWindow.endSec - nextWindow.startSec),
              0,
              1,
            ),
          );
    useAutoMixVisual.setState((store) => ({
      ...store,
      state: {
        ...previous,
        overlapEndSec: endSec,
        audioSec: at,
        artworkWindow: nextWindow,
        artworkProgress: progress,
        sampledAtMs: nowMs,
      },
    }));
  },

  complete(generation: number | null): void {
    const previous = pending(generation);
    if (!previous) return;
    if (previous.phase !== 'mixing' || previous.swapSec === null) {
      autoMixVisualFeed.cancel(previous.generation);
      return;
    }
    clearRetainedPreloads();
    useAutoMixVisual.setState((store) => ({
      ...store,
      state: {
        ...previous,
        phase: 'completed',
        artworkProgress: 1,
        sampledAtMs: performance.now(),
      },
    }));
  },

  cancel(generation: number | null = useAutoMixVisual.getState().state?.generation ?? null): void {
    const previous = pending(generation);
    if (!previous) return;
    clearRetainedPreloads();
    useAutoMixVisual.setState((store) => ({
      ...store,
      state: {
        ...previous,
        phase: 'cancelled',
        artworkWindow: null,
        artworkProgress: 0,
        sampledAtMs: performance.now(),
      },
    }));
  },

  releasePreloads(): void {
    clearRetainedPreloads();
  },

  notePreferenceToggle(kind: 'main' | 'mini', _enabled: boolean): void {
    const current = useAutoMixVisual.getState().state;
    if (!current || (current.phase !== 'armed' && current.phase !== 'mixing')) return;
    useAutoMixVisual.setState((store) =>
      kind === 'main'
        ? { ...store, skipArtworkThrough: Math.max(store.skipArtworkThrough, current.generation) }
        : { ...store, skipMiniThrough: Math.max(store.skipMiniThrough, current.generation) },
    );
  },

  isAllowed(
    state: AutoMixVisualState | null,
    automixEnabled: boolean,
    prefEnabled: boolean,
    kind: 'main' | 'mini',
  ): boolean {
    if (!automixEnabled || !prefEnabled || !state) return false;
    const { skipArtworkThrough, skipMiniThrough } = useAutoMixVisual.getState();
    const skipThrough = kind === 'mini' ? skipMiniThrough : skipArtworkThrough;
    return state.generation > skipThrough;
  },

  resetForTests(): void {
    nextGeneration = 0;
    armedAtMs = 0;
    audioClockReader = null;
    clearRetainedPreloads();
    useAutoMixVisual.setState({ state: null, skipArtworkThrough: 0, skipMiniThrough: 0 });
  },
};
