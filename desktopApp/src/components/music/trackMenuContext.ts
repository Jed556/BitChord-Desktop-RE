import type { MusicItem } from '@/data/music/types';
import type { TopPick, TopPickMood } from '@/data/music/topPicks';

export const TRACK_MENU_CONTEXT_EVENT = 'bitchord:track-menu-context';

export interface TrackMenuPoint {
  x: number;
  y: number;
}

export type MusicMenuTarget =
  | { kind: 'item'; item: MusicItem }
  | { kind: 'top-pick'; pick: TopPick }
  | { kind: 'mood'; mood: TopPickMood; label: string };

export interface MusicMenuState {
  target: MusicMenuTarget;
  point: TrackMenuPoint;
  opener: HTMLElement | null;
}

/**
 * Open a row's TrackMenu near the cursor on right-click, falling back to the
 * 3-dots trigger for keyboard-initiated contextmenu events at (0, 0).
 */
export function openRowTrackMenu(event: MouseEvent) {
  const row = event.currentTarget as HTMLElement | null;
  const trigger = row?.querySelector<HTMLElement>('[data-track-menu-trigger]');
  if (!trigger) return;
  event.preventDefault();
  if (event.clientX !== 0 || event.clientY !== 0) {
    trigger.dispatchEvent(
      new CustomEvent<TrackMenuPoint>(TRACK_MENU_CONTEXT_EVENT, {
        detail: { x: event.clientX, y: event.clientY },
      }),
    );
  } else {
    trigger.click();
  }
}

export function contextMenuPoint(
  event: MouseEvent,
  fallbackElement?: HTMLElement | null,
): TrackMenuPoint {
  if (event.clientX !== 0 || event.clientY !== 0) {
    return { x: event.clientX, y: event.clientY };
  }
  const rect = fallbackElement?.getBoundingClientRect();
  return rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : { x: 8, y: 8 };
}

export function spotifyPlaylistItem(playlist: {
  id: string;
  name: string;
  owner?: string | null;
  imageUrl?: string | null;
}): MusicItem {
  return {
    kind: 'spotify-playlist',
    id: playlist.id,
    title: playlist.name,
    subtitle: playlist.owner ?? '',
    artists: playlist.owner ? [{ name: playlist.owner, id: null }] : [],
    album: null,
    thumbnail: playlist.imageUrl ?? null,
    wide: false,
    durationSec: null,
    explicit: false,
  };
}
