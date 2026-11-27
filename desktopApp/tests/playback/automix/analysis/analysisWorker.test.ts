// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import type { AnalyzeRequest, AnalyzeResponse } from '@/playback/automix/analysis/analysis.worker';

const state = vi.hoisted(() => ({
  liveSamples: 0,
  peakSamples: 0,
  key: vi.fn(() => ({ key: 'C', scale: 'major', strength: 0.9 })),
  beats: vi.fn(async () => null),
  vocals: vi.fn(async () => new Float32Array([0.1, 0.2])),
  releaseBeats: vi.fn(async () => {}),
  releaseVocals: vi.fn(async () => {}),
}));

vi.mock('essentia.js/dist/essentia-wasm.es.js', () => ({ EssentiaWASM: { calledRun: true } }));
vi.mock('essentia.js/dist/essentia.js-core.es.js', () => ({
  default: class {
    arrayToVector(samples: Float32Array) {
      state.liveSamples += samples.length;
      state.peakSamples = Math.max(state.peakSamples, state.liveSamples);
      return {
        delete: () => {
          state.liveSamples -= samples.length;
        },
      };
    }
    vectorToArray() {
      return Float32Array.from({ length: 100 }, (_, i) => 0.25 + i * 0.5);
    }
    RhythmExtractor2013() {
      return {
        confidence: 4,
        ticks: { delete() {} },
        estimates: { delete() {} },
        bpmIntervals: { delete() {} },
      };
    }
    KeyExtractor = state.key;
  },
}));
vi.mock('@/playback/automix/analysis/models', () => ({
  configureModelThreads: async () => 1,
  trackBeats: state.beats,
  vocalCurve: state.vocals,
  releaseBeatSession: state.releaseBeats,
  releaseVocalSession: state.releaseVocals,
  VOCAL_FPS: 10,
}));

afterEach(() => {
  state.liveSamples = 0;
  state.peakSamples = 0;
  state.key.mockReset().mockReturnValue({ key: 'C', scale: 'major', strength: 0.9 });
  state.beats.mockReset().mockResolvedValue(null);
  state.vocals.mockReset().mockResolvedValue(new Float32Array([0.1, 0.2]));
  state.releaseBeats.mockClear();
  state.releaseVocals.mockClear();
  vi.unstubAllGlobals();
});

async function worker() {
  const scope = {
    onmessage: null as ((event: MessageEvent<AnalyzeRequest>) => Promise<void>) | null,
  };
  const messages: AnalyzeResponse[] = [];
  vi.stubGlobal('self', scope);
  vi.stubGlobal('postMessage', (message: AnalyzeResponse) => messages.push(message));
  vi.resetModules();
  await import('@/playback/automix/analysis/analysis.worker');
  return { scope, messages };
}

function request(): AnalyzeRequest {
  return {
    type: 'analyze',
    fileKey: 'song',
    sampleRate: 1000,
    samples: new Float32Array(250_000).fill(0.2),
    beatWindows: [0, 191].map((offsetSec) => ({ offsetSec, pcm: new Float32Array(100) })),
    vocalWindows: [0, 20].map((offsetSec) => ({
      offsetSec,
      left: new Float32Array(100),
      right: new Float32Array(100),
    })),
  };
}

it('releases stage inputs while preserving tempo, key, waveform and vocal timestamps', async () => {
  const { scope, messages } = await worker();
  const data = request();
  const remainingBeats: number[] = [];
  const remainingVocals: number[] = [];
  state.beats.mockImplementation(async () => {
    expect(data.samples.length).toBe(0);
    remainingBeats.push(data.beatWindows!.length);
    return null;
  });
  state.vocals.mockImplementation(async () => {
    expect(data.beatWindows).toHaveLength(0);
    expect(state.releaseBeats).toHaveBeenCalledOnce();
    remainingVocals.push(data.vocalWindows!.length);
    return new Float32Array([0.1, 0.2]);
  });
  await scope.onmessage!({ data } as MessageEvent<AnalyzeRequest>);
  // A full-song vector and the rhythm windows never coexist in the WASM heap.
  expect(state.peakSamples).toBe(250_000);
  expect(state.liveSamples).toBe(0);
  expect(state.releaseBeats).toHaveBeenCalledTimes(2);
  expect(state.releaseVocals).toHaveBeenCalledTimes(2);
  expect(remainingBeats).toEqual([1, 0]);
  expect(remainingVocals).toEqual([1, 0]);
  const result = messages.find((message) => message.type === 'result')!.result!;
  expect(result.bpm).toBeCloseTo(120);
  expect(result.keyName).toBe('C major');
  expect(result.waveform!.durationSec).toBe(250);
  expect(result.vocals.map((window) => window.startSec)).toEqual([0, 20]);
  expect(result.vocals[0]!.curve).toEqual(Array.from(new Float32Array([0.1, 0.2])));
  expect(
    messages.filter((message) => message.type === 'progress').map((message) => message.message),
  ).toContain('analysing vocals · window 2/2');
});

it('releases WASM vectors and unconsumed PCM when key extraction fails', async () => {
  const { scope, messages } = await worker();
  state.key.mockImplementationOnce(() => {
    throw new Error('key failure');
  });
  const data = request();
  await scope.onmessage!({ data } as MessageEvent<AnalyzeRequest>);
  expect(state.liveSamples).toBe(0);
  expect(data.samples).toHaveLength(0);
  expect(data.beatWindows).toHaveLength(0);
  expect(data.vocalWindows).toHaveLength(0);
  expect(messages.at(-1)).toMatchObject({
    type: 'error',
    fileKey: 'song',
    message: 'Error: key failure',
  });
  expect(state.beats).not.toHaveBeenCalled();
});
