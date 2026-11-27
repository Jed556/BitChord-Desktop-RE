import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { alignSourceHandoff } from '@/playback/sourceHandoff';

function audio({ sec = 0, paused = false, ready = 3 } = {}) {
  const element = document.createElement('audio');
  const state = { sec, paused, ready, seeking: false };
  Object.defineProperties(element, {
    currentTime: {
      get: () => state.sec,
      set: (sec: number) => {
        state.sec = sec;
      },
    },
    duration: { get: () => 180 },
    paused: { get: () => state.paused },
    readyState: { get: () => state.ready },
    seeking: { get: () => state.seeking },
  });
  element.play = vi.fn(async () => {
    state.paused = false;
  });
  element.pause = vi.fn(() => {
    state.paused = true;
  });
  return { element, state };
}

beforeEach(() => vi.stubGlobal('HTMLMediaElement', { HAVE_FUTURE_DATA: 3 }));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('source handoff alignment', () => {
  it('buffers ahead and waits for the live clock when a remote seek takes time', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const from = document.createElement('audio');
    const to = document.createElement('audio');
    let position = 0,
      playingAt = 0,
      paused = true,
      ready = 1,
      seeking = false;
    const now = () => performance.now() / 1000;
    Object.defineProperties(from, {
      currentTime: { get: () => 40 + now() },
      paused: { get: () => false },
    });
    Object.defineProperties(to, {
      currentTime: {
        get: () => position + (paused ? 0 : now() - playingAt),
        set: (value: number) => {
          position = value;
          playingAt = now();
          ready = 1;
          seeking = true;
          setTimeout(() => {
            ready = 3;
            seeking = false;
            to.dispatchEvent(new Event('canplay'));
          }, 200);
        },
      },
      duration: { get: () => 180 },
      paused: { get: () => paused },
      readyState: { get: () => ready },
      seeking: { get: () => seeking },
    });
    to.play = vi.fn(async () => {
      playingAt = now();
      paused = false;
    });
    to.pause = vi.fn(() => {
      position = to.currentTime;
      paused = true;
    });
    const handoff = alignSourceHandoff(from, to, 0, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(1000);
    await handoff;
    expect(Math.abs(to.currentTime - from.currentTime)).toBeLessThan(0.05);
    expect(to.pause).toHaveBeenCalled();
    expect(to.play).toHaveBeenCalledTimes(2);
  });

  it('waits for buffered audio and catches up to playback that advanced during a seek', async () => {
    const from = audio({ sec: 40 });
    const to = audio({ ready: 1 });
    from.element.playbackRate = 1.5;
    const handoff = alignSourceHandoff(from.element, to.element, 2, new AbortController().signal);
    expect(to.element.currentTime).toBe(42);
    expect(to.element.play).not.toHaveBeenCalled();
    from.state.sec = 45;
    to.state.ready = 3;
    to.element.dispatchEvent(new Event('canplay'));
    await handoff;
    expect(to.element.currentTime).toBe(47);
    expect(to.element.playbackRate).toBe(1.5);
  });

  it('keeps a paused song paused through an upgrade', async () => {
    const from = audio({ sec: 40, paused: true });
    const to = audio({ paused: true });
    await alignSourceHandoff(from.element, to.element, 0, new AbortController().signal);
    expect(to.element.currentTime).toBe(40);
    expect(to.element.play).not.toHaveBeenCalled();
    expect(to.element.paused).toBe(true);
  });

  it('does not accept buffered data from before an unfinished seek', async () => {
    const from = audio({ sec: 40 });
    const to = audio();
    to.state.seeking = true;
    const handoff = alignSourceHandoff(from.element, to.element, 0, new AbortController().signal);
    to.element.dispatchEvent(new Event('canplay'));
    await Promise.resolve();
    expect(to.element.play).not.toHaveBeenCalled();
    to.state.seeking = false;
    to.element.dispatchEvent(new Event('seeked'));
    await handoff;
    expect(to.element.play).toHaveBeenCalledOnce();
  });

  it('cancels a readiness wait without starting the replacement', async () => {
    const from = audio({ sec: 40 });
    const to = audio({ ready: 1 });
    const controller = new AbortController();
    const handoff = alignSourceHandoff(from.element, to.element, 0, controller.signal);
    controller.abort();
    await expect(handoff).rejects.toMatchObject({ name: 'AbortError' });
    to.state.ready = 3;
    to.element.dispatchEvent(new Event('canplay'));
    expect(to.element.play).not.toHaveBeenCalled();
  });

  it('times out an unusable source while leaving the original alone', async () => {
    vi.useFakeTimers();
    const from = audio({ sec: 40 });
    const to = audio({ ready: 1 });
    const handoff = alignSourceHandoff(from.element, to.element, 0, new AbortController().signal);
    const failure = expect(handoff).rejects.toThrow('did not become ready');
    await vi.advanceTimersByTimeAsync(15_000);
    await failure;
    expect(from.element.pause).not.toHaveBeenCalled();
    expect(to.element.play).not.toHaveBeenCalled();
  });
});
