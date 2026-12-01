import { createStore as create } from 'zustand/vanilla';

const KEY = 'bitchord:pinned-playlists';

export type PinnablePlaylistKind = 'playlist' | 'spotify-playlist';

function normalizePlaylistId(kind: PinnablePlaylistKind, id: string): string {
  return kind === 'playlist' ? id.replace(/^VL/, '') : id;
}

export function playlistPinKey(kind: PinnablePlaylistKind, id: string): string {
  return `${kind}:${normalizePlaylistId(kind, id)}`;
}

function normalizePinKey(rawKey: string): string {
  if (rawKey.startsWith('playlist:')) {
    return playlistPinKey('playlist', rawKey.slice('playlist:'.length));
  }
  return rawKey;
}

function loadPinned(): string[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const result: string[] = [];
    for (const item of parsed) {
      if (typeof item === 'string' && item.length > 0) {
        const key = normalizePinKey(item);
        if (!seen.has(key)) {
          seen.add(key);
          result.push(key);
        }
      }
    }
    return result;
  } catch {
    return [];
  }
}

function savePinned(pinned: string[]) {
  if (typeof localStorage === 'undefined') return;
  try {
    if (pinned.length === 0) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, JSON.stringify(pinned));
  } catch {}
}

interface PinnedPlaylistsState {
  pinned: string[];
  isPinned: (kind: PinnablePlaylistKind, id: string) => boolean;
  pin: (kind: PinnablePlaylistKind, id: string) => void;
  unpin: (kind: PinnablePlaylistKind, id: string) => void;
  togglePin: (kind: PinnablePlaylistKind, id: string) => void;
}

/** Persisted order of pinned sidebar playlists (`${kind}:${id}`). */
export const usePinnedPlaylists = create<PinnedPlaylistsState>()((set, get) => ({
  pinned: loadPinned(),
  isPinned: (kind, id) => get().pinned.includes(playlistPinKey(kind, id)),
  pin: (kind, id) => {
    const key = playlistPinKey(kind, id);
    const current = get().pinned;
    if (current.includes(key)) return;
    const next = [...current, key];
    savePinned(next);
    set({ pinned: next });
  },
  unpin: (kind, id) => {
    const key = playlistPinKey(kind, id);
    const current = get().pinned;
    if (!current.includes(key)) return;
    const next = current.filter((item) => item !== key);
    savePinned(next);
    set({ pinned: next });
  },
  togglePin: (kind, id) => {
    const state = get();
    if (state.isPinned(kind, id)) state.unpin(kind, id);
    else state.pin(kind, id);
  },
}));

/** Order pinned playlists first (in pin order), preserving original order for unpinned items. */
export function sortWithPinned<T>(
  items: readonly T[],
  kind: PinnablePlaylistKind,
  getId: (item: T) => string,
  pinned: readonly string[],
): T[] {
  if (pinned.length === 0 || items.length === 0) return [...items];
  const order = new Map<string, number>();
  pinned.forEach((key, index) => order.set(key, index));

  const pinnedItems: { item: T; rank: number }[] = [];
  const unpinnedItems: T[] = [];
  for (const item of items) {
    const rank = order.get(playlistPinKey(kind, getId(item)));
    if (rank !== undefined) pinnedItems.push({ item, rank });
    else unpinnedItems.push(item);
  }
  pinnedItems.sort((a, b) => a.rank - b.rank);
  return [...pinnedItems.map((entry) => entry.item), ...unpinnedItems];
}
