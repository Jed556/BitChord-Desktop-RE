import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { state } from '@/lib/reactivity.svelte';
import { cancelArtworkFlight, flyArtworkClose, flyArtworkOpen } from '@/desktop/artworkFlight';
import { dragArtwork, settleArtworkDrag } from '@/desktop/artworkFlight';
import { getVideoElement, useVideo } from '@/state/video';
import PlayerArtworkSurface from '@/components/music/PlayerArtworkSurface.svelte';

const motion = state<{ url: string } | null>(null);
const playing = state(true);
const videoReady = state(false);
const requestVideo = state(false);
const apps: ReturnType<typeof mount>[] = [];
let root: HTMLDivElement;
let finish: (() => void)[];

beforeEach(() => {
  root = document.createElement('div');
  document.body.append(root);
  motion.current = { url: 'https://example.com/cover.mp4' };
  playing.current = true;
  videoReady.current = false;
  requestVideo.current = false;
  finish = [];
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callback(0);
    return 1;
  });
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.stubGlobal('Animation', class {});
  Object.defineProperty(HTMLElement.prototype, 'animate', {
    configurable: true,
    value: vi.fn(() => ({
      finished: new Promise<void>((resolve) => finish.push(resolve)),
      cancel: vi.fn(),
    })),
  });
});

afterEach(async () => {
  cancelArtworkFlight();
  for (const app of apps.reverse()) await unmount(app);
  apps.length = 0;
  root.remove();
  delete (HTMLElement.prototype as Partial<HTMLElement>).animate;
  vi.unstubAllGlobals();
});

function surface(kind: 'mini' | 'expanded') {
  const target = document.createElement('div');
  target.dataset.playerArtwork = kind;
  root.append(target);
  vi.spyOn(target, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: 400,
    bottom: 400,
    width: kind === 'mini' ? 44 : 400,
    height: kind === 'mini' ? 44 : 400,
    toJSON: () => ({}),
  });
  const app = mount(PlayerArtworkSurface, {
    target,
    props:
      kind === 'mini'
        ? {
            source: true,
            get video() {
              return videoReady.current;
            },
            get requestVideo() {
              return requestVideo.current;
            },
            get motion() {
              return motion.current;
            },
            get playing() {
              return playing.current;
            },
          }
        : { priority: 1 },
  });
  apps.push(app);
  flushSync();
  return { target, app };
}

it('keeps the same playing frame in the pill, both flights, and expanded view', async () => {
  const mini = surface('mini');
  const video = mini.target.querySelector('video')!;
  video.currentTime = 6.25;
  video.dispatchEvent(new Event('playing'));
  flushSync();
  const expanded = surface('expanded');
  expect(expanded.target.querySelector('video')).toBe(video);
  expect(document.querySelectorAll('video')).toHaveLength(1);

  const opening = flyArtworkOpen(root);
  await Promise.resolve();
  expect(document.querySelector('.desktop-artwork-flight video')).toBe(video);
  expect(video.currentTime).toBe(6.25);
  expect(video.dataset.ready).toBe('true');
  finish.splice(0).forEach((resolve) => resolve());
  await opening;
  expect(expanded.target.querySelector('video')).toBe(video);

  const closing = flyArtworkClose(root);
  expect(document.querySelector('.desktop-artwork-flight video')).toBe(video);
  finish.splice(0).forEach((resolve) => resolve());
  await closing;
  await unmount(expanded.app);
  apps.pop();
  expect(mini.target.querySelector('video')).toBe(video);
  expect(video.currentTime).toBe(6.25);
  expect(HTMLMediaElement.prototype.load).not.toHaveBeenCalled();
  expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(1);
});

it('updates playback and artwork while expanded and returns it safely after cancellation', async () => {
  const mini = surface('mini');
  const expanded = surface('expanded');
  const video = expanded.target.querySelector('video')!;
  playing.current = false;
  flushSync();
  expect(HTMLMediaElement.prototype.pause).toHaveBeenCalled();
  video.dispatchEvent(new Event('loadeddata'));
  flushSync();
  expect(video.dataset.ready).toBe('true');

  motion.current = { url: 'https://example.com/next.mp4' };
  flushSync();
  expect(video.src).toBe(motion.current.url);
  expect(video.dataset.ready).toBeUndefined();
  const opening = flyArtworkOpen(root);
  await Promise.resolve();
  cancelArtworkFlight();
  expect(expanded.target.querySelector('video')).toBe(video);
  finish.splice(0).forEach((resolve) => resolve());
  await opening;

  motion.current = null;
  flushSync();
  expect(root.querySelector('video')).toBeNull();
  motion.current = { url: 'https://example.com/restored.mp4' };
  flushSync();
  expect(expanded.target.querySelector('video')?.src).toBe(motion.current.url);
  await unmount(expanded.app);
  apps.pop();
  expect(mini.target.querySelector('video')?.src).toBe(motion.current.url);
});

it('carries the same music video through full screen, opening, dragging, settling, and closing', async () => {
  motion.current = null;
  requestVideo.current = videoReady.current = true;
  const mini = surface('mini');
  const video = getVideoElement();
  video.currentTime = 28.5;
  const expanded = surface('expanded');
  expect(expanded.target.querySelector('video')).toBe(video);
  expect(useVideo.getState().surfaces).toBe(1);

  const opening = flyArtworkOpen(root, { video: true });
  await Promise.resolve();
  expect(document.querySelector('.desktop-artwork-flight video')).toBe(video);
  finish.splice(0).forEach((resolve) => resolve());
  await opening;
  expect(expanded.target.querySelector('video')).toBe(video);

  dragArtwork(root, 100, { video: true });
  expect(document.querySelector('.desktop-artwork-flight video')).toBe(video);
  const settling = settleArtworkDrag(root);
  finish.splice(0).forEach((resolve) => resolve());
  await settling;
  expect(expanded.target.querySelector('video')).toBe(video);

  const closing = flyArtworkClose(root, { video: true });
  expect(document.querySelector('.desktop-artwork-flight video')).toBe(video);
  finish.splice(0).forEach((resolve) => resolve());
  await closing;
  await unmount(expanded.app);
  apps.pop();
  expect(mini.target.querySelector('video')).toBe(video);
  expect(video.currentTime).toBe(28.5);
  expect(useVideo.getState().surfaces).toBe(1);
  expect(HTMLMediaElement.prototype.load).not.toHaveBeenCalled();
  expect(HTMLMediaElement.prototype.pause).not.toHaveBeenCalled();
});

it('reveals a music video that becomes ready during flight without replacing its surface', async () => {
  motion.current = null;
  requestVideo.current = true;
  const mini = surface('mini');
  const video = getVideoElement();
  expect(video.parentElement?.classList.contains('opacity-0')).toBe(true);
  const expanded = surface('expanded');
  const opening = flyArtworkOpen(root);
  await Promise.resolve();
  expect(document.querySelector('.desktop-artwork-flight video')).toBe(video);
  videoReady.current = true;
  flushSync();
  expect(video.parentElement?.classList.contains('opacity-0')).toBe(false);
  expect(document.querySelector('.desktop-artwork-flight video')).toBe(video);
  expect(useVideo.getState().surfaces).toBe(1);
  finish.splice(0).forEach((resolve) => resolve());
  await opening;
  expect(expanded.target.querySelector('video')).toBe(video);
  await unmount(expanded.app);
  apps.pop();
  expect(mini.target.querySelector('video')).toBe(video);
});
