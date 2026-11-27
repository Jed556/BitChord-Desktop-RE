import { createStore as create } from 'zustand/vanilla';
import { persist } from 'zustand/middleware';
import { lyricsGet, onGranted, urlWith } from '@/lyrics/http';
import { queryClient } from '@/lib/queryClient';
import { obj, parse, str, type Json } from './artistPage';
import {
  albumIdOf,
  isCompilation,
  matches,
  motionUrls,
  normalizeForMatch,
  ranked,
  songTerm,
  type AppleMotion,
} from './motion';
import { appleWebToken } from './webToken';

export type { AppleMotion };

/** What this page takes from Apple Music: the artist header, and the animated sleeves. */
export const useAppleSettings = create<{
  artistArt: boolean;
  motion: boolean;
  setArtistArt: (on: boolean) => void;
  setMotion: (on: boolean) => void;
}>()(
  persist(
    (set) => ({
      artistArt: true,
      motion: true,
      setArtistArt: (artistArt) => set({ artistArt }),
      setMotion: (motion) => set({ motion }),
    }),
    { name: 'bitchord:apple', version: 1 },
  ),
);

const AMP = 'https://amp-api.music.apple.com/v1/catalog';

/** Motion artwork is per storefront: the browser's region when it names one. */
const storefront = (() => {
  const region = typeof navigator === 'undefined' ? '' : (navigator.language.split('-')[1] ?? '');
  return /^[a-z]{2}$/i.test(region) ? region.toLowerCase() : 'us';
})();

/** An authenticated catalogue read, through the extension (Apple sends no CORS headers). */
async function catalog(
  path: string,
  params: Record<string, string | number>,
): Promise<Json | null> {
  const token = await appleWebToken();
  if (!token) throw new Error('Apple Music is out of reach');
  const body = await lyricsGet(urlWith(`${AMP}/${storefront}/${path}`, params), {
    route: 'extension',
    // Apple's web-player token is origin-bound, including for native HTTP requests.
    headers: {
      Authorization: `Bearer ${token}`,
      Origin: 'https://music.apple.com',
      Referer: 'https://music.apple.com/',
    },
  });
  if (body === null) throw new Error('Apple Music catalogue read failed');
  return obj(parse(body));
}

const hitsOf = (root: Json | null, type: string): Json[] =>
  ((obj(obj(root?.results)?.[type])?.data as Json[] | undefined) ?? []).filter(
    (h): h is Json => !!obj(h),
  );

/**
 * The motion artwork for a track (AppleMusicCanvas.search): a scored song
 * search, then the clip inline on the hit or on its album. Null when Apple has
 * none that clears the bar.
 */
export async function fetchTrackMotion(
  title: string,
  artist: string,
  album: string | null,
): Promise<AppleMotion | null> {
  const root = await catalog('search', {
    term: songTerm(title, artist, album),
    types: 'songs',
    limit: 10,
    extend: 'editorialVideo',
    include: 'albums',
  });
  for (const song of ranked(hitsOf(root, 'songs'), title, artist, album)) {
    const attributes = obj(song.attributes);
    const found = {
      title: str(attributes?.name) || null,
      artist: str(attributes?.artistName) || null,
      album: str(attributes?.albumName) || null,
    };
    // Some searches carry the clip inline, which saves the album round trip.
    const inline = motionUrls(attributes?.editorialVideo);
    if (inline && matches(found, title, artist, album)) return inline;

    const albumId = albumIdOf(song);
    if (!albumId) continue;
    const record = obj(
      (
        (await catalog(`albums/${albumId}`, { extend: 'editorialVideo' }))?.data as
          Json[] | undefined
      )?.[0],
    );
    const albumAttributes = obj(record?.attributes);
    const albumName = str(albumAttributes?.name);
    if (!albumAttributes || isCompilation(albumName)) continue;
    const motion = motionUrls(albumAttributes.editorialVideo);
    if (motion && matches({ ...found, album: albumName || found.album }, title, artist, album))
      return motion;
  }
  return null;
}

/** The motion artwork for a release (AppleMusicCanvas.searchAlbum): albums carry it inline. */
export async function fetchAlbumMotion(album: string, artist: string): Promise<AppleMotion | null> {
  const term = album.toLowerCase().includes(artist.toLowerCase()) ? album : `${artist} ${album}`;
  const root = await catalog('search', {
    term,
    types: 'albums',
    limit: 10,
    extend: 'editorialVideo',
  });
  for (const record of ranked(hitsOf(root, 'albums'), album, artist, album, true)) {
    const attributes = obj(record.attributes);
    const name = str(attributes?.name);
    if (!attributes || isCompilation(name)) continue;
    const motion = motionUrls(attributes.editorialVideo);
    if (
      motion &&
      matches(
        { title: name, artist: str(attributes.artistName) || null, album: name },
        album,
        artist,
        album,
      )
    )
      return motion;
  }
  return null;
}

/** The motion artwork for an artist (AppleMusicCanvas.searchArtist): artists carry editorialVideo inline. */
export async function fetchArtistMotion(artist: string): Promise<AppleMotion | null> {
  const want = normalizeForMatch(artist);
  if (!want) return null;
  const root = await catalog('search', {
    term: artist,
    types: 'artists',
    limit: 5,
    extend: 'editorialVideo',
  });
  for (const record of hitsOf(root, 'artists')) {
    const attributes = obj(record.attributes);
    if (!attributes || normalizeForMatch(str(attributes.name)) !== want) continue;
    const motion = motionUrls(attributes.editorialVideo);
    if (motion) return motion;
  }
  return null;
}

// Apple's hosts are optional extension permissions: once allowed, the lookups they refused run again.
onGranted(() => void queryClient.invalidateQueries({ queryKey: ['apple', 'motion'] }));

export {
  useTrackCanvas as useTrackMotion,
  useAlbumCanvas as useAlbumMotion,
} from '@/data/canvas/useCanvas';
