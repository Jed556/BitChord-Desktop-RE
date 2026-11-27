// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { prepareAnalysisAudio } from '@/playback/automix/analysis/prepareAudio';
import { VOCAL_WINDOW_SEC } from '@/playback/automix/analysis/constants';
import { preparePcm } from '@/playback/automix/analysis/preparePcm';
const { nativeDecode } = vi.hoisted(() => ({ nativeDecode: vi.fn() }));
vi.mock('@/playback/automix/analysis/nativeDecode', () => ({ decodeNativeAudio: nativeDecode }));

const contexts: TestContext[] = [];
const left = new Float32Array(44100 * 130).fill(0.8);
const right = new Float32Array(left.length).fill(-0.2);
let decodeCount = 0;
let decodedChannels = 2;
const audioBuffer = (data: Float32Array[], sampleRate: number) => ({
  length: data[0]!.length,
  duration: data[0]!.length / sampleRate,
  sampleRate,
  numberOfChannels: data.length,
  getChannelData: (ch: number) => data[ch]!,
});
class TestContext {
  constructor(readonly options: OfflineAudioContextOptions) {
    contexts.push(this);
  }
  async decodeAudioData(bytes: ArrayBuffer) {
    decodeCount++;
    // Model the browser's detachment of the decode input.
    structuredClone(bytes, { transfer: [bytes] });
    return audioBuffer(decodedChannels === 1 ? [left] : [left, right], 44100);
  }
}
beforeEach(() => {
  nativeDecode.mockReset().mockResolvedValue(null);
  contexts.length = 0;
  decodeCount = 0;
  decodedChannels = 2;
  vi.stubGlobal('OfflineAudioContext', TestContext);
});

it('uses native streaming on desktop and keeps the existing analysis rates without a full Web Audio decode', async () => {
  vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
  const samples = new Float32Array(44100 * 2).fill(0.25);
  const bytes = new Uint8Array([1, 2, 3]).buffer;
  const prepared = await preparePcm(
    { samples, durationSec: 2, vocalWindows: [] },
    new AbortController().signal,
    true,
  );
  nativeDecode.mockResolvedValueOnce(prepared);
  const result = await prepareAnalysisAudio(bytes, new AbortController().signal, true);
  expect(result).toBe(prepared);
  expect(nativeDecode).toHaveBeenCalledWith(bytes, expect.any(AbortSignal));
  expect(decodeCount).toBe(0);
  expect(contexts).toHaveLength(0);
  expect(result.samples).toBe(samples);
  expect(result.beatWindows[0]!.pcm).toHaveLength(44100);
  expect(result.structuralPcm).toHaveLength(22050);
  expect(result.structuralPcm![100]).toBeCloseTo(0.25);
});

it('falls back to Web Audio when the OS cannot decode a desktop source', async () => {
  vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
  const result = await prepareAnalysisAudio(new ArrayBuffer(1), new AbortController().signal, true);
  expect(nativeDecode).toHaveBeenCalledOnce();
  expect(decodeCount).toBe(1);
  expect(result.durationSec).toBe(130);
});
afterEach(() => vi.unstubAllGlobals());

it('decodes once, preserves cached bytes and stereo vocal windows, and supplies all analysis rates', async () => {
  const bytes = new Uint8Array([1, 2, 3]).buffer;
  const result = await prepareAnalysisAudio(bytes, new AbortController().signal, true);
  expect(decodeCount).toBe(1);
  expect(new Uint8Array(bytes)).toEqual(new Uint8Array([1, 2, 3]));
  expect(result.sampleRate).toBe(44100);
  expect(result.durationSec).toBe(130);
  expect(result.samples).toHaveLength(left.length);
  expect(result.samples[0]).toBeCloseTo(0.3);
  expect(result.structuralPcm).toHaveLength(130 * 11025);
  expect(result.structuralPcm![100]).toBeCloseTo(0.3);
  expect(result.beatWindows.map((w) => [w.offsetSec, w.pcm.length])).toEqual([
    [0, 59 * 22050],
    [71, 59 * 22050],
  ]);
  expect(result.vocalWindows).toHaveLength(5);
  expect(result.vocalWindows[0]!.left[0]).toBeCloseTo(0.8);
  expect(result.vocalWindows[0]!.right[0]).toBeCloseTo(-0.2);
  expect(result.vocalWindows[0]!.left).toHaveLength(Math.floor(VOCAL_WINDOW_SEC * 44100));
});

it('handles mono audio without aliasing transferable left/right windows and skips native work on web', async () => {
  decodedChannels = 1;
  const result = await prepareAnalysisAudio(
    new ArrayBuffer(1),
    new AbortController().signal,
    false,
  );
  expect(result.structuralPcm).toBeUndefined();
  expect(result.samples[0]).toBeCloseTo(0.8);
  const window = result.vocalWindows[0]!;
  expect(window.left.length).toBe(window.right.length);
  expect(window.left[0]).toBe(window.right[0]);
  expect(window.left.at(-1)).toBe(window.right.at(-1));
  expect(window.left.buffer).not.toBe(window.right.buffer);
  expect(contexts).toHaveLength(1);
});

it('does no work after cancellation', async () => {
  const controller = new AbortController();
  controller.abort(new Error('cancelled'));
  await expect(prepareAnalysisAudio(new ArrayBuffer(1), controller.signal, true)).rejects.toThrow(
    'cancelled',
  );
  expect(contexts).toHaveLength(0);
});
