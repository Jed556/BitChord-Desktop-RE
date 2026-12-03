// From AutoMix (https://github.com/heydavidf/automix), Copyright (C) 2026 David Finnegan.
// AGPL-3.0-only: see ./LICENSE and ./NOTICE.md in playback/automix.

/**
 * Analysis worker: essentia.js (WASM) for BPM/ticks/key, plus our own
 * beat-grid regression, downbeat phase, energy curve, and intro/outro.
 * Input audio must be mono 44100 Hz (RhythmExtractor2013 assumes 44.1k).
 */
import { EssentiaWASM } from 'essentia.js/dist/essentia-wasm.es.js';
import Essentia from 'essentia.js/dist/essentia.js-core.es.js';
import { fitGrid, normalizeTempo, findDownbeat } from './beatgrid';
import { energyCurve, detectIntroOutro } from './energy';
import { toCamelot } from './camelot';
import type { LocalGrid } from './types';
import { buildMixWaveform } from './waveform';
import type { AnalyzeRequest, AnalyzeResponse } from './workerProtocol';

const ready = new Promise<void>((resolve) => {
  if (EssentiaWASM.calledRun) resolve();
  else EssentiaWASM.onRuntimeInitialized = () => resolve();
});

self.onmessage = async ({ data }: MessageEvent<AnalyzeRequest>) => {
  const { fileKey, sampleRate, samples } = data;
  try {
    await ready;
    postMessage({
      type: 'progress',
      fileKey,
      message: 'measuring tempo and key',
    } satisfies AnalyzeResponse);
    const result = analyze(new Essentia(EssentiaWASM), samples, sampleRate);
    result.waveform = buildMixWaveform(samples, sampleRate);
    postMessage({ type: 'result', fileKey, result } satisfies AnalyzeResponse);
  } catch (e) {
    postMessage({ type: 'error', fileKey, message: String(e) } satisfies AnalyzeResponse);
  }
};

function analyze(
  ess: Essentia,
  samples: Float32Array,
  sampleRate: number,
): NonNullable<AnalyzeResponse['result']> {
  const durationSec = samples.length / sampleRate;
  // --- rhythm ---
  // BitChord: AutoMix ran this once over the whole track. It runs here over
  // the opening (where the track is mixed in) and the last two minutes
  // (where it is mixed out), each with its own grid and confidence.
  const head = rhythmGrid(ess, samples, sampleRate, 0, Math.min(durationSec, HEAD_SEC));
  const tailGrid =
    durationSec > HEAD_SEC
      ? rhythmGrid(ess, samples, sampleRate, Math.max(0, durationSec - TAIL_SEC), durationSec)
      : head;
  const bpm = head?.bpm ?? tailGrid?.bpm ?? null;
  const beatIntervalSec = head?.beatIntervalSec ?? null;
  const firstDownbeatSec = head?.firstDownbeatSec ?? null;
  const gridConfidence = head?.gridConfidence ?? 0;

  // --- key ---
  // Do not hold a full-track WASM vector while rhythm analysis allocates its windows.
  const vec = ess.arrayToVector(samples);
  let key: ReturnType<Essentia['KeyExtractor']>;
  try {
    key = ess.KeyExtractor(vec);
  } finally {
    vec.delete();
  }
  const camelot = toCamelot(key.key, key.scale);

  // --- energy / structure ---
  const windowSec =
    (beatIntervalSec ?? tailGrid?.beatIntervalSec)
      ? (beatIntervalSec ?? tailGrid!.beatIntervalSec) * 16
      : 4;
  const curve = energyCurve(samples, sampleRate, windowSec);
  const { introEndSec, outroStartSec } = detectIntroOutro(curve, windowSec, durationSec);
  const energy = curve.reduce((a, b) => a + b, 0) / Math.max(1, curve.length);

  return {
    bpm,
    beatIntervalSec,
    firstDownbeatSec,
    gridConfidence,
    camelot,
    keyName: `${key.key} ${key.scale}`,
    keyConfidence: key.strength,
    energy,
    energyCurve: curve,
    introEndSec,
    outroStartSec,
    tailGrid,
    headBeats: null,
    tailBeats: null,
    vocals: [],
  };
}

/** BitChord: essentia's "excellent" beat-tracking confidence. */
const ESS_EXCELLENT = 3.5;
/** BitChord: the residual a steady beat still shows, from essentia's 11.6 ms hop and its tick wobble. */
const TICK_JITTER_MS = 20;

/** BitChord: how much of the opening the mix-in grid is fitted to; the mix-in point is at most a third in. */
const HEAD_SEC = 100;
/** BitChord: how much of the end the mix-out grid is fitted to (a 32-bar blend at 90 BPM is 85 s). */
const TAIL_SEC = 120;

/** AutoMix's rhythm step (RhythmExtractor2013 -> fitGrid -> downbeat -> confidence) over [startSec, endSec). */
function rhythmGrid(
  ess: Essentia,
  samples: Float32Array,
  sampleRate: number,
  startSec: number,
  endSec: number,
): LocalGrid | null {
  const slice = samples.subarray(
    Math.round(startSec * sampleRate),
    Math.round(endSec * sampleRate),
  );
  const vec = ess.arrayToVector(slice);
  try {
    const rhythm = ess.RhythmExtractor2013(vec, 208, 'multifeature', 60);
    const ticks = ess.vectorToArray(rhythm.ticks);
    rhythm.ticks.delete();
    rhythm.estimates.delete();
    rhythm.bpmIntervals.delete();
    // essentia multifeature confidence ranges 0..5.32; BitChord reads it on
    // essentia's documented scale, where 1.5-3.5 is "good" and above is
    // "excellent" (AutoMix divided by 5.32, so a well-tracked song topped out
    // near 0.3 and almost nothing cleared MIN_GRID_CONFIDENCE).
    const essConfidence = Math.max(0, Math.min(1, rhythm.confidence / ESS_EXCELLENT));
    const rawFit = fitGrid(ticks);
    if (!rawFit) return null;
    const fit = normalizeTempo(rawFit);
    const db = findDownbeat(slice, sampleRate, fit.beatIntervalSec, fit.offsetSec);
    return {
      bpm: fit.bpm,
      beatIntervalSec: fit.beatIntervalSec,
      firstDownbeatSec: startSec + db.firstDownbeatSec,
      // jittery ticks (vs the constant grid) and a weak downbeat both reduce trust
      // (BitChord: less the ~20 ms essentia's own tick jitter always leaves)
      gridConfidence:
        essConfidence *
        Math.exp(-Math.max(0, fit.residualMs - TICK_JITTER_MS) / 50) *
        (0.5 + 0.5 * db.confidence),
    };
  } finally {
    vec.delete();
  }
}
