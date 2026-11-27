// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';

const { fetchTrackMotion, searchSpotifyCanvas, searchTidalTrack, searchCommunityTrack } =
  vi.hoisted(() => ({
    fetchTrackMotion: vi.fn(async () => null),
    searchSpotifyCanvas: vi.fn(async () => ({
      url: 'https://canvaz.scdn.co/canvas.mp4',
      fallbackUrl: null,
      title: 'Canvas Track',
      artist: 'Canvas Artist',
      album: null,
      source: 'spotify' as const,
    })),
    searchTidalTrack: vi.fn(async () => null),
    searchCommunityTrack: vi.fn(async () => null),
  }));

vi.mock('@/data/apple/motionArt', () => ({
  fetchTrackMotion,
  fetchAlbumMotion: vi.fn(async () => null),
}));
vi.mock('@/data/spotify/api', () => ({ searchSpotifyCanvas }));
vi.mock('@/data/tidal/canvas', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/data/tidal/canvas')>()),
  searchTidalTrack,
  searchTidalAlbum: vi.fn(async () => null),
}));
vi.mock('@/data/community/canvas', () => ({
  searchCommunityTrack,
  searchCommunityAlbum: vi.fn(async () => null),
}));

import {
  cleanTitle,
  matchesCanvas,
  getCachedCanvas,
  setCachedCanvas,
  canvasForTrack,
  trackCanvasCacheKey,
  clearCanvasCacheForTests,
} from '@/data/canvas/repository';
import { tidalCoverUrl, isTidalMatch } from '@/data/tidal/canvas';
import type { CanvasArtwork } from '@/data/canvas/types';

afterEach(() => {
  clearCanvasCacheForTests();
  vi.clearAllMocks();
});

describe('Canvas repository & matching', () => {
  it('cleans packaging noise, brackets, and pipe tails from titles', () => {
    expect(cleanTitle('Song Title (Official Music Video)')).toBe('Song Title');
    expect(cleanTitle('Another Song [4K Video] | Artist')).toBe('Another Song');
    expect(cleanTitle('Track (Visualizer)')).toBe('Track');
  });

  it('matches canvas artwork by normalized title, artists, and album', () => {
    const canvas: CanvasArtwork = {
      url: 'https://example.com/loop.mp4',
      fallbackUrl: null,
      title: 'Anti-Hero',
      artist: 'Taylor Swift',
      album: 'Midnights',
      source: 'apple',
    };

    expect(matchesCanvas(canvas, 'anti-hero', 'Taylor Swift', 'Midnights')).toBe(true);
    expect(matchesCanvas(canvas, 'Anti Hero', 'taylor swift', 'midnights (deluxe)')).toBe(false);
    expect(matchesCanvas(canvas, 'Different Song', 'Taylor Swift', 'Midnights')).toBe(false);
  });

  it('provisional caching: re-evaluates misses once an album is known', () => {
    const key = 'test-song-key';
    setCachedCanvas(key, null, false);
    // When looked up without album, cached result is null
    expect(getCachedCanvas(key, false)).toBeNull();
    // But when queried later with an album name, provisional miss is undefined (prompting re-evaluation)
    expect(getCachedCanvas(key, true)).toBeUndefined();

    // Once a definitive hit is found, it is retained
    const hit: CanvasArtwork = {
      url: 'https://example.com/clip.mp4',
      fallbackUrl: null,
      title: 'Song',
      artist: 'Artist',
      album: 'Album',
      source: 'tidal',
    };
    setCachedCanvas(key, hit, true);
    expect(getCachedCanvas(key, true)).toBe(hit);
  });

  it('formats Tidal video cover URLs correctly from five UUID segments', () => {
    const id = '12345678-1234-1234-1234-123456789abc';
    expect(tidalCoverUrl(id)).toBe(
      'https://resources.tidal.com/videos/12345678/1234/1234/1234/123456789abc/1280x1280.mp4',
    );
    expect(tidalCoverUrl('invalid-id')).toBeNull();
  });

  it('validates Tidal track and artist matches accurately', () => {
    expect(isTidalMatch('Blinding Lights', ['The Weeknd'], 'Blinding Lights', 'The Weeknd')).toBe(
      true,
    );
    expect(isTidalMatch('Blinding Lights', ['Someone Else'], 'Blinding Lights', 'The Weeknd')).toBe(
      false,
    );
  });

  it('never applies Spotify Canvas to cover art in canvasForTrack', async () => {
    const result = await canvasForTrack({
      title: 'Canvas Track',
      artist: 'Canvas Artist',
      videoId: 'vid-1',
    });
    expect(result).toBeNull();
    expect(fetchTrackMotion).toHaveBeenCalledOnce();
    expect(searchTidalTrack).toHaveBeenCalledOnce();
    expect(searchCommunityTrack).toHaveBeenCalledOnce();
    expect(searchSpotifyCanvas).not.toHaveBeenCalled();
    expect(trackCanvasCacheKey('Canvas Track (Official Video)', 'Canvas Artist', 'vid-1')).toBe(
      'song|vid-1',
    );
    expect(trackCanvasCacheKey('', 'Canvas Artist', 'vid-1')).toBeNull();
  });
});
