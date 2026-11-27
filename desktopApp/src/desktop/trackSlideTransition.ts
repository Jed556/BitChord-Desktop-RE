import type { Track } from '@/data/music/types';
import { sizedArtwork } from '@/lib/artwork';
import type { QueueEntry } from '@/playback/queue/timeline';
import type { RepeatMode, TrackTransitionKind } from '@/state/player';

export const SWIPE_THRESHOLD_PX = 72;
export const SONG_INFO_SLIDE_MS = 280;
export const ARTWORK_SLIDE_MS = 320;
export const CANCEL_SLIDE_MS = 220;
export const ARTWORK_DRAG_DAMPING = 0.55;
export const ARTWORK_RUBBERBAND_DAMPING = 0.22;

export interface TrackSlideItem {
  key: string;
  videoId: string;
  title: string;
  artist: string;
  explicit: boolean;
  album: Track['album'];
  artists: Track['artists'];
  artworkUrl: string | null;
}

const entryIdentity = (entry: QueueEntry): string => entry.entryId || entry.track.videoId;

/** Builds a frozen UI snapshot for an outgoing or swiped-in neighbor slide layer. */
export function queueEntryToSlideItem(entry: QueueEntry): TrackSlideItem {
  const { track } = entry;
  return {
    key: entryIdentity(entry),
    videoId: track.videoId,
    title: track.title,
    artist: track.artists.map((a) => a.name).join(', '),
    explicit: track.explicit,
    album: track.album ?? null,
    artists: track.artists ?? [],
    artworkUrl: track.thumbnail ? sizedArtwork(track.thumbnail, 540, 1) : null,
  };
}

/**
 * Resolves the neighboring queue occurrence for interactive horizontal drag previews,
 * respecting repeat-all wrapping and the 10-second Previous restart threshold.
 */
export function trackSlideNeighbor(
  queue: readonly QueueEntry[],
  index: number,
  repeat: RepeatMode,
  next: boolean,
  canGoPrevious = true,
): QueueEntry | null {
  if (index < 0 || index >= queue.length) return null;
  if (!next && !canGoPrevious) return null;

  const neighborIndex = next
    ? index + 1 < queue.length
      ? index + 1
      : repeat === 'all' && queue.length > 1
        ? 0
        : -1
    : index > 0
      ? index - 1
      : repeat === 'all' && queue.length > 1
        ? queue.length - 1
        : -1;

  if (neighborIndex < 0) return null;
  const current = queue[index];
  const neighbor = queue[neighborIndex];
  if (!current || !neighbor) return null;
  if (entryIdentity(neighbor) === entryIdentity(current)) return null;
  return neighbor;
}

/** Determines whether a track transition should slide forward (+1), backward (-1), or stay still (0). */
export function resolveSlideDirection(input: {
  prevKey: string | null;
  nextKey: string;
  prevIndex: number;
  nextIndex: number;
  transitionKind: TrackTransitionKind;
  transitionChanged: boolean;
  isAutoMixPair: boolean;
}): -1 | 0 | 1 {
  const { prevKey, nextKey, prevIndex, nextIndex, transitionKind, transitionChanged, isAutoMixPair } =
    input;
  if (!prevKey || prevKey === nextKey || isAutoMixPair) return 0;
  if (transitionChanged) {
    if (transitionKind === 'next') return 1;
    if (transitionKind === 'previous') return -1;
    return 0;
  }
  if (nextIndex > prevIndex) return 1;
  if (nextIndex < prevIndex) return -1;
  return 0;
}
