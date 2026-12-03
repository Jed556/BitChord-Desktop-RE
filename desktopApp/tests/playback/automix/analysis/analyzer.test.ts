import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type {
  AnalyzeRequest,
  AnalyzeResponse,
  ModelRequest,
} from '@/playback/automix/analysis/workerProtocol';
import type { TrackAnalysis } from '@/playback/automix/analysis/types';
import { useAutomixSettings } from '@/playback/automix/settings';

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), get: vi.fn(), put: vi.fn(), prepare: vi.fn() }));
vi.mock('@/playback/automix/fetchAudio', () => ({ fetchTrackAudio: mocks.fetch }));
vi.mock('@/playback/automix/db', () => ({ getAnalysis: mocks.get, putAnalysis: mocks.put }));
vi.mock('@/playback/automix/analysis/prepareAudio', () => ({
  prepareAnalysisAudio: mocks.prepare,
}));
vi.mock('@/playback/trackLog', () => ({ trackLog: { i: vi.fn(), w: vi.fn() } }));

let analyzer: (typeof import('@/playback/automix/analysis/analyzer'))['analyzer'];
let automatic = true;
let workers: TestWorker[] = [];
class TestWorker extends EventTarget {
  terminate = vi.fn();
  constructor() {
    super();
    workers.push(this);
  }
  postMessage = vi.fn((input: AnalyzeRequest | ModelRequest, _transfer: Transferable[]) => {
    if (!automatic) return;
    queueMicrotask(() =>
      this.dispatchEvent(
        new MessageEvent<AnalyzeResponse>('message', {
          data: {
            type: 'result',
            fileKey: input.fileKey,
            result: {
              bpm: 120,
              gridConfidence: 0.9,
              energyCurve: [],
              vocals: [],
            } as unknown as NonNullable<AnalyzeResponse['result']>,
          },
        }),
      ),
    );
  });
}
const tags = { title: 'fixture', artist: '' };

beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers();
  workers = [];
  automatic = true;
  mocks.fetch
    .mockReset()
    .mockImplementation(async () => ({ bytes: new ArrayBuffer(8), musicVideo: false }));
  mocks.get.mockReset().mockResolvedValue(undefined);
  mocks.put.mockReset().mockResolvedValue(undefined);
  mocks.prepare.mockReset().mockImplementation(async () => ({
    samples: new Float32Array(4),
    sampleRate: 44100,
    durationSec: 180,
    beatWindows: [],
    vocalWindows: [],
  }));
  vi.stubGlobal('Worker', TestWorker);
  ({ analyzer } = await import('@/playback/automix/analysis/analyzer'));
});
afterEach(async () => {
  analyzer.release();
  await vi.advanceTimersByTimeAsync(100);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  useAutomixSettings.setState({ mixingStyle: 'mobile' });
});

it('retires the worker immediately when analysis finishes and restarts only for uncached work', async () => {
  analyzer.request('first', tags);
  await vi.advanceTimersByTimeAsync(60);
  expect(analyzer.statusOf('first')).toBe('done');
  expect(workers[0]!.terminate).toHaveBeenCalledOnce();
  for (let i = 0; i < 31; i++) {
    analyzer.request('first', tags);
    await vi.advanceTimersByTimeAsync(1000);
  }
  expect(workers[0]!.terminate).toHaveBeenCalledOnce();
  expect(analyzer.get('first')).toBeTruthy();
  analyzer.request('next', tags);
  await vi.advanceTimersByTimeAsync(60);
  expect(workers).toHaveLength(2);
  expect(analyzer.statusOf('next')).toBe('done');
  expect(mocks.fetch).toHaveBeenCalledTimes(2);
});

it('retires the previous worker while a queued song is still downloading', async () => {
  let finishFetch!: (audio: { bytes: ArrayBuffer; musicVideo: boolean }) => void;
  mocks.fetch.mockImplementationOnce(async () => ({
    bytes: new ArrayBuffer(8),
    musicVideo: false,
  }));
  mocks.fetch.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishFetch = resolve;
      }),
  );
  analyzer.request('first', tags);
  analyzer.request('slow-download', tags);
  await vi.advanceTimersByTimeAsync(60);
  expect(analyzer.statusOf('first')).toBe('done');
  expect(analyzer.statusOf('slow-download')).toBe('analyzing');
  expect(workers[0]!.terminate).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(10_001);
  expect(workers[0]!.terminate).toHaveBeenCalledOnce();
  finishFetch({ bytes: new ArrayBuffer(8), musicVideo: false });
  await vi.advanceTimersByTimeAsync(1);
  expect(workers).toHaveLength(2);
  expect(analyzer.statusOf('slow-download')).toBe('done');
});

