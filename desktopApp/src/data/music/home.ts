import { get } from 'svelte/store';
import { queryClient } from '@/lib/queryClient';
import { route } from '@/routes';
import { useUi } from '@/state/ui';
import type { NowPlaying } from '@/state/player';
import type { MusicItem, Shelf, Track } from './types';

export function recentTracks(tracks: Track[]): Track[] {
  const seen = new Set<string>();
  return tracks
    .filter((track) => {
      if (seen.has(track.videoId)) return false;
      seen.add(track.videoId);
      return true;
    })
    .slice(0, 20);
}

export function recentsShelf(tracks: Track[], grid = false): Shelf {
  return {
    title: 'Recents',
    strapline: null,
    seeAll: null,
    layout: grid ? 'square' : 'tracks',
    items: tracks.map((track) => ({
      ...track,
      id: track.videoId,
      kind: 'song',
      subtitle: track.artists.map((a) => a.name).join(', '),
      wide: Boolean(track.musicVideo),
    })),
  };
}

/** Share of the smaller shelf's items both must hold for one to count as a repeat of the other. */
const REPEAT_SHELF_SHARE = 0.6;

function browseKeys(shelf: Shelf): Set<string> {
  const keys = new Set<string>();
  for (const item of shelf.items) {
    if (!['song', 'video', 'episode'].includes(item.kind) && item.id) {
      keys.add(item.id);
    }
  }
  return keys;
}

/**
 * These shelves minus any that mostly repeat one already on the page, or one
 * earlier in this batch (Models.kt withoutRepeatsOf).
 *
 * YouTube serves the same new releases from FEmusic_new_releases ("Albums & singles")
 * and FEmusic_explore ("New albums & singles"), lightly reordered under a different
 * heading, so a title check alone lets both through.
 */
export function withoutRepeatsOf(shelves: Shelf[], existing: Shelf[] = []): Shelf[] {
  const shown = [...existing];
  return shelves.filter((shelf) => {
    const keys = browseKeys(shelf);
    const repeat =
      keys.size > 0 &&
      shown.some((other) => {
        const otherKeys = browseKeys(other);
        let shared = 0;
        for (const k of otherKeys) {
          if (keys.has(k)) shared++;
        }
        return (
          shared > 0 &&
          shared >= REPEAT_SHELF_SHARE * Math.min(shelf.items.length, other.items.length)
        );
      });
    if (!repeat) shown.push(shelf);
    return !repeat;
  });
}

/** These shelves without their music videos, and without any shelf that leaves empty (Models.kt withoutVideos). */
export function withoutVideos(shelves: Shelf[]): Shelf[] {
  const out: Shelf[] = [];
  for (const shelf of shelves) {
    if (shelf.layout === 'video') continue;
    const items = shelf.items.filter((item) => item.kind !== 'video' && !item.wide);
    if (items.length > 0 || shelf.items.length === 0) {
      out.push(items.length === shelf.items.length ? shelf : { ...shelf, items });
    }
  }
  return out;
}

/** Keep the core feed's order, with optional shelves appended only once and duplicates removed. */
export function mergeHomeShelves(
  core: Shelf[],
  supplements: Shelf[][],
  hasRecents: boolean,
  hideVideos = false,
): Shelf[] {
  const seen = new Set<string>();
  const combined: Shelf[] = [];
  for (const shelf of [...core, ...supplements.flat()]) {
    const title = shelf.title.trim().toLowerCase();
    if (hasRecents && /^(recents|recently played)$/.test(title)) continue;
    if (seen.has(title)) continue;
    seen.add(title);
    combined.push(shelf);
  }
  const deduplicated = withoutRepeatsOf(combined);
  return hideVideos ? withoutVideos(deduplicated) : deduplicated;
}

/**
 * Which items of one shelf get the now-playing highlight (HomeScreen.kt playingItemMatcher):
 * the item that was played by videoId first, or by title + artist credit fallback.
 */
export function playingItemMatcher(
  items: readonly MusicItem[],
  current: Pick<NowPlaying, 'videoId' | 'title' | 'artist'> | null,
): (item: MusicItem) => boolean {
  if (!current) return () => false;
  const isTrackItem = (item: MusicItem) => ['song', 'video', 'episode'].includes(item.kind);
  if (items.some((item) => isTrackItem(item) && item.id === current.videoId)) {
    return (item) => isTrackItem(item) && item.id === current.videoId;
  }
  const byName = items.find((item) => {
    if (!isTrackItem(item) || item.title !== current.title) return false;
    const credit = item.artists.map((a) => a.name).join(', ') || item.subtitle;
    return credit === current.artist;
  });
  if (!byName) return () => false;
  return (item) => item === byName;
}

// ---- Recents-only refresh optimization (MainViewModel.kt homeStale / refreshHomeRecents) ----

let homeRecentsStale = false;

function isHomeCurrentlyVisible(): boolean {
  if (typeof document !== 'undefined' && document.hidden) return false;
  return get(route).kind === 'home' && !useUi.getState().fullScreen;
}

/**
 * Refreshes only the Recents shelf on Home, never the full Home feed,
 * supplements, or Top Picks. If Home is not currently visible, defers the
 * refresh until the user returns to Home.
 */
export function scheduleHomeRecentsRefresh(): void {
  if (isHomeCurrentlyVisible()) {
    homeRecentsStale = false;
    void refreshHomeRecents();
  } else {
    homeRecentsStale = true;
  }
}

export function onHomeShown(): void {
  if (!homeRecentsStale) return;
  homeRecentsStale = false;
  void refreshHomeRecents();
}

export function refreshHomeRecents(): Promise<void> {
  return queryClient.invalidateQueries({ queryKey: ['music', 'library', 'recent'] });
}

export function isHomeRecentsStale(): boolean {
  return homeRecentsStale;
}

