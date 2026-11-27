// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
const { cached } = vi.hoisted(() => ({ cached: vi.fn() }));
vi.mock('@/playback/automix/db', () => ({ getAnalysis: cached, putAnalysis: vi.fn() }));
vi.mock('@/playback/automix/fetchAudio', () => ({ fetchTrackAudio: vi.fn() }));
import { analyzer } from '@/playback/automix/analysis/analyzer';
import { useAutomixSettings } from '@/playback/automix/settings';
import { ANALYSIS_VERSION, type TrackAnalysis } from '@/playback/automix/analysis/types';
afterEach(() => {
  analyzer.release();
  useAutomixSettings.getState().setBeatModel('final0');
  cached.mockReset();
  vi.useRealTimers();
});
it('ignores a stale cache lookup after release and can request the track again', async () => {
  vi.useFakeTimers();
  let resolve!: (value: TrackAnalysis) => void;
  cached.mockImplementationOnce(
    () =>
      new Promise<TrackAnalysis>((r) => {
        resolve = r;
      }),
  );
  analyzer.request('released-track', { title: 'fixture', artist: '' });
  expect(cached).toHaveBeenLastCalledWith('released-track', 'final0');
  analyzer.release();
  resolve({
    fileKey: 'released-track',
    analysisVersion: ANALYSIS_VERSION,
    beatModel: 'final0',
  } as TrackAnalysis);
  await Promise.resolve();
  expect(analyzer.get('released-track')).toBeNull();
  expect(analyzer.statusOf('released-track')).toBeNull();
  cached.mockResolvedValueOnce(undefined);
  analyzer.request('released-track', { title: 'fixture', artist: '' });
  expect(cached).toHaveBeenCalledTimes(2);
  expect(cached).toHaveBeenLastCalledWith('released-track', 'final0');
});

it('reanalyzes cached results from before the models were bundled', async () => {
  vi.useFakeTimers();
  cached.mockResolvedValueOnce({
    fileKey: 'old-analysis',
    analysisVersion: ANALYSIS_VERSION - 1,
    beatModel: 'final0',
    vocals: [],
  } as unknown as TrackAnalysis);
  analyzer.request('old-analysis', { title: 'fixture', artist: '' });
  await Promise.resolve();
  expect(analyzer.get('old-analysis')).toBeNull();
  expect(analyzer.statusOf('old-analysis')).toBe('pending');
});
