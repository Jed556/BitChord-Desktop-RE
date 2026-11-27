import type { SpotifyPage, SpotifyPlaylist, SpotifyTrack } from '@bitchord/shared/bridge';
import { invoke } from './api';
type Json = Record<string, unknown>;
const LIKED_ID = 'liked';
const LIKED_COVER = 'https://misc.scdn.co/liked-songs/liked-songs-640.png';
const gql = (operation: string, variables: Json) =>
  invoke<Json>('desktop_spotify_query', { operation, variables });
// Response mapping ported from upstream BitChord, GPL-3.0.
const obj = (v: unknown): Json | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : null;
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const num = (v: unknown): number | null => (typeof v === 'number' ? v : null);
const path = (v: unknown, ...keys: string[]): unknown => keys.reduce<unknown>((at, key) => obj(at)?.[key], v);

/** The widest source: Spotify lists sizes in no fixed order (SpotifyLibrary.largestSource). */
function largest(sources: unknown): string | null {
  let best: { url: string; width: number } | null = null;
  for (const source of arr(sources)) {
    const url = str(path(source, 'url'));
    const width = num(path(source, 'width')) ?? 0;
    if (url && (!best || width > best.width)) best = { url, width };
  }
  return best?.url ?? null;
}

/** The smallest source at least `min` wide, else the widest: list rows don't need 640px. */
function sized(sources: unknown, min = 300): string | null {
  const list = arr(sources)
    .map((s) => ({ url: str(path(s, 'url')), width: num(path(s, 'width')) ?? 0 }))
    .filter((s): s is { url: string; width: number } => !!s.url)
    .sort((a, b) => a.width - b.width);
  return (list.find((s) => s.width >= min) ?? list.at(-1))?.url ?? null;
}

function artistsOf(data: unknown): string {
  return arr(path(data, 'artists', 'items'))
    .map((a) => str(path(a, 'profile', 'name')))
    .filter((n): n is string => !!n?.trim())
    .join(', ');
}

function trackOf(data: unknown, uri: string | null): SpotifyTrack | null {
  const title = str(path(data, 'name'))?.trim();
  if (!title || !uri) return null;
  const album = obj(path(data, 'albumOfTrack'));
  return {
    id: uri.split(':').pop()!,
    title,
    artist: artistsOf(data),
    album: str(album?.name) ?? null,
    durationMs:
      num(path(data, 'trackDuration', 'totalMilliseconds')) ??
      num(path(data, 'duration', 'totalMilliseconds')) ??
      0,
    imageUrl: sized(path(album, 'coverArt', 'sources')),
  };
}

export function parsePlaylistPage(root: Json): SpotifyPage<SpotifyPlaylist> {
  const library = obj(path(root, 'data', 'me', 'libraryV3'));
  if (!library) throw new Error('Spotify library response was empty');
  const raw = arr(library.items);
  const items = raw.flatMap((entry): SpotifyPlaylist[] => {
    const wrapper = obj(path(entry, 'item'));
    if (!wrapper || !str(wrapper.__typename)?.toLowerCase().includes('playlist')) return [];
    const data = obj(wrapper.data);
    if (str(data?.__typename) !== 'Playlist') return [];
    const uri = str(wrapper._uri);
    const name = str(data?.name);
    if (!uri || !name?.trim()) return [];
    return [
      {
        id: uri.split(':').pop()!,
        name,
        owner: str(path(data, 'ownerV2', 'data', 'name')),
        imageUrl: largest(path(arr(path(data, 'images', 'items'))[0], 'sources')),
      },
    ];
  });
  return { items, total: num(library.totalCount) ?? raw.length, raw: raw.length };
}

export function parseTrackPage(root: Json): SpotifyPage<SpotifyTrack> {
  const content = obj(path(root, 'data', 'playlistV2', 'content'));
  if (!content) throw new Error('Spotify playlist response was empty');
  const raw = arr(content.items);
  const items = raw.flatMap((entry) => {
    const data = path(entry, 'itemV2', 'data');
    const track = trackOf(data, str(path(data, 'uri')) ?? str(path(data, '_uri')));
    return track ? [track] : [];
  });
  return { items, total: num(content.totalCount) ?? raw.length, raw: raw.length };
}

