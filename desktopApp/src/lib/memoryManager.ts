import { createStore } from 'zustand/vanilla';
import { queryClient } from './queryClient';
import { clearArtworkColorCache } from './artworkColor';
import { clearMeshPaletteCache } from './meshPalette';
import { clearArtworkProxyMemoryCache } from '@/desktop/useArtworkCache';
import { autoMixVisualFeed } from '@/playback/automix/visualFeed';
import { disposeIdleModules } from '@/desktop/modules';
import { pruneSourceCaches } from '@/desktop/sources';
import { clearTranslatedLyricsCache } from '@/desktop/translatedLyrics';
import { pruneInactiveSpotifyJobs } from '@/data/spotify/queries';
import { invoke } from '@/desktop/api';

export const SUSPEND_DELAY_MS = 3000;
export const BACKGROUND_RETRIM_MS = 60_000;
export const IDLE_TRIM_DELAY_MS = 45_000;
export const UNFOCUSED_TRIM_DELAY_MS = 15_000;
export const IDLE_RETRIM_MS = 180_000;

export interface WindowMemoryState {
  hidden: boolean;
  imagesSuspended: boolean;
}

export const useWindowMemory = createStore<WindowMemoryState>(() => ({
  hidden: false,
  imagesSuspended: false,
}));

const PRESERVED_QUERY_ROOTS = new Set(['extension', 'yt-auth', 'spotify-auth']);
const backgroundTrimmers = new Set<() => void>();

/**
 * Registers a lazy module callback to run whenever background memory trimming executes.
 */
export function registerBackgroundTrimmer(trimmer: () => void): () => void {
  backgroundTrimmers.add(trimmer);
  return () => backgroundTrimmers.delete(trimmer);
}

function trimTransientCaches(): void {
  clearArtworkColorCache();
  clearMeshPaletteCache();
  clearArtworkProxyMemoryCache();
  autoMixVisualFeed.releasePreloads();
  disposeIdleModules(0);
  pruneSourceCaches();
  pruneInactiveSpotifyJobs();
  clearTranslatedLyricsCache();

  for (const trimmer of backgroundTrimmers) {
    try {
      trimmer();
    } catch {
      // Ignore individual cache trim failures so remaining trimmers still run.
    }
  }

  const cache = queryClient.getQueryCache();
  for (const query of cache.getAll()) {
    const root = query.queryKey[0];
    if (typeof root === 'string' && PRESERVED_QUERY_ROOTS.has(root)) continue;
    if (query.getObserversCount() === 0 && query.state.fetchStatus !== 'fetching') {
      cache.remove(query);
    }
  }
}

/**
 * Releases transient caches and idle resources while the app window is hidden
 * or minimized, without interrupting active audio playback or auth state.
 */
export function trimMemoryForBackground(): void {
  trimTransientCaches();
}

/**
 * Releases transient JS caches and triggers native WebView2/working-set reclaim
 * while the window remains open and idle, without suspending visible images.
 */
export function trimMemoryForIdle(): void {
  trimTransientCaches();
  if (
    typeof window !== 'undefined' &&
    Boolean((window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__)
  ) {
    void invoke('desktop_trim_idle_memory').catch(() => {});
  }
}

export function startMemoryManager(): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let retrimTimer: ReturnType<typeof setInterval> | null = null;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  let idleRetrimTimer: ReturnType<typeof setInterval> | null = null;
  let nativeHidden = false;
  let focused = typeof document === 'undefined' ? true : document.hasFocus();

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const clearRetrimTimer = () => {
    if (retrimTimer !== null) {
      clearInterval(retrimTimer);
      retrimTimer = null;
    }
  };

  const clearIdleTimers = () => {
    if (idleTimer !== null) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
    if (idleRetrimTimer !== null) {
      clearInterval(idleRetrimTimer);
      idleRetrimTimer = null;
    }
  };

  const scheduleIdleTrim = () => {
    clearIdleTimers();
    if (useWindowMemory.getState().hidden) return;
    const delay = focused ? IDLE_TRIM_DELAY_MS : UNFOCUSED_TRIM_DELAY_MS;
    idleTimer = setTimeout(() => {
      idleTimer = null;
      if (useWindowMemory.getState().hidden) return;
      trimMemoryForIdle();
      idleRetrimTimer = setInterval(() => {
        if (useWindowMemory.getState().hidden) {
          clearIdleTimers();
          return;
        }
        trimMemoryForIdle();
      }, IDLE_RETRIM_MS);
    }, delay);
  };

  const sync = () => {
    const hidden =
      (typeof document !== 'undefined' && document.hidden) || nativeHidden;
    if (hidden) {
      clearIdleTimers();
      if (!useWindowMemory.getState().hidden) {
        useWindowMemory.setState({ hidden: true, imagesSuspended: false });
      }
      if (timer === null && !useWindowMemory.getState().imagesSuspended) {
        timer = setTimeout(() => {
          timer = null;
          if (!useWindowMemory.getState().hidden) return;
          useWindowMemory.setState({ hidden: true, imagesSuspended: true });
          trimMemoryForBackground();
          clearRetrimTimer();
          retrimTimer = setInterval(() => {
            if (!useWindowMemory.getState().imagesSuspended) {
              clearRetrimTimer();
              return;
            }
            trimMemoryForBackground();
          }, BACKGROUND_RETRIM_MS);
        }, SUSPEND_DELAY_MS);
      }
    } else {
      clearTimer();
      clearRetrimTimer();
      const current = useWindowMemory.getState();
      if (current.hidden || current.imagesSuspended) {
        useWindowMemory.setState({ hidden: false, imagesSuspended: false });
      }
      scheduleIdleTrim();
    }
  };

  const onNativeVisibility = (event: Event) => {
    const detail = (event as CustomEvent<{ hidden?: boolean }>).detail;
    if (typeof detail?.hidden === 'boolean') {
      nativeHidden = detail.hidden;
      sync();
    }
  };

  const onWindowFocus = (event: Event) => {
    const detail = (event as CustomEvent<{ focused?: boolean }>).detail;
    if (typeof detail?.focused === 'boolean') {
      focused = detail.focused;
      if (!useWindowMemory.getState().hidden) {
        scheduleIdleTrim();
      }
    }
  };

  const onUserActivity = () => {
    if (!useWindowMemory.getState().hidden) {
      scheduleIdleTrim();
    }
  };

  document.addEventListener('visibilitychange', sync);
  window.addEventListener('bitchord:window-visibility', onNativeVisibility);
  window.addEventListener('bitchord:window-focus', onWindowFocus);
  window.addEventListener('pointerdown', onUserActivity, { passive: true });
  window.addEventListener('keydown', onUserActivity, { passive: true });
  window.addEventListener('wheel', onUserActivity, { passive: true });
  sync();

  return () => {
    clearTimer();
    clearRetrimTimer();
    clearIdleTimers();
    document.removeEventListener('visibilitychange', sync);
    window.removeEventListener('bitchord:window-visibility', onNativeVisibility);
    window.removeEventListener('bitchord:window-focus', onWindowFocus);
    window.removeEventListener('pointerdown', onUserActivity);
    window.removeEventListener('keydown', onUserActivity);
    window.removeEventListener('wheel', onUserActivity);
    useWindowMemory.setState({ hidden: false, imagesSuspended: false });
  };
}
