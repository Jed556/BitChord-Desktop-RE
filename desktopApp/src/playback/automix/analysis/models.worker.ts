// From AutoMix (https://github.com/heydavidf/automix), Copyright (C) 2026 David Finnegan.
// AGPL-3.0-only: see ./LICENSE and ./NOTICE.md in playback/automix.

import { fitGrid, normalizeTempo } from './beatgrid';
import type { BeatSide, LocalGrid } from './types';
import type { ModelRequest, AnalyzeResponse } from './workerProtocol';
import {
  configureModelThreads,
  releaseBeatSession,
  releaseVocalSession,
  trackBeats,
  vocalCurve,
  VOCAL_FPS,
  type ModelGrid,
} from './models';

self.onmessage = async ({ data }: MessageEvent<ModelRequest>) => {
  const { fileKey, result, beatWindows, vocalWindows } = data;
  try {
    const progress = (message: string) =>
      postMessage({ type: 'progress', fileKey, message } satisfies AnalyzeResponse);
    const threads = await configureModelThreads(data.threads);
    // BitChord: the phone's models. Beat This! replaces essentia's grids
    // wherever it finds one; essentia's stay as the fallback.
    // one at a time: a single wasm session runs one inference at once
    progress(`analysing beat grid · ${threads} threads`);
    const grids: (ModelGrid | null)[] = [];
    const beatWindowCount = beatWindows.length;
    while (beatWindows.length) {
      const w = beatWindows.shift()!;
      if (grids.length < 2)
        grids.push(await trackBeats(w.pcm, w.offsetSec, data.beatModel).catch(() => null));
    }
    const [head = null, tail = null] = grids;
    result.headBeats = head ? beatSide(head) : null;
    result.tailBeats = tail ? beatSide(tail) : beatWindowCount === 1 ? result.headBeats : null;
    if (result.headBeats) {
      const g = localGrid(result.headBeats);
      Object.assign(result, {
        bpm: g.bpm,
        beatIntervalSec: g.beatIntervalSec,
        firstDownbeatSec: g.firstDownbeatSec,
        gridConfidence: g.gridConfidence,
      });
    }
    if (result.tailBeats) result.tailGrid = localGrid(result.tailBeats);
    await releaseBeatSession?.();

    const vocalWindowCount = vocalWindows.length;
    for (let index = 0; vocalWindows.length; index++) {
      const w = vocalWindows.shift()!;
      progress(`analysing vocals · window ${index + 1}/${vocalWindowCount}`);
      const curve = await vocalCurve(w.left, w.right).catch(() => null);
      if (curve)
        result.vocals.push({ startSec: w.offsetSec, fps: VOCAL_FPS, curve: Array.from(curve) });
    }
    await releaseVocalSession?.();
    postMessage({ type: 'result', fileKey, result } satisfies AnalyzeResponse);
  } catch (e) {
    postMessage({ type: 'error', fileKey, message: String(e) } satisfies AnalyzeResponse);
  } finally {
    beatWindows.length = 0;
    vocalWindows.length = 0;
    await Promise.allSettled([releaseBeatSession?.(), releaseVocalSession?.()]);
  }
};

function beatSide(g: ModelGrid): BeatSide {
  return { beats: g.beats, downbeats: g.downbeats, bpm: g.bpm, confidence: g.confidence };
}

/**
 * BitChord: a model grid as AutoMix's constant grid. The model's confidence
 * (0.35-0.95, the phone's scale, beatmatch from 0.55) maps onto AutoMix's
 * (0.2 gate) so 0.55 lands at 0.33 and 0.95 at 1.
 */
function localGrid(side: BeatSide): LocalGrid {
  // the phase-coherence fit over the model's beats: a median gap of 50 Hz frames drifts over a song
  const fit = fitGrid(side.beats);
  const beatIntervalSec = fit ? normalizeTempo(fit).beatIntervalSec : 60 / side.bpm;
  return {
    bpm: 60 / beatIntervalSec,
    beatIntervalSec,
    firstDownbeatSec: side.downbeats[0] ?? side.beats[0]!,
    gridConfidence: Math.max(0, Math.min(1, (side.confidence - 0.35) / 0.6)),
  };
}
