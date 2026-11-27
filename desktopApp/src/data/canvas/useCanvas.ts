import { computed, observe, read, type Value } from '@/lib/reactivity.svelte';
import { useQuery } from '@/lib/query';
import { metered, useReducedMotion, useSpotifySettings } from '@/data/spotify/canvas';
import { searchSpotifyCanvas } from '@/data/spotify/api';
import { useSpotifySignedIn } from '@/extension/useSpotifyAuth';
import { useDesktopPreferences, usePlatformStatus } from '@/desktop/preferences';
import { useWindowMemory } from '@/lib/memoryManager';
import { canvasForTrack, canvasForAlbum, cleanTitle, type CanvasArtwork } from './repository';

export type { CanvasArtwork, CanvasSource } from './types';

/** Whether animated artwork may be looked up and displayed according to user settings. */
export function useMotionAllowed() {
  const prefs = observe(useDesktopPreferences),
    platform = observe(usePlatformStatus),
    windowMemory = observe(useWindowMemory),
    still = useReducedMotion();
  return computed(() => {
    platform.current;
    const p = prefs.current.values;
    return (
      !windowMemory.current.imagesSuspended &&
      p.animatedCoverArt &&
      !p.reduceAnimation &&
      !still.current &&
      (!metered() || p.canvasOverCellular)
    );
  });
}

const QUERY = { staleTime: Infinity, gcTime: 5 * 60_000, retry: false } as const;

interface TrackIdentity {
  title: () => string;
  artist: () => string;
  album: () => string | null;
  videoId: () => string;
  durationSec: () => number | null;
  cleanTitle: () => string;
  cleanArtist: () => string;
  hasTrack: () => boolean;
}

function trackIdentity(
  title: Value<string | null | undefined>,
  artist: Value<string | null | undefined>,
  album: Value<string | null | undefined>,
  videoId?: Value<string | null | undefined>,
  durationSec?: Value<number | null | undefined>,
): TrackIdentity {
  const rawTitle = () => read(title) ?? '';
  const rawArtist = () => read(artist) ?? '';
  const cleanT = () => cleanTitle(rawTitle());
  const cleanA = () => cleanTitle(rawArtist());
  return {
    title: rawTitle,
    artist: rawArtist,
    album: () => read(album) ?? null,
    videoId: () => read(videoId) ?? '',
    durationSec: () => read(durationSec) ?? null,
    cleanTitle: cleanT,
    cleanArtist: cleanA,
    hasTrack: () => !!cleanT().trim() && !!cleanA().trim(),
  };
}

function createCoverTrackQuery(id: TrackIdentity, enabled: () => boolean) {
  return useQuery(() => ({
    queryKey: ['canvas', 'track', id.title(), id.artist(), id.album() ?? '', id.videoId()],
    queryFn: () =>
      canvasForTrack({
        title: id.title(),
        artist: id.artist(),
        album: id.album(),
        videoId: id.videoId() || null,
        durationSec: id.durationSec(),
      }),
    enabled: enabled(),
    ...QUERY,
  }));
}

function createSpotifyCanvasQuery(id: TrackIdentity, enabled: () => boolean) {
  return useQuery(() => ({
    queryKey: ['spotify', 'data', 'canvas', id.videoId(), id.cleanTitle(), id.cleanArtist()],
    queryFn: () =>
      searchSpotifyCanvas(
        id.cleanTitle(),
        id.cleanArtist(),
        id.album(),
        id.videoId() || undefined,
        id.durationSec() ?? undefined,
      ),
    enabled: enabled(),
    ...QUERY,
  }));
}

const isWaiting = (enabled: boolean, query: { isPending: boolean; fetchStatus: string }): boolean =>
  enabled && query.isPending && query.fetchStatus !== 'paused';

/**
 * Hook to retrieve animated album cover art for a track across Apple Music,
 * Tidal, and Community Canvas. Spotify Canvas is never returned here — it is a
 * full-screen player background resolved via `useSpotifyCanvas`.
 *
 * When simultaneous Canvas + animated cover is off and Spotify Canvas is
 * prioritized, cover lookup waits for Spotify and yields when a Canvas exists.
 */
