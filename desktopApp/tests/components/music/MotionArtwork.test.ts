import { afterEach, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { state } from '@/lib/reactivity.svelte';
import { useWindowMemory } from '@/lib/memoryManager';
import MotionArtwork from '@/components/music/MotionArtwork.svelte';

let app: ReturnType<typeof mount>;
let target: HTMLDivElement;
let hidden = false;
afterEach(async () => {
  if (app) await unmount(app);
  target?.remove();
  hidden = false;
  useWindowMemory.setState({ hidden: false, imagesSuspended: false });
});

it('pauses hidden artwork and resumes its existing clip without reloading or resetting it', () => {
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  const load = vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  const playing = state(true);
  target = document.createElement('div');
  document.body.append(target);
  app = mount(MotionArtwork, {
    target,
    props: {
      motion: { url: 'https://example.com/loop.mp4' },
      get playing() {
        return playing.current;
      },
    },
  });
  flushSync();
  const video = target.querySelector('video')!;
  video.currentTime = 3;
  video.dispatchEvent(new Event('loadeddata'));
  flushSync();
  play.mockClear();
  pause.mockClear();
  hidden = true;
  document.dispatchEvent(new Event('visibilitychange'));
  flushSync();
  expect(pause).toHaveBeenCalledOnce();
  expect(video.autoplay).toBe(false);
  expect(play).not.toHaveBeenCalled();
  hidden = false;
  document.dispatchEvent(new Event('visibilitychange'));
  flushSync();
  expect(play).toHaveBeenCalledOnce();
  expect(video.currentTime).toBe(3);
  expect(video.dataset.ready).toBe('true');
  expect(load).not.toHaveBeenCalled();
  playing.current = false;
  flushSync();
  play.mockClear();
  hidden = true;
  document.dispatchEvent(new Event('visibilitychange'));
  flushSync();
  hidden = false;
  document.dispatchEvent(new Event('visibilitychange'));
  flushSync();
  expect(play).not.toHaveBeenCalled();
});

it('keeps a ready looping clip loaded when metadata refreshes with the same URLs', () => {
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  const motion = state({ url: 'https://example.com/loop.mp4', fallbackUrl: null as string | null });
  target = document.createElement('div');
  document.body.append(target);
  app = mount(MotionArtwork, {
    target,
    props: {
      get motion() {
        return motion.current;
      },
    },
  });
  flushSync();
  const video = target.querySelector('video')!;
  video.dispatchEvent(new Event('loadeddata'));
  flushSync();
  expect(video.dataset.ready).toBe('true');
  video.currentTime = 3;
  for (let repeat = 0; repeat < 4; repeat++) {
    motion.current = { ...motion.current };
    flushSync();
    expect(video.dataset.ready).toBe('true');
    expect(video.currentTime).toBe(3);
  }
  expect(video.loop).toBe(true);
  expect(HTMLMediaElement.prototype.load).not.toHaveBeenCalled();

  motion.current = { ...motion.current, fallbackUrl: 'https://example.com/fallback.mp4' };
  flushSync();
  video.dispatchEvent(new Event('error'));
  flushSync();
  expect(video.src).toBe(motion.current.fallbackUrl);
  const loads = vi.mocked(HTMLMediaElement.prototype.load).mock.calls.length;
  motion.current = { ...motion.current };
  flushSync();
  expect(video.src).toBe(motion.current.fallbackUrl);
  expect(video.dataset.ready).toBe('true');
  expect(HTMLMediaElement.prototype.load).toHaveBeenCalledTimes(loads);

  motion.current = { url: 'https://example.com/next.mp4', fallbackUrl: null };
  flushSync();
  expect(video.dataset.ready).toBeUndefined();
  expect(video.src).toBe(motion.current.url);
});

it('unloads video source when window memory is suspended in tray and reloads on restore', () => {
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  const load = vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  target = document.createElement('div');
  document.body.append(target);
  app = mount(MotionArtwork, {
    target,
    props: {
      motion: { url: 'https://example.com/loop.mp4' },
      playing: true,
    },
  });
  flushSync();
  const video = target.querySelector('video')!;
  expect(video.src).toBe('https://example.com/loop.mp4');

  load.mockClear();
  useWindowMemory.setState({ hidden: true, imagesSuspended: true });
  flushSync();
  expect(video.getAttribute('src')).toBeNull();
  expect(load).toHaveBeenCalledOnce();

  useWindowMemory.setState({ hidden: false, imagesSuspended: false });
  flushSync();
  expect(video.src).toBe('https://example.com/loop.mp4');
});
