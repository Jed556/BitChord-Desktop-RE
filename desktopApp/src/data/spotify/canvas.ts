import { computed, effect, observe, state } from '@/lib/reactivity.svelte';
import { desktop } from '@/desktop/api';
import {
  preferences,
  isMeteredConnection,
  useDesktopPreferences,
  usePlatformStatus,
} from '@/desktop/preferences';
import { useQuery } from '@/lib/query';
import { createStore as create } from 'zustand/vanilla';
import { persist } from 'zustand/middleware';
import { useSpotifySignedIn } from '@/extension/useSpotifyAuth';
import { usePlayer } from '@/state/player';
import { fetchCanvas } from './api';

/** Spotify settings kept by this page: whether to show Canvas at all. */
export const useSpotifySettings = create<{ canvas: boolean; setCanvas: (on: boolean) => void }>()(
  persist((set) => ({ canvas: true, setCanvas: (canvas) => set({ canvas }) }), {
    name: 'bitchord:spotify',
    version: 1,
  }),
);

const reducedMotion =
  typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
export function useReducedMotion() {
  const reduced = state(reducedMotion?.matches ?? false);
  effect(() => {
    const change = () => (reduced.current = reducedMotion?.matches ?? false);
    change();
    reducedMotion?.addEventListener('change', change);
    return () => reducedMotion?.removeEventListener('change', change);
  });
  return computed(() => reduced.current);
}

/** Save-Data, or a cellular link where the browser says so (Network Information API, Chromium only). */
export function metered(): boolean {
  if (desktop) return !preferences().canvasOverCellular && isMeteredConnection() === true;
  const connection = (
    navigator as Navigator & { connection?: { saveData?: boolean; type?: string } }
  ).connection;
  return !!connection?.saveData || connection?.type === 'cellular';
}

/**
 * The playing track's Canvas (prompt §7.1): looked up only when it can be
 * shown  ·  signed in to Spotify, the setting on, no reduced motion, and not on
 * a metered connection  ·  and only once per track.
 */
export function useCanvas() {
  const signedIn = useSpotifySignedIn(),
    settings = observe(useSpotifySettings),
    still = useReducedMotion(),
    player = observe(usePlayer),
    prefs = observe(useDesktopPreferences),
    platform = observe(usePlatformStatus);
  const allowed = () => {
    const p = prefs.current.values;
    platform.current;
    return (
      signedIn.current &&
      settings.current.canvas &&
      p.animatedCoverArt &&
      !p.reduceAnimation &&
      !still.current &&
      !metered()
    );
  };
  const query = useQuery(() => ({
    queryKey: ['spotify', 'data', 'canvas', player.current.nowPlaying?.videoId ?? ''],
    queryFn: () => fetchCanvas(player.current.nowPlaying!),
    enabled: allowed() && !!player.current.nowPlaying?.title,
    staleTime: Infinity,
    gcTime: 30 * 60_000,
    retry: false,
  }));
  return computed(() => (allowed() && player.current.nowPlaying ? (query.data ?? null) : null));
}