export function parseLikedPage(root: Json): SpotifyPage<SpotifyTrack> {
  const tracks = obj(path(root, 'data', 'me', 'library', 'tracks'));
  if (!tracks) throw new Error('Spotify liked songs response was empty');
  const raw = arr(tracks.items);
  const items = raw.flatMap((entry) => {
    const wrapper = path(entry, 'track');
    const data = path(wrapper, 'data');
    const track = trackOf(data, str(path(wrapper, '_uri')) ?? str(path(data, 'uri')));
    return track ? [track] : [];
  });
  return { items, total: num(tracks.totalCount) ?? raw.length, raw: raw.length };
}

export function parseSearchTracks(root: Json): SpotifyTrack[] {
  return arr(path(root, 'data', 'searchV2', 'tracksV2', 'items')).flatMap((entry) => {
    const data = path(entry, 'item', 'data');
    const track = trackOf(data, str(path(data, 'uri')));
    return track ? [track] : [];
  });
}

/** SpotifyCanvasQuery.parse: a playable `.mp4`, or null. */
export function parseCanvas(root: Json): string | null {
  const url = str(path(root, 'data', 'trackUnion', 'canvas', 'url'));
  return url?.startsWith('https://') && /\.mp4(?:[?#]|$)/i.test(url) ? url : null;
}

// ---- What the bridge serves -------------------------------------------------------

export async function playlists(offset: number): Promise<SpotifyPage<SpotifyPlaylist>> {
  const page = parsePlaylistPage(
    await gql('libraryV3', {
      filters: ['Playlists'],
      order: null,
      textFilter: '',
      features: ['LIKED_SONGS', 'YOUR_EPISODES_V2', 'PRERELEASES', 'EVENTS'],
      limit: 50,
      offset,
      flatten: true,
      expandedFolders: [],
      folderUri: null,
      includeFoldersWhenFlattening: false,
    }),
  );
  // Liked Songs is not a playlist to the library query; it always comes first.
  if (offset === 0)
    page.items.unshift({ id: LIKED_ID, name: 'Liked Songs', owner: null, imageUrl: LIKED_COVER });
  return page;
}

export async function tracks(playlistId: string, offset: number): Promise<SpotifyPage<SpotifyTrack>> {
  if (playlistId === LIKED_ID) return parseLikedPage(await gql('fetchLibraryTracks', { offset, limit: 100 }));
  return parseTrackPage(
    await gql('fetchPlaylist', {
      uri: `spotify:playlist:${playlistId}`,
      offset,
      limit: 100,
      enableWatchFeedEntrypoint: false,
    }),
  );
}

/** A playlist's name and cover at full size (the library list only carries a thumbnail). */
export async function playlistInfo(
  playlistId: string,
): Promise<{ name: string; owner: string | null; imageUrl: string | null; total: number }> {
  if (playlistId === LIKED_ID) {
    const page = parseLikedPage(await gql('fetchLibraryTracks', { offset: 0, limit: 1 }));
    return { name: 'Liked Songs', owner: null, imageUrl: LIKED_COVER, total: page.total };
  }
  const root = await gql('fetchPlaylist', {
    uri: `spotify:playlist:${playlistId}`,
    offset: 0,
    limit: 1,
    enableWatchFeedEntrypoint: false,
  });
  const playlist = obj(path(root, 'data', 'playlistV2'));
  return {
    name: str(playlist?.name) ?? 'Playlist',
    owner: str(path(playlist, 'ownerV2', 'data', 'name')),
    imageUrl: largest(path(arr(path(playlist, 'images', 'items'))[0], 'sources')),
    total: num(path(playlist, 'content', 'totalCount')) ?? 0,
  };
}

export async function searchTracks(query: string): Promise<SpotifyTrack[]> {
  return parseSearchTracks(
    await gql('searchTracks', {
      searchTerm: query,
      offset: 0,
      limit: 10,
      numberOfTopResults: 5,
      includeAudiobooks: false,
      includePreReleases: false,
      includeAuthors: false,
    }),
  );
}

/** A track's canvas by Spotify id. Signed in only: anonymous tokens are shown none. */
export async function canvas(trackId: string): Promise<string | null> {
  return parseCanvas(await gql('canvas', { trackUri: `spotify:track:${trackId}` }));
}
