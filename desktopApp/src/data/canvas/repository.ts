import { normalizeForMatch, splitArtists } from '@/data/apple/motion';
import { fetchTrackMotion, fetchAlbumMotion } from '@/data/apple/motionArt';
import { searchTidalTrack, searchTidalAlbum } from '@/data/tidal/canvas';
import { searchCommunityTrack, searchCommunityAlbum } from '@/data/community/canvas';
import type { CanvasArtwork } from './types';

export type { CanvasArtwork, CanvasSource } from './types';

const NOISE =
  /\((?:from|official|lyrical|video|audio|visualizer)[^)]*\)|\[[^\]]*\]|\b(?:official (?:video|audio|music video|visualizer)|lyrical|full song|4k video)\b/gi;

export function cleanTitle(title: string): string {
  const head = title.replace(NOISE, ' ').split(' | ')[0] ?? '';
  const cleaned = head.replace(/\s+/g, ' ').trim();
  return cleaned || title;
}

export function matchesCanvas(
  canvas: CanvasArtwork,
  wantTitle: string,
  wantArtist: string,
  wantAlbum?: string | null,
): boolean {
  const titleOk =
    !canvas.title ||
    !wantTitle.trim() ||
    normalizeForMatch(canvas.title) === normalizeForMatch(wantTitle);

  const wanted = splitArtists(wantArtist);
  const ours = splitArtists(canvas.artist ?? '');
  const artistOk =
    !canvas.artist ||
    !wantArtist.trim() ||
    (wanted.length > 0 && ours.length > 0 && wanted.every((w) => ours.includes(w)));

  const albumOk =
    !canvas.album?.trim() ||
    !wantAlbum?.trim() ||
    normalizeForMatch(canvas.album) === normalizeForMatch(wantAlbum);

  return titleOk && artistOk && albumOk;
}

interface CacheEntry {
  artwork: CanvasArtwork | null;
  withAlbum: boolean;
}

const cache = new Map<string, CacheEntry>();

export function getCachedCanvas(key: string, withAlbum: boolean): CanvasArtwork | null | undefined {
  const entry = cache.get(key);
  if (!entry) return undefined;
  // A hit is final. A miss reached with album is final.
  // A miss reached without album is provisional until an album is known.
  if (entry.artwork !== null || entry.withAlbum || !withAlbum) {
    return entry.artwork;
  }
  return undefined;
}

export function setCachedCanvas(
  key: string,
  artwork: CanvasArtwork | null,
  withAlbum: boolean,
): void {
  if (cache.size > 128) {
    const firstKey = cache.keys().next().value;
    if (firstKey) cache.delete(firstKey);
  }
  cache.set(key, { artwork, withAlbum });
}

export function clearCanvasCacheForTests(): void {
  cache.clear();
}

export function trackCanvasCacheKey(
  title: string,
  artist: string,
  videoId?: string | null,
): string | null {
  const cleanT = cleanTitle(title);
  const cleanA = cleanTitle(artist);
  if (!cleanT || !cleanA) return null;
  return `song|${videoId || `${cleanT}|${cleanA}`}`;
}

export interface CanvasTrackQuery {
  title: string;
  artist: string;
  album?: string | null;
  videoId?: string | null;
  durationSec?: number | null;
}

/**
 * Searches across Apple Music, Tidal, and the Community index for a track's
 * animated album cover art. Spotify Canvas is a full-screen background and is
 * resolved separately from cover art.
 */
export async function canvasForTrack({
  title,
  artist,
  album,
  videoId,
}: CanvasTrackQuery): Promise<CanvasArtwork | null> {
  const cleanT = cleanTitle(title);
  const cleanA = cleanTitle(artist);
  const key = trackCanvasCacheKey(cleanT, cleanA, videoId);
  if (!key) return null;
  const cached = getCachedCanvas(key, !!album?.trim());
  if (cached !== undefined) return cached;

  const appleProvider = async (): Promise<CanvasArtwork | null> => {
    const motion = await fetchTrackMotion(cleanT, cleanA, album ?? null);
    return motion
      ? {
          url: motion.url,
          fallbackUrl: motion.fallbackUrl,
          title: cleanT,
          artist: cleanA,
          album: album ?? null,
          source: 'apple',
        }
      : null;
  };

  const tidalProvider = async (): Promise<CanvasArtwork | null> =>
    searchTidalTrack(cleanT, cleanA, album);

  const communityProvider = async (): Promise<CanvasArtwork | null> =>
    searchCommunityTrack(cleanT, cleanA, album);

  const providers = [appleProvider, tidalProvider, communityProvider];

  for (const src of providers) {
    try {
      const hit = await src();
      if (hit && matchesCanvas(hit, cleanT, cleanA, album)) {
        setCachedCanvas(key, hit, !!album?.trim());
        return hit;
      }
    } catch {
      // try next provider
    }
  }

  setCachedCanvas(key, null, !!album?.trim());
  return null;
}

export interface CanvasAlbumQuery {
  album: string;
  artist: string;
}

/**
 * Searches across Apple Music, Tidal, and the Community index for an album release's
 * animated cover.
 */
export async function canvasForAlbum({
  album,
  artist,
}: CanvasAlbumQuery): Promise<CanvasArtwork | null> {
  const cleanAlb = cleanTitle(album);
  const cleanArt = cleanTitle(artist);
  if (!cleanAlb || !cleanArt) return null;

  const key = `album|${cleanAlb}|${cleanArt}`;
  const cached = getCachedCanvas(key, true);
  if (cached !== undefined) return cached;

  const appleProvider = async (): Promise<CanvasArtwork | null> => {
    const motion = await fetchAlbumMotion(cleanAlb, cleanArt);
    return motion
      ? {
          url: motion.url,
          fallbackUrl: motion.fallbackUrl,
          title: cleanAlb,
          artist: cleanArt,
          album: cleanAlb,
          source: 'apple',
        }
      : null;
  };

  const tidalProvider = async (): Promise<CanvasArtwork | null> =>
    searchTidalAlbum(cleanAlb, cleanArt);

  const communityProvider = async (): Promise<CanvasArtwork | null> =>
    searchCommunityAlbum(cleanAlb, cleanArt);

  const providers = [appleProvider, tidalProvider, communityProvider];

  for (const src of providers) {
    try {
      const hit = await src();
      if (hit && matchesCanvas(hit, cleanAlb, cleanArt, cleanAlb)) {
        setCachedCanvas(key, hit, true);
        return hit;
      }
    } catch {
      // try next provider
    }
  }

  setCachedCanvas(key, null, true);
  return null;
}
