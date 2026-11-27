import { desktop, readStore, writeStore } from '@/desktop/api';
import type { AlbumRef, ArtistRef, Track } from '@/data/music/types';
import type { QueueEntry, QueueSource, QueueSourceType, QueueTier } from '@/playback/queue/timeline';

export const SESSION_KEY = 'bitchord:player-session';

/** Bounded cold-start window around the current track (matching mobile's LastPlayed window). */
const MAX_HISTORY_ENTRIES = 25;
const MAX_UPCOMING_ENTRIES = 100;

const VALID_TIERS = new Set<QueueTier>(['context', 'user', 'autoplay']);
const VALID_SOURCE_TYPES = new Set<QueueSourceType>([
  'album',
  'playlist',
  'artist',
  'library',
  'search',
  'home',
  'radio',
  'queue',
  'other',
]);

export interface SavedPlaybackSession {
  version: 1;
  queue: QueueEntry[];
  index: number;
  positionSec: number;
  durationSec?: number;
  canonicalOrder?: string[];
  savedAt: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function sanitizeArtists(raw: unknown): ArtistRef[] {
  if (!Array.isArray(raw)) return [];
  const artists: ArtistRef[] = [];
  for (const item of raw) {
    if (!isRecord(item) || typeof item.name !== 'string') continue;
    artists.push({
      name: item.name,
      id: typeof item.id === 'string' ? item.id : null,
    });
  }
  return artists;
}

function sanitizeAlbum(raw: unknown): AlbumRef | null {
  if (!isRecord(raw) || typeof raw.name !== 'string') return null;
  return {
    name: raw.name,
    id: typeof raw.id === 'string' ? raw.id : null,
  };
}

function sanitizeTrack(raw: unknown): Track | null {
  if (!isRecord(raw) || typeof raw.videoId !== 'string' || !raw.videoId) return null;
  if (typeof raw.title !== 'string') return null;
  const track: Track = {
    videoId: raw.videoId,
    title: raw.title,
    artists: sanitizeArtists(raw.artists),
    album: sanitizeAlbum(raw.album),
    durationSec:
      typeof raw.durationSec === 'number' && Number.isFinite(raw.durationSec) && raw.durationSec > 0
        ? raw.durationSec
        : null,
    explicit: Boolean(raw.explicit),
    thumbnail: typeof raw.thumbnail === 'string' ? raw.thumbnail : null,
    index: typeof raw.index === 'number' && Number.isFinite(raw.index) ? raw.index : null,
    plays: typeof raw.plays === 'string' ? raw.plays : null,
  };
  if (typeof raw.musicVideo === 'boolean') track.musicVideo = raw.musicVideo;
  if (typeof raw.loudnessDb === 'number' && Number.isFinite(raw.loudnessDb)) {
    track.loudnessDb = raw.loudnessDb;
  } else if (raw.loudnessDb === null) {
    track.loudnessDb = null;
  }
  if (typeof raw.setVideoId === 'string' || raw.setVideoId === null) {
    track.setVideoId = raw.setVideoId;
  }
  if (raw.unavailable === 'matching' || raw.unavailable === 'missing') {
    track.unavailable = raw.unavailable;
  }
  return track;
}

function sanitizeSource(raw: unknown): QueueSource | null {
  if (!isRecord(raw) || typeof raw.title !== 'string') return null;
  const type = VALID_SOURCE_TYPES.has(raw.type as QueueSourceType)
    ? (raw.type as QueueSourceType)
    : 'other';
  const source: QueueSource = { title: raw.title, type };
  if (typeof raw.id === 'string' || raw.id === null) source.id = raw.id;
  return source;
}

function sanitizeEntry(raw: unknown): QueueEntry | null {
  if (!isRecord(raw) || typeof raw.entryId !== 'string' || !raw.entryId) return null;
  if (!VALID_TIERS.has(raw.tier as QueueTier)) return null;
  const track = sanitizeTrack(raw.track);
  if (!track) return null;
  const entry: QueueEntry = {
    entryId: raw.entryId,
    track,
    tier: raw.tier as QueueTier,
    source: sanitizeSource(raw.source),
  };
  if (raw.versionOverride === 'audio' || raw.versionOverride === 'video') {
    entry.versionOverride = raw.versionOverride;
  }
  return entry;
}

export function parsePlaybackSession(raw: unknown): SavedPlaybackSession | null {
  if (!isRecord(raw) || !Array.isArray(raw.queue)) return null;
  const savedAt =
    typeof raw.savedAt === 'number' && Number.isFinite(raw.savedAt) && raw.savedAt >= 0
      ? raw.savedAt
      : 0;
  if (raw.queue.length === 0) {
    return { version: 1, queue: [], index: -1, positionSec: 0, savedAt };
  }
  const rawIndex =
    typeof raw.index === 'number' && Number.isInteger(raw.index) ? raw.index : -1;
  if (rawIndex < 0 || rawIndex >= raw.queue.length) return null;

  const queue: QueueEntry[] = [];
  let index = -1;
  for (let i = 0; i < raw.queue.length; i++) {
    const entry = sanitizeEntry(raw.queue[i]);
    if (!entry) {
      if (i === rawIndex) return null;
      continue;
    }
    if (i === rawIndex) index = queue.length;
    queue.push(entry);
  }
  if (index < 0 || index >= queue.length) return null;

  const rawDuration =
    typeof raw.durationSec === 'number' && Number.isFinite(raw.durationSec) && raw.durationSec > 0
      ? raw.durationSec
      : undefined;
  const durationSec = rawDuration ?? queue[index]!.track.durationSec ?? undefined;

  let positionSec =
    typeof raw.positionSec === 'number' && Number.isFinite(raw.positionSec) && raw.positionSec > 0
      ? raw.positionSec
      : 0;
  if (durationSec && positionSec > durationSec) positionSec = durationSec;

  const validIds = new Set(queue.map((e) => e.entryId));
  const canonicalOrder = Array.isArray(raw.canonicalOrder)
    ? raw.canonicalOrder.filter(
        (id): id is string => typeof id === 'string' && validIds.has(id),
      )
    : undefined;

  return {
    version: 1,
    queue,
    index,
    positionSec,
    ...(durationSec ? { durationSec } : {}),
    ...(canonicalOrder && canonicalOrder.length ? { canonicalOrder } : {}),
    savedAt,
  };
}

export function hasRestorableTrack(
  session: SavedPlaybackSession | null,
): session is SavedPlaybackSession {
  return Boolean(
    session && session.queue.length > 0 && session.index >= 0 && session.index < session.queue.length,
  );
}

export function buildPlaybackSession(params: {
  queue: readonly QueueEntry[];
  index: number;
  positionSec: number;
  durationSec?: number | null;
  canonical?: ReadonlyMap<string, number> | null;
  now?: number;
}): SavedPlaybackSession {
  const savedAt = params.now ?? Date.now();
  const { queue, index } = params;
  if (!queue.length || index < 0 || index >= queue.length) {
    return { version: 1, queue: [], index: -1, positionSec: 0, savedAt };
  }
  const start = Math.max(0, index - MAX_HISTORY_ENTRIES);
  const end = Math.min(queue.length, index + 1 + MAX_UPCOMING_ENTRIES);
  const windowed = queue.slice(start, end);
  const windowedIndex = index - start;
  const current = windowed[windowedIndex]!;

  const durationSec =
    typeof params.durationSec === 'number' &&
    Number.isFinite(params.durationSec) &&
    params.durationSec > 0
      ? params.durationSec
      : current.track.durationSec && current.track.durationSec > 0
        ? current.track.durationSec
        : undefined;

  let clampedPos =
    typeof params.positionSec === 'number' &&
    Number.isFinite(params.positionSec) &&
    params.positionSec > 0
      ? params.positionSec
      : 0;
  if (durationSec && clampedPos > durationSec) clampedPos = durationSec;
  const positionSec = Math.round(clampedPos * 100) / 100;

  let canonicalOrder: string[] | undefined;
  if (params.canonical && params.canonical.size > 0) {
    canonicalOrder = [...windowed]
      .sort(
        (a, b) =>
          (params.canonical!.get(a.entryId) ?? Number.MAX_SAFE_INTEGER) -
          (params.canonical!.get(b.entryId) ?? Number.MAX_SAFE_INTEGER),
      )
      .map((entry) => entry.entryId);
  }

  return {
    version: 1,
    queue: windowed,
    index: windowedIndex,
    positionSec,
    ...(durationSec ? { durationSec } : {}),
    ...(canonicalOrder ? { canonicalOrder } : {}),
    savedAt,
  };
}

export function sessionFingerprint(session: SavedPlaybackSession): string {
  return JSON.stringify({
    queue: session.queue,
    index: session.index,
    positionSec: session.positionSec,
    durationSec: session.durationSec ?? null,
    canonicalOrder: session.canonicalOrder ?? null,
  });
}

export function readLocalPlaybackSession(): SavedPlaybackSession | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    return parsePlaybackSession(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function writeLocalPlaybackSession(
  session: SavedPlaybackSession,
  serialized = JSON.stringify(session),
): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(SESSION_KEY, serialized);
  } catch {
    // Ignore storage quota / privacy mode errors so playback never breaks.
  }
}

let nativeSaving = Promise.resolve();

export function writeNativePlaybackSession(session: SavedPlaybackSession): Promise<void> {
  if (!desktop) return Promise.resolve();
  const task = nativeSaving
    .catch(() => {})
    .then(() => writeStore('playback', session))
    .catch(() => {});
  nativeSaving = task;
  return task;
}

/**
 * Hydrates localStorage with the native desktop playback snapshot before player
 * stores initialize, keeping whichever snapshot was written more recently.
 */
export async function initializePlaybackSessionStorage(): Promise<void> {
  if (!desktop) return;
  const local = readLocalPlaybackSession();
  let native: SavedPlaybackSession | null = null;
  try {
    native = parsePlaybackSession(await readStore<unknown>('playback'));
  } catch {
    return;
  }
  if (native && (!local || native.savedAt > local.savedAt)) {
    writeLocalPlaybackSession(native);
  } else if (local && (!native || local.savedAt > native.savedAt)) {
    void writeNativePlaybackSession(local);
  }
}