it('keeps the new track worker alive while it is analyzing', async () => {
  let finishFetch!: (audio: { bytes: ArrayBuffer; musicVideo: boolean }) => void;
  mocks.fetch.mockImplementationOnce(async () => ({
    bytes: new ArrayBuffer(8),
    musicVideo: false,
  }));
  mocks.fetch.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishFetch = resolve;
      }),
  );
  analyzer.request('first', tags);
  analyzer.request('slow-inference', tags);
  await vi.advanceTimersByTimeAsync(60);
  automatic = false;
  finishFetch({ bytes: new ArrayBuffer(8), musicVideo: false });
  await vi.advanceTimersByTimeAsync(1);
  await vi.advanceTimersByTimeAsync(10_001);
  expect(workers).toHaveLength(2);
  expect(workers[0]!.terminate).toHaveBeenCalledOnce();
  expect(workers[1]!.terminate).not.toHaveBeenCalled();
  expect(analyzer.statusOf('slow-inference')).toBe('analyzing');
});

it('cancels active and queued work on disable and permits an immediate clean restart', async () => {
  automatic = false;
  analyzer.request('active', tags);
  await vi.advanceTimersByTimeAsync(60);
  analyzer.request('queued', tags);
  analyzer.release();
  expect(analyzer.statusOf('active')).toBeNull();
  expect(analyzer.statusOf('queued')).toBeNull();
  expect(workers[0]!.terminate).toHaveBeenCalled();
  automatic = true;
  analyzer.request('active', tags);
  await vi.advanceTimersByTimeAsync(100);
  expect(analyzer.statusOf('active')).toBe('done');
  expect(analyzer.statusOf('queued')).toBeNull();
  expect(mocks.fetch).toHaveBeenCalledTimes(2);
});

it('retains current results on disable without downloading or running inference again', async () => {
  analyzer.request('done', tags);
  await vi.advanceTimersByTimeAsync(60);
  const result = analyzer.get('done');
  analyzer.release();
  analyzer.request('done', tags);
  await vi.advanceTimersByTimeAsync(60);
  expect(analyzer.get('done')).toBe(result);
  expect(mocks.fetch).toHaveBeenCalledOnce();
});

it('drops unfinished result references when disabled during persistence and ignores the late completion', async () => {
  let saved!: () => void;
  mocks.put.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        saved = resolve;
      }),
  );
  analyzer.request('saving', tags);
  await vi.advanceTimersByTimeAsync(60);
  expect(analyzer.statusOf('saving')).toBe('analyzing');
  expect(analyzer.get('saving')).toBeTruthy();
  analyzer.release();
  expect(analyzer.get('saving')).toBeNull();
  saved();
  await vi.advanceTimersByTimeAsync(1);
  expect(analyzer.statusOf('saving')).toBeNull();
  analyzer.request('saving', tags);
  await vi.advanceTimersByTimeAsync(60);
  expect(analyzer.statusOf('saving')).toBe('done');
});

it('bounds compressed bytes and refetches evicted audio without invalidating an active consumer', async () => {
  mocks.fetch.mockImplementation(async () => ({
    bytes: new ArrayBuffer(18 * 1024 * 1024),
    musicVideo: false,
  }));
  const first = await analyzer.audioBytes('a');
  await analyzer.audioBytes('b');
  expect(await analyzer.audioBytes('b')).toBeTruthy();
  expect(mocks.fetch).toHaveBeenCalledTimes(2);
  await analyzer.audioBytes('a');
  expect(mocks.fetch).toHaveBeenCalledTimes(3);
  expect(first.byteLength).toBe(18 * 1024 * 1024);
});

it('does not let an old download failure evict its replacement after disable', async () => {
  let reject!: (reason: Error) => void;
  mocks.fetch.mockImplementationOnce(
    () =>
      new Promise((_, no) => {
        reject = no;
      }),
  );
  const old = analyzer.audioBytes('a');
  const failed = expect(old).rejects.toThrow('old download');
  const signal = mocks.fetch.mock.calls[0]![1] as AbortSignal;
  analyzer.release();
  expect(signal.aborted).toBe(true);
  const fresh = await analyzer.audioBytes('a');
  reject(new Error('old download'));
  await failed;
  expect(await analyzer.audioBytes('a')).toBe(fresh);
  expect(mocks.fetch).toHaveBeenCalledTimes(2);
});

