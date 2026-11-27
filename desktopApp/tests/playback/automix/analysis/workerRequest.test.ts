import { afterEach, describe, expect, it, vi } from 'vitest';
import { requestAnalysis } from '@/playback/automix/analysis/workerRequest';
import type { AnalyzeRequest } from '@/playback/automix/analysis/analysis.worker';
class TestWorker extends EventTarget {
  terminate = vi.fn();
  postMessage = vi.fn();
  reply(data: unknown) {
    this.dispatchEvent(new MessageEvent('message', { data }));
  }
}
const input: AnalyzeRequest = {
  type: 'analyze',
  fileKey: 'current',
  samples: new Float32Array(),
  sampleRate: 44100,
};
afterEach(() => vi.useRealTimers());
describe('AutoMix worker request recovery', () => {
  it('keeps progress pending and ignores messages for another track', async () => {
    const worker = new TestWorker(),
      progress = vi.fn(),
      controller = new AbortController();
    let settled = false;
    const request = requestAnalysis(
      worker as unknown as Worker,
      input,
      [],
      progress,
      controller.signal,
    ).then((r) => {
      settled = true;
      return r;
    });
    worker.reply({ type: 'progress', fileKey: 'current', message: 'beats' });
    worker.reply({ type: 'result', fileKey: 'previous' });
    await Promise.resolve();
    expect(settled).toBe(false);
    expect(progress).toHaveBeenCalledWith('beats');
    worker.reply({ type: 'result', fileKey: 'current' });
    await expect(request).resolves.toMatchObject({ fileKey: 'current' });
  });
  it('terminates a stalled worker and allows the next track to complete', async () => {
    vi.useFakeTimers();
    const stalled = new TestWorker(),
      next = new TestWorker();
    const request = requestAnalysis(
      stalled as unknown as Worker,
      input,
      [],
      () => {},
      new AbortController().signal,
      100,
    );
    const rejected = expect(request).rejects.toThrow('timed out');
    await vi.advanceTimersByTimeAsync(100);
    await rejected;
    expect(stalled.terminate).toHaveBeenCalledOnce();
    const second = requestAnalysis(
      next as unknown as Worker,
      { ...input, fileKey: 'next' },
      [],
      () => {},
      new AbortController().signal,
      100,
    );
    stalled.reply({ type: 'result', fileKey: 'current' });
    next.reply({ type: 'result', fileKey: 'next' });
    await expect(second).resolves.toMatchObject({ fileKey: 'next' });
    await vi.advanceTimersByTimeAsync(1000);
    expect(next.terminate).not.toHaveBeenCalled();
  });
  it('clears its deadline when an outer analysis is cancelled', async () => {
    vi.useFakeTimers();
    const worker = new TestWorker(),
      controller = new AbortController();
    const request = requestAnalysis(
      worker as unknown as Worker,
      input,
      [],
      () => {},
      controller.signal,
      100,
    );
    controller.abort(new Error('Source deadline'));
    await expect(request).rejects.toThrow('Source deadline');
    await vi.advanceTimersByTimeAsync(1000);
    expect(worker.terminate).toHaveBeenCalledOnce();
  });
  it('does not post work after its source deadline already expired', async () => {
    const worker = new TestWorker(),
      controller = new AbortController();
    controller.abort(new Error('Expired'));
    await expect(
      requestAnalysis(worker as unknown as Worker, input, [], () => {}, controller.signal),
    ).rejects.toThrow('Expired');
    expect(worker.postMessage).not.toHaveBeenCalled();
  });
});
