import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';

const mocks = vi.hoisted(() => ({
  disposeIdleModules: vi.fn(),
  pruneSourceCaches: vi.fn(),
  pruneInactiveSpotifyJobs: vi.fn(),
  clearTranslatedLyricsCache: vi.fn(),
  releasePreloads: vi.fn(),
}));

vi.mock('@/desktop/modules', () => ({
  disposeIdleModules: mocks.disposeIdleModules,
}));
vi.mock('@/desktop/sources', () => ({
  pruneSourceCaches: mocks.pruneSourceCaches,
}));
vi.mock('@/data/spotify/queries', () => ({
  pruneInactiveSpotifyJobs: mocks.pruneInactiveSpotifyJobs,
}));
vi.mock('@/desktop/translatedLyrics', () => ({
  clearTranslatedLyricsCache: mocks.clearTranslatedLyricsCache,
}));
vi.mock('@/playback/automix/visualFeed', () => ({
  autoMixVisualFeed: { releasePreloads: mocks.releasePreloads },
}));

import Artwork from '@/components/music/Artwork.svelte';
import { queryClient } from '@/lib/queryClient';
import {
  BACKGROUND_RETRIM_MS,
  SUSPEND_DELAY_MS,
  registerBackgroundTrimmer,
  startMemoryManager,
  trimMemoryForBackground,
  useWindowMemory,
} from '@/lib/memoryManager';

let hidden = false;
let stopManager: (() => void) | undefined;
let app: ReturnType<typeof mount> | undefined;
let target: HTMLDivElement;

beforeEach(() => {
  vi.useFakeTimers();
  hidden = false;
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  target = document.createElement('div');
  document.body.append(target);
  queryClient.clear();
  vi.clearAllMocks();
});

afterEach(async () => {
  if (app) await unmount(app);
  app = undefined;
  stopManager?.();
  stopManager = undefined;
  target.remove();
  queryClient.clear();
  useWindowMemory.setState({ hidden: false, imagesSuspended: false });
  vi.useRealTimers();
});

describe('background memory manager', () => {
  it('waits for the grace delay before suspending Artwork images and trimming caches, then restores on focus', () => {
    stopManager = startMemoryManager();
    app = mount(Artwork, {
      target,
      props: { url: 'https://lh3.googleusercontent.com/cover=w1200-h1200-l90-rj', size: 180 },
    });
    flushSync();

    const initialImg = target.querySelector('img');
    expect(initialImg).not.toBeNull();
    expect(target.querySelector('.artwork')).not.toBeNull();

    // Brief hide (< SUSPEND_DELAY_MS) must not unload images or trim caches.
    window.dispatchEvent(new CustomEvent('bitchord:window-visibility', { detail: { hidden: true } }));
    vi.advanceTimersByTime(SUSPEND_DELAY_MS - 500);
    flushSync();
    expect(useWindowMemory.getState()).toEqual({ hidden: true, imagesSuspended: false });
    expect(target.querySelector('img')).toBe(initialImg);

    window.dispatchEvent(
      new CustomEvent('bitchord:window-visibility', { detail: { hidden: false } }),
    );
    vi.advanceTimersByTime(SUSPEND_DELAY_MS);
    flushSync();
    expect(useWindowMemory.getState()).toEqual({ hidden: false, imagesSuspended: false });
    expect(mocks.disposeIdleModules).not.toHaveBeenCalled();

    // Sustained minimize suspends Artwork <img> while preserving its container and trims caches.
    hidden = true;
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(SUSPEND_DELAY_MS);
    flushSync();

    expect(useWindowMemory.getState()).toEqual({ hidden: true, imagesSuspended: true });
    expect(target.querySelector('.artwork')).not.toBeNull();
    expect(target.querySelector('img')).toBeNull();
    expect(mocks.disposeIdleModules).toHaveBeenCalledWith(0);
    expect(mocks.pruneSourceCaches).toHaveBeenCalledOnce();
    expect(mocks.pruneInactiveSpotifyJobs).toHaveBeenCalledOnce();
    expect(mocks.clearTranslatedLyricsCache).toHaveBeenCalledOnce();
    expect(mocks.releasePreloads).toHaveBeenCalledOnce();

    // Restoring visibility immediately remounts the Artwork <img>.
    hidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
    flushSync();
    expect(useWindowMemory.getState()).toEqual({ hidden: false, imagesSuspended: false });
    expect(target.querySelector('img')).not.toBeNull();
  });

  it('evicts unobserved browse queries while preserving auth/extension queries', () => {
    queryClient.setQueryData(['music', 'home'], { shelves: [] });
    queryClient.setQueryData(['extension'], { state: 'present' });
    queryClient.setQueryData(['yt-auth'], { signedIn: true });

    trimMemoryForBackground();

    expect(queryClient.getQueryData(['music', 'home'])).toBeUndefined();
    expect(queryClient.getQueryData(['extension'])).toEqual({ state: 'present' });
    expect(queryClient.getQueryData(['yt-auth'])).toEqual({ signedIn: true });
  });

  it('invokes registered trimmers on suspend, re-trims periodically in tray, and stops on restore', () => {
    const trimmer = vi.fn();
    const unregister = registerBackgroundTrimmer(trimmer);
    stopManager = startMemoryManager();
    try {
      hidden = true;
      document.dispatchEvent(new Event('visibilitychange'));
      vi.advanceTimersByTime(SUSPEND_DELAY_MS);
      expect(trimmer).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(BACKGROUND_RETRIM_MS);
      expect(trimmer).toHaveBeenCalledTimes(2);

      hidden = false;
      document.dispatchEvent(new Event('visibilitychange'));
      vi.advanceTimersByTime(BACKGROUND_RETRIM_MS * 2);
      expect(trimmer).toHaveBeenCalledTimes(2);
    } finally {
      unregister();
    }
  });
});
