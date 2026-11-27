import { lyricsGet } from '@/lyrics/http';
import { normalizeForMatch, splitArtists } from '@/data/apple/motion';
import type { CanvasArtwork } from '@/data/canvas/types';

const SEARCH = 'https://api.tidal.com/v1/search';
const EMBED_TOKEN = 'vNVdglQOjFJJGG2U';

const countryCode = (() => {
  const region = typeof navigator === 'undefined' ? '' : (navigator.language.split('-')[1] ?? '');
  return /^[a-z]{2}$/i.test(region) ? region.toUpperCase() : 'US';
})();

/**
 * Tidal video covers are identified by 5 dash-separated UUID segments on their CDN.
 */
export function tidalCoverUrl(id: string): string | null {
  const parts = id.split('-');
  if (parts.length !== 5) return null;
  return `https://resources.tidal.com/videos/${parts.join('/')}/1280x1280.mp4`;
}

export function isTidalMatch(
  gotName: string,
  gotArtists: string[],
  wantName: string,
  wantArtist: string,
): boolean {
  if (normalizeForMatch(gotName) !== normalizeForMatch(wantName)) return false;
  const wanted = splitArtists(wantArtist);
  const credited = gotArtists.map(normalizeForMatch).filter(Boolean);
  if (!wanted.length || !credited.length) return false;
  return wanted.every((want) => credited.includes(want));
}

/**
 * Searches Tidal for a track's square video cover.
 */
export async function searchTidalTrack(
  title: string,
  artist: string,
  album: string | null | undefined,
): Promise<CanvasArtwork | null> {
  const query = !album?.trim() ? `${artist} ${title}` : `${album} ${artist} ${title}`;
  const params = new URLSearchParams({
    query,
    limit: '10',
    types: 'TRACKS',
    countryCode,
  });

  const body = await lyricsGet(`${SEARCH}?${params.toString()}`, {
    route: 'extension',
    headers: { 'X-Tidal-Token': EMBED_TOKEN },
  });
  if (!body) return null;

  try {
    const data = JSON.parse(body);
    const items = (data?.tracks?.items as Array<Record<string, unknown>> | undefined) ?? [];
    for (const item of items) {
      const trackTitle = typeof item.title === 'string' ? item.title : null;
      if (!trackTitle) continue;

      const artists = Array.isArray(item.artists)
        ? item.artists
            .map((a: unknown) => (a && typeof a === 'object' && 'name' in a ? (a as { name: unknown }).name : null))
            .filter((n): n is string => typeof n === 'string')
        : [];

      if (!isTidalMatch(trackTitle, artists, title, artist)) continue;

      const albumObj = item.album && typeof item.album === 'object' ? (item.album as Record<string, unknown>) : null;
      const videoCover = typeof albumObj?.videoCover === 'string' ? albumObj.videoCover : null;
      if (!videoCover) continue;

      const videoUrl = tidalCoverUrl(videoCover);
      if (!videoUrl) continue;

      return {
        url: videoUrl,
        fallbackUrl: null,
        title: trackTitle,
        artist: artists.join(', ') || null,
        album: typeof albumObj?.title === 'string' ? albumObj.title : null,
        source: 'tidal',
      };
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Searches Tidal for an album's square video cover.
 */
export async function searchTidalAlbum(album: string, artist: string): Promise<CanvasArtwork | null> {
  const params = new URLSearchParams({
    query: `${album} ${artist}`,
    limit: '10',
    types: 'ALBUMS',
    countryCode,
  });

  const body = await lyricsGet(`${SEARCH}?${params.toString()}`, {
    route: 'extension',
    headers: { 'X-Tidal-Token': EMBED_TOKEN },
  });
  if (!body) return null;

  try {
    const data = JSON.parse(body);
    const items = (data?.albums?.items as Array<Record<string, unknown>> | undefined) ?? [];
    for (const item of items) {
      const recordTitle = typeof item.title === 'string' ? item.title : null;
      if (!recordTitle) continue;

      const artists = Array.isArray(item.artists)
        ? item.artists
            .map((a: unknown) => (a && typeof a === 'object' && 'name' in a ? (a as { name: unknown }).name : null))
            .filter((n): n is string => typeof n === 'string')
        : [];

      if (!isTidalMatch(recordTitle, artists, album, artist)) continue;

      const videoCover = typeof item.videoCover === 'string' ? item.videoCover : null;
      if (!videoCover) continue;

      const videoUrl = tidalCoverUrl(videoCover);
      if (!videoUrl) continue;

      return {
        url: videoUrl,
        fallbackUrl: null,
        title: recordTitle,
        artist: artists.join(', ') || null,
        album: recordTitle,
        source: 'tidal',
      };
    }
  } catch {
    return null;
  }
  return null;
}
