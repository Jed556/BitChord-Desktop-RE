import { lyricsGet } from '@/lyrics/http';
import { normalizeForMatch } from '@/data/apple/motion';
import type { CanvasArtwork } from '@/data/canvas/types';

const MANIFEST = 'https://vivimusicanvas.mkmdevilmi.workers.dev/canvas.json';
const TTL_MS = 30 * 60 * 1000;

interface Entry {
  song: string;
  artist: string;
  album: string;
  url: string;
}

let entries: Entry[] = [];
let fetchedAtMs = 0;
let fetchPromise: Promise<Entry[]> | null = null;

async function getManifest(): Promise<Entry[]> {
  const now = Date.now();
  if (entries.length > 0 && now - fetchedAtMs < TTL_MS) return entries;
  if (fetchPromise) return fetchPromise;

  fetchPromise = (async () => {
    try {
      const body = await lyricsGet(MANIFEST, { route: 'extension' });
      if (!body) return entries;
      const parsed = JSON.parse(body);
      if (Array.isArray(parsed)) {
        entries = parsed.filter(
          (e: unknown): e is Entry =>
            !!e &&
            typeof e === 'object' &&
            typeof (e as Record<string, unknown>).song === 'string' &&
            typeof (e as Record<string, unknown>).artist === 'string' &&
            typeof (e as Record<string, unknown>).url === 'string',
        );
        fetchedAtMs = Date.now();
      }
    } catch {
      // return existing entries
    } finally {
      fetchPromise = null;
    }
    return entries;
  })();

  return fetchPromise;
}

/**
 * Searches the community-curated canvas index for a track's looping video.
 */
export async function searchCommunityTrack(
  title: string,
  artist: string,
  album: string | null | undefined,
): Promise<CanvasArtwork | null> {
  const manifest = await getManifest();
  if (!manifest.length) return null;

  const wantTitle = normalizeForMatch(title);
  const wantArtist = normalizeForMatch(artist);
  const wantAlbum = album ? normalizeForMatch(album) : null;

  const hit = manifest.find((entry) => {
    const song = normalizeForMatch(entry.song);
    const credited = normalizeForMatch(entry.artist);
    const listed = entry.album ? normalizeForMatch(entry.album) : '';
    const titleOk = song.length > 0 && (wantTitle.includes(song) || song.includes(wantTitle));
    const artistOk = credited.length > 0 && (wantArtist.includes(credited) || credited.includes(wantArtist));
    const albumOk = !listed || !wantAlbum || listed === wantAlbum;
    return titleOk && artistOk && albumOk;
  });

  if (!hit) return null;
  return {
    url: hit.url,
    fallbackUrl: null,
    title: hit.song,
    artist: hit.artist,
    album: hit.album || null,
    source: 'community',
  };
}

/**
 * Searches the community-curated canvas index for an album's looping video.
 */
export async function searchCommunityAlbum(album: string, artist: string): Promise<CanvasArtwork | null> {
  const manifest = await getManifest();
  if (!manifest.length) return null;

  const wantAlbum = normalizeForMatch(album);
  const wantArtist = normalizeForMatch(artist);
  if (!wantAlbum) return null;

  const hit = manifest.find((entry) => {
    const listed = entry.album ? normalizeForMatch(entry.album) : '';
    const credited = normalizeForMatch(entry.artist);
    return (
      listed === wantAlbum &&
      credited.length > 0 &&
      (wantArtist.includes(credited) || credited.includes(wantArtist))
    );
  });

  if (!hit) return null;
  return {
    url: hit.url,
    fallbackUrl: null,
    title: hit.album,
    artist: hit.artist,
    album: hit.album,
    source: 'community',
  };
}
