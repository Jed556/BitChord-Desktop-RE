import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { state } from '@/lib/reactivity.svelte';

const { signedIn, fetchTrackMotion, searchTidalTrack, searchCommunityTrack, searchSpotifyCanvas } =
  vi.hoisted(() => ({
    signedIn: { current: true },
    fetchTrackMotion:
      vi.fn<
        (
          title: string,
          artist: string,
          album: string | null,
        ) => Promise<{ url: string; fallbackUrl: string | null } | null>
      >(),
    searchTidalTrack: vi.fn<() => Promise<null>>(),
    searchCommunityTrack: vi.fn<() => Promise<null>>(),
    searchSpotifyCanvas: vi.fn<
      (
        title: string,
        artist: string,
      ) => Promise<{
        url: string;
        fallbackUrl: null;
        title: string;
        artist: string;
        album: string | null;
        source: 'spotify';
      } | null>
    >(),
  }));

const signedInState = state(true);

vi.mock('@/extension/useSpotifyAuth', () => ({
  useSpotifySignedIn: () => ({
    get current() {
      return signedInState.current && signedIn.current;
    },
  }),
}));
vi.mock('@/data/apple/motionArt', () => ({
  fetchTrackMotion,
  fetchAlbumMotion: vi.fn(async () => null),
}));
vi.mock('@/data/tidal/canvas', () => ({
  searchTidalTrack,
  searchTidalAlbum: vi.fn(async () => null),
}));
vi.mock('@/data/community/canvas', () => ({
  searchCommunityTrack,
  searchCommunityAlbum: vi.fn(async () => null),
}));
vi.mock('@/data/spotify/api', () => ({
  searchSpotifyCanvas,
  fetchCanvas: vi.fn(async () => null),
}));

import { queryClient } from '@/lib/queryClient';
import { clearCanvasCacheForTests } from '@/data/canvas/repository';
import {
  DEFAULT_PREFERENCES,
  useDesktopPreferences,
  usePlatformStatus,
} from '@/desktop/preferences';
import { useSpotifySettings } from '@/data/spotify/canvas';
import CanvasHookHarness from '../../support/CanvasHookHarness.svelte';

let target: HTMLDivElement;
let app: ReturnType<typeof mount> | undefined;

const coverText = () => target.querySelector('[data-cover]')?.textContent?.trim();
const spotifyText = () => target.querySelector('[data-spotify]')?.textContent?.trim();

beforeEach(() => {
  target = document.createElement('div');
  document.body.append(target);
  signedIn.current = true;
  signedInState.current = true;
  useSpotifySettings.setState({ canvas: true });
  usePlatformStatus.setState({
    status: { metered: false, outputName: 'Speakers', outputKind: 'speaker' },
  });
  useDesktopPreferences.setState({
    values: {
      ...DEFAULT_PREFERENCES,
      animatedCoverArt: true,
      reduceAnimation: false,
      prioritizeSpotifyCanvas: false,
      canvasWithAnimatedCover: false,
    },
  });
  fetchTrackMotion.mockResolvedValue({
    url: 'https://apple.example/cover.m3u8',
    fallbackUrl: null,
  });
  searchTidalTrack.mockResolvedValue(null);
  searchCommunityTrack.mockResolvedValue(null);
  searchSpotifyCanvas.mockResolvedValue({
    url: 'https://canvaz.scdn.co/canvas.mp4',
    fallbackUrl: null,
    title: 'Song',
    artist: 'Artist',
    album: 'Album',
    source: 'spotify',
  });
});

afterEach(async () => {
  if (app) await unmount(app);
  app = undefined;
  target.remove();
  queryClient.clear();
  clearCanvasCacheForTests();
  vi.clearAllMocks();
});