export function useTrackCanvas(
  title: Value<string | null | undefined>,
  artist: Value<string | null | undefined>,
  album: Value<string | null | undefined>,
  videoId?: Value<string | null | undefined>,
  durationSec?: Value<number | null | undefined>,
) {
  const id = trackIdentity(title, artist, album, videoId, durationSec);
  const allowed = useMotionAllowed();
  const prefs = observe(useDesktopPreferences);
  const spotifySettings = observe(useSpotifySettings);
  const signedIn = useSpotifySignedIn();

  const spotifyTakesPrecedence = () =>
    allowed.current &&
    prefs.current.values.spotifyCanvasBackground &&
    !prefs.current.values.canvasWithAnimatedCover &&
    prefs.current.values.prioritizeSpotifyCanvas &&
    spotifySettings.current.canvas &&
    signedIn.current &&
    id.hasTrack();

  const spotifyQuery = createSpotifyCanvasQuery(id, spotifyTakesPrecedence);

  const coverEnabled = () => {
    if (!allowed.current || !id.hasTrack()) return false;
    const preempted = spotifyTakesPrecedence();
    if (isWaiting(preempted, spotifyQuery) || (preempted && Boolean(spotifyQuery.data))) {
      return false;
    }
    return true;
  };
  const coverQuery = createCoverTrackQuery(id, coverEnabled);

  return computed(() => (coverEnabled() ? (coverQuery.data ?? null) : null));
}

/**
 * Hook to retrieve Spotify Canvas for the full-screen player background.
 *
 * When simultaneous Canvas + animated cover is on, Spotify Canvas runs
 * alongside animated cover art. When off and Spotify is not prioritized,
 * Spotify Canvas activates only if no animated cover art is found.
 * Disabled entirely when the `spotifyCanvasBackground` preference is off.
 */
export function useSpotifyCanvas(
  title: Value<string | null | undefined>,
  artist: Value<string | null | undefined>,
  album: Value<string | null | undefined>,
  videoId?: Value<string | null | undefined>,
  durationSec?: Value<number | null | undefined>,
  options?: { enabled?: Value<boolean> },
) {
  const id = trackIdentity(title, artist, album, videoId, durationSec);
  const allowed = useMotionAllowed();
  const prefs = observe(useDesktopPreferences);
  const spotifySettings = observe(useSpotifySettings);
  const signedIn = useSpotifySignedIn();

  const canQuerySpotify = () =>
    allowed.current &&
    prefs.current.values.spotifyCanvasBackground &&
    (read(options?.enabled) ?? true) &&
    spotifySettings.current.canvas &&
    signedIn.current &&
    id.hasTrack();

  const coverTakesPrecedence = () =>
    canQuerySpotify() &&
    !prefs.current.values.canvasWithAnimatedCover &&
    !prefs.current.values.prioritizeSpotifyCanvas;

  const coverQuery = createCoverTrackQuery(id, coverTakesPrecedence);

  const spotifyEnabled = () => {
    if (!canQuerySpotify()) return false;
    const preempted = coverTakesPrecedence();
    if (isWaiting(preempted, coverQuery) || (preempted && Boolean(coverQuery.data))) {
      return false;
    }
    return true;
  };
  const spotifyQuery = createSpotifyCanvasQuery(id, spotifyEnabled);

  return computed(() => (spotifyEnabled() ? (spotifyQuery.data ?? null) : null));
}

/**
 * Hook to retrieve animated cover for an album across Apple Music, Tidal,
 * and Community Canvas in prioritized order.
 */
export function useAlbumCanvas(
  album: Value<string | null | undefined>,
  artist: Value<string | null | undefined>,
) {
  const allowed = useMotionAllowed();

  const query = useQuery(() => ({
    queryKey: ['canvas', 'album', read(album) ?? '', read(artist) ?? ''],
    queryFn: () =>
      canvasForAlbum({
        album: read(album)!,
        artist: read(artist)!,
      }),
    enabled: allowed.current && !!read(album)?.trim() && !!read(artist)?.trim(),
    ...QUERY,
  }));

  return computed(() => (allowed.current ? (query.data ?? null) : null));
}
