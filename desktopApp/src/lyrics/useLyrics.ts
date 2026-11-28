import { observe } from '@/lib/reactivity.svelte';
import { useDesktopPreferences } from '@/desktop/preferences';
import { useQuery } from '@/lib/query';
import { createStore as create } from 'zustand/vanilla';
import { usePlayer } from '@/state/player';
import { queryClient } from '@/lib/queryClient';
import { onGranted } from './http';
import { forgetLyrics, lookupLyrics, type LyricsResult, type SourceState } from './repository';
import { useLyricsSettings } from './settings';
import type { LyricsSourceId } from './sources';

/** Per track: the provider the user picked in the panel, and how each provider's search went. */
interface LyricsUi {
  picked: Record<string, LyricsSourceId>;
  states: Record<string, Partial<Record<LyricsSourceId, SourceState>>>;
  pick: (videoId: string, source: LyricsSourceId | null) => void;
}

export const useLyricsUi = create<LyricsUi>()((set) => ({
  picked: {},
  states: {},
  pick: (videoId, source) =>
    set((s) => {
      const picked = { ...s.picked };
      if (source) picked[videoId] = source;
      else delete picked[videoId];
      return { picked };
    }),
}));

// A host the extension was refused for has been allowed: ask again.
onGranted(() => {
  forgetLyrics();
  void queryClient.invalidateQueries({ queryKey: ['lyrics'] });
});

function reportState(videoId: string, source: LyricsSourceId, state: SourceState) {
  useLyricsUi.setState((s) => ({
    states: { ...s.states, [videoId]: { ...s.states[videoId], [source]: state } },
  }));
}

/** The playing track's lyrics, from the provider chain or the provider picked for it. */
export function useLyrics(options?: { enabled?: () => boolean }) {
  const prefs = observe(useDesktopPreferences),
    playerState = observe(usePlayer),
    ui = observe(useLyricsUi),
    settings = observe(useLyricsSettings);
  return useQuery<LyricsResult | null>(() => {
    const player = playerState.current,
      np = player.nowPlaying,
      only = np ? ui.current.picked[np.videoId] : undefined;
    return {
      queryKey: [
        'lyrics',
        np?.videoId,
        np?.title,
        np?.artist,
        only ?? null,
        settings.current.order.filter((id) => !settings.current.disabled.includes(id)).join(','),
        settings.current.preferSyllables,
      ],
      enabled:
        (options?.enabled ? options.enabled() : true) &&
        prefs.current.values.syncedLyrics &&
        !!np?.videoId &&
        !!np?.title,
      staleTime: Infinity,
      gcTime: 5 * 60_000,
      retry: false,
      queryFn: () => {
        const entry = player.queue[player.index];
        return lookupLyrics(
          {
            videoId: np!.videoId,
            title: np!.title,
            artist: np!.artist,
            durationMs: Math.round((entry?.track.durationSec || np!.durationSec || 0) * 1000),
            album: entry?.track.album?.name ?? null,
          },
          {
            ...(only && { only }),
            onSource: (source, status) => reportState(np!.videoId, source, status),
          },
        );
      },
    };
  });
}