describe('useTrackCanvas & useSpotifyCanvas coordination', () => {
  it('uses Apple cover art alone when simultaneous mode is off and Spotify is not prioritized', async () => {
    app = mount(CanvasHookHarness, { target });
    flushSync();

    await vi.waitFor(() => {
      expect(coverText()).toBe('apple:https://apple.example/cover.m3u8');
    });
    expect(spotifyText()).toBe('none');
    expect(searchSpotifyCanvas).not.toHaveBeenCalled();
  });

  it('falls back to Spotify Canvas background when simultaneous mode is off and cover providers miss', async () => {
    fetchTrackMotion.mockResolvedValueOnce(null);
    app = mount(CanvasHookHarness, { target });
    flushSync();

    await vi.waitFor(() => {
      expect(spotifyText()).toBe('spotify:https://canvaz.scdn.co/canvas.mp4');
    });
    expect(coverText()).toBe('none');
  });

  it('prioritizes Spotify Canvas background over animated cover when prioritizeSpotifyCanvas is on', async () => {
    useDesktopPreferences.setState({
      values: {
        ...DEFAULT_PREFERENCES,
        prioritizeSpotifyCanvas: true,
        canvasWithAnimatedCover: false,
      },
    });
    app = mount(CanvasHookHarness, { target });
    flushSync();

    await vi.waitFor(() => {
      expect(spotifyText()).toBe('spotify:https://canvaz.scdn.co/canvas.mp4');
    });
    expect(coverText()).toBe('none');
    expect(fetchTrackMotion).not.toHaveBeenCalled();
  });

  it('falls back to Apple animated cover when prioritizeSpotifyCanvas is on and Spotify has no Canvas', async () => {
    searchSpotifyCanvas.mockResolvedValueOnce(null);
    useDesktopPreferences.setState({
      values: {
        ...DEFAULT_PREFERENCES,
        prioritizeSpotifyCanvas: true,
        canvasWithAnimatedCover: false,
      },
    });
    app = mount(CanvasHookHarness, { target });
    flushSync();

    await vi.waitFor(() => {
      expect(coverText()).toBe('apple:https://apple.example/cover.m3u8');
    });
    expect(spotifyText()).toBe('none');
  });

  it('shows Apple animated cover immediately when prioritizeSpotifyCanvas is on but Spotify is signed out', async () => {
    signedInState.current = false;
    useDesktopPreferences.setState({
      values: {
        ...DEFAULT_PREFERENCES,
        prioritizeSpotifyCanvas: true,
        canvasWithAnimatedCover: false,
      },
    });
    app = mount(CanvasHookHarness, { target });
    flushSync();

    await vi.waitFor(() => {
      expect(coverText()).toBe('apple:https://apple.example/cover.m3u8');
    });
    expect(spotifyText()).toBe('none');
    expect(searchSpotifyCanvas).not.toHaveBeenCalled();
  });

  it('uses both Spotify Canvas background and Apple animated album cover when canvasWithAnimatedCover is on', async () => {
    useDesktopPreferences.setState({
      values: {
        ...DEFAULT_PREFERENCES,
        prioritizeSpotifyCanvas: false,
        canvasWithAnimatedCover: true,
      },
    });
    app = mount(CanvasHookHarness, { target });
    flushSync();

    await vi.waitFor(() => {
      expect(coverText()).toBe('apple:https://apple.example/cover.m3u8');
      expect(spotifyText()).toBe('spotify:https://canvaz.scdn.co/canvas.mp4');
    });
  });

  it('suppresses both when animatedCoverArt is off or when Spotify backdrop is disabled', async () => {
    useDesktopPreferences.setState({
      values: {
        ...DEFAULT_PREFERENCES,
        canvasWithAnimatedCover: true,
        animatedCoverArt: true,
      },
    });
    const mounted = mount(CanvasHookHarness, { target });
    app = mounted;
    flushSync();

    await vi.waitFor(() => {
      expect(coverText()).toBe('apple:https://apple.example/cover.m3u8');
      expect(spotifyText()).toBe('spotify:https://canvaz.scdn.co/canvas.mp4');
    });

    mounted.setTrack({ spotifyEnabled: false });
    flushSync();
    expect(spotifyText()).toBe('none');
    expect(coverText()).toBe('apple:https://apple.example/cover.m3u8');

    useDesktopPreferences.setState({
      values: {
        ...DEFAULT_PREFERENCES,
        canvasWithAnimatedCover: true,
        animatedCoverArt: false,
      },
    });
    flushSync();
    expect(coverText()).toBe('none');
    expect(spotifyText()).toBe('none');
  });
});
