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

export const SUSPEND_DELAY_MS = 3000;
export const BACKGROUND_RETRIM_MS = 60_000;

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

/**
 * Releases transient caches and idle resources while the app window is hidden
 * or minimized, without interrupting active audio playback or auth state.
 */
export function trimMemoryForBackground(): void {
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

export function startMemoryManager(): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let retrimTimer: ReturnType<typeof setInterval> | null = null;
  let nativeHidden = false;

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

  const sync = () => {
    const hidden =
      (typeof document !== 'undefined' && document.hidden) || nativeHidden;
    if (hidden) {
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
    }
  };

  const onNativeVisibility = (event: Event) => {
    const detail = (event as CustomEvent<{ hidden?: boolean }>).detail;
    if (typeof detail?.hidden === 'boolean') {
      nativeHidden = detail.hidden;
      sync();
    }
  };

  document.addEventListener('visibilitychange', sync);
  window.addEventListener('bitchord:window-visibility', onNativeVisibility);
  sync();

  return () => {
    clearTimer();
    clearRetrimTimer();
    document.removeEventListener('visibilitychange', sync);
    window.removeEventListener('bitchord:window-visibility', onNativeVisibility);
    useWindowMemory.setState({ hidden: false, imagesSuspended: false });
  };
}
