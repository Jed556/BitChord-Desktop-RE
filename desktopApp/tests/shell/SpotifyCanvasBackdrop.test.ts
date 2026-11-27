import { afterEach, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { state } from '@/lib/reactivity.svelte';
import SpotifyCanvasBackdrop from '@/shell/SpotifyCanvasBackdrop.svelte';

let app: ReturnType<typeof mount> | undefined;
let target: HTMLDivElement | undefined;

afterEach(async () => {
  if (app) await unmount(app);
  app = undefined;
  target?.remove();
  target = undefined;
});

it('stays hidden while loading and fades in once the Canvas video frame is ready', () => {
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});

  const url = state('https://canvaz.scdn.co/canvas.mp4');
  const playing = state(true);
  const dimmed = state(false);
  const onReadyChange = vi.fn();

  target = document.createElement('div');
  document.body.append(target);
  app = mount(SpotifyCanvasBackdrop, {
    target,
    props: {
      get url() {
        return url.current;
      },
      get playing() {
        return playing.current;
      },
      get dimmed() {
        return dimmed.current;
      },
      onReadyChange,
    },
  });
  flushSync();

  const backdrop = target.querySelector<HTMLElement>('[data-spotify-canvas-backdrop]')!;
  const video = backdrop.querySelector('video')!;
  expect(backdrop.dataset.ready).toBeUndefined();
  expect(backdrop.classList.contains('opacity-0')).toBe(true);
  expect(backdrop.classList.contains('data-ready:opacity-100')).toBe(true);
  expect(video.src).toBe('https://canvaz.scdn.co/canvas.mp4');
  expect(video.preload).toBe('auto');
  expect(onReadyChange).toHaveBeenLastCalledWith(false);

  video.dispatchEvent(new Event('loadeddata'));
  flushSync();
  expect(backdrop.dataset.ready).toBe('true');
  expect(onReadyChange).toHaveBeenLastCalledWith(true);

  const scrim = backdrop.querySelector('div')!;
  expect(scrim.classList.contains('bg-black/45')).toBe(true);
  dimmed.current = true;
  flushSync();
  expect(scrim.classList.contains('bg-black/60')).toBe(true);

  url.current = 'https://canvaz.scdn.co/next.mp4';
  flushSync();
  expect(backdrop.dataset.ready).toBeUndefined();
  expect(onReadyChange).toHaveBeenLastCalledWith(false);

  video.dispatchEvent(new Event('playing'));
  flushSync();
  expect(backdrop.dataset.ready).toBe('true');
  expect(onReadyChange).toHaveBeenLastCalledWith(true);
});
