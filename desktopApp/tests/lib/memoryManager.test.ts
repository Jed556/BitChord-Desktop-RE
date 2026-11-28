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
  IDLE_RETRIM_MS,
  IDLE_TRIM_DELAY_MS,
  SUSPEND_DELAY_MS,
  UNFOCUSED_TRIM_DELAY_MS,
  registerBackgroundTrimmer,
  startMemoryManager,
  trimMemoryForBackground,
  useWindowMemory,
} from '@/lib/memoryManager';

let hidden = false;
let focused = true;
let stopManager: (() => void) | undefined;
let app: ReturnType<typeof mount> | undefined;
let target: HTMLDivElement;
const originalTauriInternals = (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;

beforeEach(() => {
  vi.useFakeTimers();
  hidden = false;
  focused = true;
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  vi.spyOn(document, 'hasFocus').mockImplementation(() => focused);
  delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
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
  if (originalTauriInternals === undefined) {
    delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  } else {
    (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = originalTauriInternals;
  }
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
      vi.advanceTimersByTime(IDLE_TRIM_DELAY_MS - 1000);
      expect(trimmer).toHaveBeenCalledTimes(2);

      // Active user interaction keeps postponing open-idle trim while tray re-trim stays stopped.
      window.dispatchEvent(new Event('pointerdown'));
      vi.advanceTimersByTime(IDLE_TRIM_DELAY_MS - 1000);
      window.dispatchEvent(new Event('pointerdown'));
      vi.advanceTimersByTime(BACKGROUND_RETRIM_MS - (IDLE_TRIM_DELAY_MS - 1000));
      expect(trimmer).toHaveBeenCalledTimes(2);
    } finally {
      unregister();
    }
  });

  it('trims caches and invokes native reclaim when open and focused idle without suspending images', () => {
    const invokeSpy = vi.fn(() => Promise.resolve());
    (window as { __TAURI_INTERNALS__?: { invoke: typeof invokeSpy } }).__TAURI_INTERNALS__ = {
      invoke: invokeSpy,
    };
    const trimmer = vi.fn();
    const unregister = registerBackgroundTrimmer(trimmer);
    stopManager = startMemoryManager();
    app = mount(Artwork, {
      target,
      props: { url: 'https://lh3.googleusercontent.com/cover=w1200-h1200-l90-rj', size: 180 },
    });
    flushSync();

    try {
      queryClient.setQueryData(['music', 'home'], { shelves: [] });
      vi.advanceTimersByTime(IDLE_TRIM_DELAY_MS - 500);
      expect(trimmer).not.toHaveBeenCalled();
      expect(invokeSpy).not.toHaveBeenCalled();

      vi.advanceTimersByTime(500);
      flushSync();

      expect(useWindowMemory.getState()).toEqual({ hidden: false, imagesSuspended: false });
      expect(target.querySelector('img')).not.toBeNull();
      expect(trimmer).toHaveBeenCalledTimes(1);
      expect(mocks.disposeIdleModules).toHaveBeenCalledWith(0);
      expect(queryClient.getQueryData(['music', 'home'])).toBeUndefined();
      expect(invokeSpy).toHaveBeenCalledWith('desktop_trim_idle_memory', {});
    } finally {
      unregister();
    }
  });

  it('resets the focused idle timer on pointerdown, keydown, and wheel activity', () => {
    const trimmer = vi.fn();
    const unregister = registerBackgroundTrimmer(trimmer);
    stopManager = startMemoryManager();

    try {
      vi.advanceTimersByTime(IDLE_TRIM_DELAY_MS - 1000);
      window.dispatchEvent(new Event('pointerdown'));
      vi.advanceTimersByTime(IDLE_TRIM_DELAY_MS - 1000);
      expect(trimmer).not.toHaveBeenCalled();

      window.dispatchEvent(new Event('keydown'));
      vi.advanceTimersByTime(IDLE_TRIM_DELAY_MS - 1000);
      expect(trimmer).not.toHaveBeenCalled();

      window.dispatchEvent(new Event('wheel'));
      vi.advanceTimersByTime(IDLE_TRIM_DELAY_MS - 1000);
      expect(trimmer).not.toHaveBeenCalled();

      vi.advanceTimersByTime(1000);
      expect(trimmer).toHaveBeenCalledTimes(1);
    } finally {
      unregister();
    }
  });

  it('trims unfocused open windows sooner without suspending images and stops when hidden or cleaned up', () => {
    const trimmer = vi.fn();
    const unregister = registerBackgroundTrimmer(trimmer);
    stopManager = startMemoryManager();
    app = mount(Artwork, {
      target,
      props: { url: 'https://lh3.googleusercontent.com/cover=w1200-h1200-l90-rj', size: 180 },
    });
    flushSync();

    try {
      window.dispatchEvent(new CustomEvent('bitchord:window-focus', { detail: { focused: false } }));
      vi.advanceTimersByTime(UNFOCUSED_TRIM_DELAY_MS - 500);
      expect(trimmer).not.toHaveBeenCalled();

      vi.advanceTimersByTime(500);
      flushSync();
      expect(useWindowMemory.getState()).toEqual({ hidden: false, imagesSuspended: false });
      expect(target.querySelector('img')).not.toBeNull();
      expect(trimmer).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(IDLE_RETRIM_MS);
      expect(trimmer).toHaveBeenCalledTimes(2);

      // Hiding stops the open-idle timer and switches to background suspend flow.
      hidden = true;
      document.dispatchEvent(new Event('visibilitychange'));
      vi.advanceTimersByTime(SUSPEND_DELAY_MS);
      expect(trimmer).toHaveBeenCalledTimes(3);

      stopManager?.();
      stopManager = undefined;
      vi.advanceTimersByTime(IDLE_RETRIM_MS * 2);
      expect(trimmer).toHaveBeenCalledTimes(3);
    } finally {
      unregister();
    }
  });
});