it('bounds completed results and restores evicted analysis from persistent storage', async () => {
  const { ANALYSIS_VERSION } = await import('@/playback/automix/analysis/types');
  mocks.get.mockImplementation(
    async (fileKey: string, beatModel: string) =>
      ({ fileKey, beatModel, analysisVersion: ANALYSIS_VERSION }) as TrackAnalysis,
  );
  for (let i = 0; i < 70; i++) {
    analyzer.request(String(i), tags);
    await vi.advanceTimersByTimeAsync(60);
  }
  expect(analyzer.get('0')).toBeNull();
  expect(analyzer.statusOf('0')).toBeNull();
  expect(analyzer.get('69')).toBeTruthy();
  analyzer.request('0', tags);
  await vi.advanceTimersByTimeAsync(60);
  expect(analyzer.get('0')).toBeTruthy();
  expect(mocks.fetch).not.toHaveBeenCalled();
});

it('stops before decoding or persisting when fetched audio proves to be a music video in mobile mode, and analyzes in loops mode', async () => {
  const { useAutomixSettings: settings } = await import('@/playback/automix/settings');
  settings.setState({ mixingStyle: 'mobile' });
  mocks.fetch.mockResolvedValue({ bytes: new ArrayBuffer(16), musicVideo: true });

  analyzer.request('vid', tags);
  await vi.advanceTimersByTimeAsync(60);

  expect(analyzer.statusOf('vid')).toBe('done');
  expect(analyzer.get('vid')).toMatchObject({ fileKey: 'vid', musicVideo: true, skipped: true });
  expect(mocks.prepare).not.toHaveBeenCalled();
  expect(mocks.put).not.toHaveBeenCalled();
  expect(workers).toHaveLength(0);

  // Switching to loops drops the skipped placeholder so full fallback analysis can run.
  settings.setState({ mixingStyle: 'loops' });
  expect(analyzer.get('vid')).toBeNull();
  expect(analyzer.statusOf('vid')).toBeNull();

  analyzer.request('vid', tags);
  await vi.advanceTimersByTimeAsync(60);
  expect(mocks.prepare).toHaveBeenCalledOnce();
  expect(mocks.put).toHaveBeenCalledOnce();
  expect(workers).toHaveLength(1);
  expect(analyzer.get('vid')).toMatchObject({ fileKey: 'vid', musicVideo: true });
  expect(analyzer.get('vid')?.skipped).toBeUndefined();
});

it('drops compressed bytes after mobile-mode analysis and prunes unprotected state for background', async () => {
  const { useAutomixSettings: settings } = await import('@/playback/automix/settings');
  settings.setState({ mixingStyle: 'mobile' });
  analyzer.request('mob-1', tags);
  analyzer.request('mob-2', tags);
  await vi.advanceTimersByTimeAsync(60);
  expect(analyzer.statusOf('mob-1')).toBe('done');
  expect(analyzer.statusOf('mob-2')).toBe('done');
  // In mobile mode, compressed bytes are released right after decode/prepare so requesting audioBytes refetches.
  await analyzer.audioBytes('mob-1');
  expect(mocks.fetch).toHaveBeenCalledTimes(3);

  analyzer.setProtectedKeys(['mob-2']);
  analyzer.pruneForBackground();
  expect(analyzer.get('mob-1')).toBeNull();
  expect(analyzer.statusOf('mob-1')).toBeNull();
  expect(analyzer.get('mob-2')).toBeTruthy();
});

it('terminates the DSP worker before sending model windows to a fresh worker', async () => {
  const samples = new Float32Array(8);
  const pcm = new Float32Array(4);
  mocks.prepare.mockResolvedValueOnce({
    samples,
    sampleRate: 44100,
    durationSec: 1,
    beatWindows: [{ offsetSec: 0, pcm }],
    vocalWindows: [],
  });
  analyzer.request('stages', tags);
  await vi.advanceTimersByTimeAsync(60);
  expect(analyzer.statusOf('stages')).toBe('done');
  expect(workers).toHaveLength(2);
  const [dsp, models] = workers as [TestWorker, TestWorker];
  expect(dsp.postMessage).toHaveBeenCalledWith(
    { type: 'analyze', fileKey: 'stages', samples, sampleRate: 44100 },
    [samples.buffer],
  );
  expect(dsp.terminate).toHaveBeenCalledOnce();
  expect(dsp.terminate.mock.invocationCallOrder[0]!).toBeLessThan(
    models.postMessage.mock.invocationCallOrder[0]!,
  );
  expect(models.postMessage).toHaveBeenCalledWith(
    expect.objectContaining({
      type: 'models',
      result: expect.objectContaining({ bpm: 120 }),
      beatWindows: [{ offsetSec: 0, pcm }],
    }),
    [pcm.buffer],
  );
  expect(models.postMessage.mock.calls[0]![0]).not.toHaveProperty('samples');
  expect(models.terminate).toHaveBeenCalledOnce();
});
