import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { state } from '@/lib/reactivity.svelte';

const { signedIn, fetchTrackMotion, searchTidalTrack, searchCommunityTrack, searchSpotifyCanvas } =
  vi.hoisted(() => ({
    signedIn: { current: true },
    fetchTrackMotion: vi.fn(async () => ({
      url: 'https://apple.example/cover.mp4',
      fallbackUrl: null,
    })),
    searchTidalTrack: vi.fn(async () => null),
    searchCommunityTrack: vi.fn(async () => null),
    searchSpotifyCanvas: vi.fn(async () => ({
      url: 'https://canvaz.scdn.co/canvas.mp4',
      fallbackUrl: null,
      title: 'Song',
      artist: 'Artist',
      album: 'Album',
      source: 'spotify' as const,
    })),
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

vi.mock('@/shell/MeshBackdrop.svelte', () => ({ default: () => null }));
vi.mock('@/shell/Scrubber.svelte', () => ({ default: () => null }));
vi.mock('@/shell/LyricsPanel.svelte', () => ({ default: () => null }));
vi.mock('@/shell/UpNext.svelte', () => ({ default: () => null }));
vi.mock('@/shell/Credits.svelte', () => ({ default: () => null }));
vi.mock('@/shell/PageLink.svelte', () => ({ default: () => null }));
vi.mock('@/shell/NerdStats.svelte', () => ({ default: () => null }));
vi.mock('@/shell/ExpandedPlayerControls.svelte', () => ({ default: () => null }));
vi.mock('@/shell/VideoQuality.svelte', () => ({ default: () => null }));
vi.mock('@/desktop/DesktopPlayerActions.svelte', () => ({ default: () => null }));
vi.mock('@/desktop/AudioOutputDialog.svelte', () => ({ default: () => null }));
vi.mock('@/desktop/AudioPipelineDialog.svelte', () => ({ default: () => null }));
vi.mock('@/desktop/CurrentLyricStrip.svelte', () => ({ default: () => null }));
vi.mock('@/desktop/StreamQualityLabel.svelte', () => ({ default: () => null }));
vi.mock('@/desktop/PlayerOverlay.svelte', () => ({ default: () => null }));
vi.mock('@/desktop/PlayerDragHandle.svelte', () => ({ default: () => null }));
vi.mock('@/pages/ListenTogetherPage.svelte', () => ({ default: () => null }));
vi.mock('@/components/music/FavoriteButton.svelte', () => ({ default: () => null }));
vi.mock('@/components/music/DislikeButton.svelte', () => ({ default: () => null }));
vi.mock('@/components/music/TrackMenu.svelte', () => ({ default: () => null }));
vi.mock('@/components/music/ExplicitBadge.svelte', () => ({ default: () => null }));
vi.mock('@/components/icons/Transport.svelte', () => ({ default: () => null }));
vi.mock('@/shell/nowPlayingLinks', () => ({ albumPageFor: vi.fn() }));
vi.mock('@/desktop/artworkFlight', () => ({
  cancelArtworkFlight: vi.fn(),
  dragArtwork: vi.fn(),
  flyArtworkClose: vi.fn(),
  flyArtworkOpen: vi.fn(),
  settleArtworkDrag: vi.fn(),
}));
vi.mock('@/desktop/playerDrag', () => ({ playerDrag: () => ({ destroy() {} }) }));

import DesktopNowPlayingHarness from '../support/DesktopNowPlayingHarness.svelte';
import { queryClient } from '@/lib/queryClient';
import { clearCanvasCacheForTests } from '@/data/canvas/repository';
import {
  DEFAULT_PREFERENCES,
  useDesktopPreferences,
  usePlatformStatus,
} from '@/desktop/preferences';
import { useSpotifySettings } from '@/data/spotify/canvas';
import { autoMixVisualFeed } from '@/playback/automix/visualFeed';
import { usePlayer } from '@/state/player';
import { useVideo } from '@/state/video';
import type { Track } from '@/data/music/types';

const initialPlayer = usePlayer.getState();
let target: HTMLDivElement;
let app: ReturnType<typeof mount> | undefined;

const track: Track = {
  videoId: 'track-1',
  title: 'Song',
  artists: [{ name: 'Artist', id: null }],
  album: { name: 'Album', id: 'alb-1' },
  durationSec: 200,
  explicit: false,
  thumbnail: 'https://img.example/art.jpg',
  index: null,
  plays: null,
};

beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});

  target = document.createElement('div');
  document.body.append(target);
  signedIn.current = true;
  signedInState.current = true;
  useSpotifySettings.setState({ canvas: true });
  usePlatformStatus.setState({
    status: { metered: false, outputName: 'Speakers', outputKind: 'speaker' },
  });
  useVideo.setState({ videoId: null });
  usePlayer.setState({
    queue: [{ entryId: 'e-1', track, tier: 'context', source: null }],
    index: 0,
    status: 'playing',
    nowPlaying: {
      videoId: track.videoId,
      title: track.title,
      artist: 'Artist',
      artworkUrl: track.thumbnail,
      durationSec: 200,
      stream: null,
      streamInfo: null,
    },
  });
});

afterEach(async () => {
  if (app) await unmount(app);
  app = undefined;
  target.remove();
  usePlayer.setState(initialPlayer);
  useVideo.setState({ videoId: null });
  autoMixVisualFeed.resetForTests();
  queryClient.clear();
  clearCanvasCacheForTests();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('DesktopNowPlaying Spotify Canvas background & cover separation', () => {
  it('places Spotify Canvas in the background (fading in when ready) and never inside the album art', async () => {
    useDesktopPreferences.setState({
      values: {
        ...DEFAULT_PREFERENCES,
        prioritizeSpotifyCanvas: true,
        canvasWithAnimatedCover: false,
      },
    });
    app = mount(DesktopNowPlayingHarness, { target });
    flushSync();

    await vi.waitFor(() => {
      expect(target.querySelector('[data-spotify-canvas-backdrop]')).not.toBeNull();
    });

    const backdrop = target.querySelector<HTMLElement>('[data-spotify-canvas-backdrop]')!;
    const bgVideo = backdrop.querySelector('video')!;
    const expandedArt = target.querySelector<HTMLElement>('[data-player-artwork="expanded"]')!;

    expect(bgVideo.src).toBe('https://canvaz.scdn.co/canvas.mp4');
    expect(expandedArt.querySelector('video')).toBeNull();
    expect(backdrop.dataset.ready).toBeUndefined();

    bgVideo.dispatchEvent(new Event('loadeddata'));
    flushSync();
    expect(backdrop.dataset.ready).toBe('true');
  });

  it('plays both Spotify Canvas in the background and Apple animated album art simultaneously when enabled', async () => {
    useDesktopPreferences.setState({
      values: {
        ...DEFAULT_PREFERENCES,
        prioritizeSpotifyCanvas: false,
        canvasWithAnimatedCover: true,
      },
    });
    app = mount(DesktopNowPlayingHarness, { target });
    flushSync();

    await vi.waitFor(() => {
      expect(target.querySelector('[data-spotify-canvas-backdrop] video')).not.toBeNull();
      expect(target.querySelector('[data-player-artwork="expanded"] video')).not.toBeNull();
    });

    const bgVideo = target.querySelector<HTMLVideoElement>('[data-spotify-canvas-backdrop] video')!;
    const artVideo = target.querySelector<HTMLVideoElement>(
      '[data-player-artwork="expanded"] video',
    )!;

    expect(bgVideo.src).toBe('https://canvaz.scdn.co/canvas.mp4');
    expect(artVideo.src).toBe('https://apple.example/cover.mp4');
    expect(artVideo).not.toBe(bgVideo);
  });

  it('does not render Spotify Canvas in the background while a music video is active', async () => {
    useDesktopPreferences.setState({
      values: {
        ...DEFAULT_PREFERENCES,
        prioritizeSpotifyCanvas: true,
        canvasWithAnimatedCover: true,
      },
    });
    useVideo.setState({ videoId: track.videoId });
    app = mount(DesktopNowPlayingHarness, { target });
    flushSync();

    await Promise.resolve();
    expect(target.querySelector('[data-spotify-canvas-backdrop]')).toBeNull();
    expect(searchSpotifyCanvas).not.toHaveBeenCalled();
  });
});

describe('DesktopNowPlaying v1.10 track slide & AutoMix cover dissolve', () => {
  const track2: Track = {
    videoId: 'track-2',
    title: 'Second Song',
    artists: [{ name: 'Second Artist', id: null }],
    album: { name: 'Second Album', id: 'alb-2' },
    durationSec: 210,
    explicit: true,
    thumbnail: 'https://img.example/art-2.jpg',
    index: null,
    plays: null,
  };

  function setupTwoTrackQueue() {
    usePlayer.setState({
      queue: [
        { entryId: 'e-1', track, tier: 'context', source: null },
        { entryId: 'e-2', track: track2, tier: 'context', source: null },
      ],
      index: 0,
      status: 'playing',
      lastTransition: { kind: 'none', seq: 0 },
      nowPlaying: {
        videoId: track.videoId,
        title: track.title,
        artist: 'Artist',
        artworkUrl: track.thumbnail,
        durationSec: 200,
        stream: null,
        streamInfo: null,
      },
    });
  }

  it('slides artwork and title+artist left/right with masked edges on next and previous, keeping a single expanded artwork', () => {
    vi.useFakeTimers();
    useDesktopPreferences.setState({ values: { ...DEFAULT_PREFERENCES } });
    setupTwoTrackQueue();
    app = mount(DesktopNowPlayingHarness, { target });
    flushSync();

    const artTrack = target.querySelector<HTMLElement>('.desktop-art-track')!;
    const infoViewport = target.querySelector<HTMLElement>('.desktop-track-info-viewport')!;
    expect(artTrack.dataset.sliding).toBeUndefined();
    expect(infoViewport.dataset.sliding).toBeUndefined();

    // Forward -> Next
    usePlayer.setState({
      index: 1,
      lastTransition: { kind: 'next', seq: 1 },
      nowPlaying: {
        videoId: track2.videoId,
        title: track2.title,
        artist: 'Second Artist',
        artworkUrl: track2.thumbnail,
        durationSec: 210,
        stream: null,
        streamInfo: null,
      },
    });
    flushSync();

    expect(artTrack.dataset.sliding).toBe('true');
    expect(infoViewport.dataset.sliding).toBe('true');
    expect(target.querySelector('.desktop-art-slide.is-outgoing.is-next')).not.toBeNull();
    expect(target.querySelector('.desktop-art-slide.is-current.is-anim-in.is-next')).not.toBeNull();
    expect(target.querySelector('.desktop-track-info-slide.is-outgoing.is-next')).not.toBeNull();
    expect(
      target.querySelectorAll('[data-player-artwork="expanded"]'),
    ).toHaveLength(1);

    vi.advanceTimersByTime(400);
    flushSync();
    expect(artTrack.dataset.sliding).toBeUndefined();
    expect(infoViewport.dataset.sliding).toBeUndefined();
    expect(target.querySelector('.desktop-art-slide.is-outgoing')).toBeNull();

    // Backward -> Previous
    usePlayer.setState({
      index: 0,
      lastTransition: { kind: 'previous', seq: 2 },
      nowPlaying: {
        videoId: track.videoId,
        title: track.title,
        artist: 'Artist',
        artworkUrl: track.thumbnail,
        durationSec: 200,
        stream: null,
        streamInfo: null,
      },
    });
    flushSync();

    expect(artTrack.dataset.sliding).toBe('true');
    expect(infoViewport.dataset.sliding).toBe('true');
    expect(target.querySelector('.desktop-art-slide.is-outgoing.is-prev')).not.toBeNull();
    expect(target.querySelector('.desktop-track-info-slide.is-outgoing.is-prev')).not.toBeNull();
  });

  it('dissolves artwork during AutoMix without triggering left/right slide and honors preference & cancel cleanup', () => {
    vi.useFakeTimers();
    useDesktopPreferences.setState({
      values: {
        ...DEFAULT_PREFERENCES,
        automixArtTransition: true,
        automixMiniArtTransition: true,
      },
    });
    setupTwoTrackQueue();
    usePlayer.setState({ automix: true });
    app = mount(DesktopNowPlayingHarness, { target });
    flushSync();

    const gen = autoMixVisualFeed.arm(
      { entryId: 'e-1', videoId: track.videoId, artworkUrl: track.thumbnail },
      { entryId: 'e-2', videoId: track2.videoId, artworkUrl: track2.thumbnail },
      10,
      20,
    );
    vi.advanceTimersByTime(2000);
    autoMixVisualFeed.start(gen, 10, 20);
    autoMixVisualFeed.swap(gen, 15, 20);
    autoMixVisualFeed.advance(gen, 16.4, 20);

    usePlayer.setState({
      index: 1,
      lastTransition: { kind: 'automix', seq: 1 },
      nowPlaying: {
        videoId: track2.videoId,
        title: track2.title,
        artist: 'Second Artist',
        artworkUrl: track2.thumbnail,
        durationSec: 210,
        stream: null,
        streamInfo: null,
      },
    });
    flushSync();

    // AutoMix swap must not trigger left/right slide.
    expect(target.querySelector<HTMLElement>('.desktop-art-track')?.dataset.sliding).toBeUndefined();
    expect(target.querySelector('.desktop-art-slide.is-outgoing')).toBeNull();

    // Both main expanded art and mini LCD art render the AutoMix dissolve layers.
    const expandedPlainBefore = target.querySelector<HTMLImageElement>(
      '[data-player-artwork="expanded"] [data-automix-plain]',
    );
    expect(expandedPlainBefore).not.toBeNull();
    expect(target.querySelector('[data-player-artwork="expanded"] [data-automix-outgoing]')).not.toBeNull();
    expect(target.querySelector('[data-player-artwork="expanded"] [data-automix-reveal]')).not.toBeNull();
    expect(target.querySelector('[data-player-artwork="mini"] [data-automix-outgoing]')).not.toBeNull();
    expect(target.querySelector('[data-player-artwork="mini"] [data-automix-reveal]')).not.toBeNull();

    // Completing the dissolve removes the overlay while keeping the exact same destination <img> mounted.
    autoMixVisualFeed.complete(gen);
    flushSync();
    expect(target.querySelector('[data-player-artwork="expanded"] [data-automix-outgoing]')).toBeNull();
    expect(
      target.querySelector<HTMLImageElement>('[data-player-artwork="expanded"] [data-automix-plain]'),
    ).toBe(expandedPlainBefore);

    // Re-arm and start a new dissolve to verify preference toggle & cancel cleanup.
    const gen2 = autoMixVisualFeed.arm(
      { entryId: 'e-2', videoId: track2.videoId, artworkUrl: track2.thumbnail },
      { entryId: 'e-1', videoId: track.videoId, artworkUrl: track.thumbnail },
      25,
      35,
    );
    vi.advanceTimersByTime(2000);
    autoMixVisualFeed.start(gen2, 25, 35);
    autoMixVisualFeed.swap(gen2, 30, 35);
    autoMixVisualFeed.advance(gen2, 31.4, 35);
    usePlayer.setState({
      index: 0,
      lastTransition: { kind: 'automix', seq: 2 },
      nowPlaying: {
        videoId: track.videoId,
        title: track.title,
        artist: 'Artist',
        artworkUrl: track.thumbnail,
        durationSec: 200,
        stream: null,
        streamInfo: null,
      },
    });
    flushSync();

    // Toggling off the preference removes the dissolve immediately.
    useDesktopPreferences.setState({
      values: {
        ...DEFAULT_PREFERENCES,
        automixArtTransition: false,
        automixMiniArtTransition: true,
      },
    });
    flushSync();
    expect(target.querySelector('[data-player-artwork="expanded"] [data-automix-outgoing]')).toBeNull();
    expect(target.querySelector('[data-player-artwork="mini"] [data-automix-outgoing]')).not.toBeNull();

    // Cancelling the feed tears down remaining dissolve layers.
    autoMixVisualFeed.cancel(gen2);
    flushSync();
    expect(target.querySelector('[data-player-artwork="mini"] [data-automix-outgoing]')).toBeNull();
  });

  it('shows the cached low-res placeholder behind full-screen artwork and fades in the high-res image on load', () => {
    vi.useFakeTimers();
    useDesktopPreferences.setState({ values: { ...DEFAULT_PREFERENCES } });
    const resizableUrl = 'https://lh3.googleusercontent.com/cover=w1200-h1200-l90-rj';
    usePlayer.setState({
      queue: [
        {
          entryId: 'e-res',
          track: { ...track, thumbnail: resizableUrl },
          tier: 'context',
          source: null,
        },
      ],
      index: 0,
      status: 'playing',
      nowPlaying: {
        videoId: track.videoId,
        title: track.title,
        artist: 'Artist',
        artworkUrl: resizableUrl,
        durationSec: 200,
        stream: null,
        streamInfo: null,
      },
    });
    app = mount(DesktopNowPlayingHarness, { target });
    flushSync();

    const lowRes = target.querySelector<HTMLImageElement>(
      '[data-player-artwork="expanded"] [data-automix-lowres]',
    );
    const highRes = target.querySelector<HTMLImageElement>(
      '[data-player-artwork="expanded"] [data-automix-plain]',
    );
    expect(lowRes).not.toBeNull();
    expect(lowRes?.src).toContain('=w120-h120-l90-rj');
    expect(highRes).not.toBeNull();
    expect(highRes?.style.opacity).toBe('0');

    highRes!.dispatchEvent(new Event('load'));
    flushSync();
    expect(highRes?.style.opacity).toBe('1');

    vi.advanceTimersByTime(300);
    flushSync();
    expect(
      target.querySelector('[data-player-artwork="expanded"] [data-automix-lowres]'),
    ).toBeNull();
  });

  it('suppresses directional slide animations when reduceAnimation is enabled', () => {
    useDesktopPreferences.setState({
      values: { ...DEFAULT_PREFERENCES, reduceAnimation: true },
    });
    setupTwoTrackQueue();
    app = mount(DesktopNowPlayingHarness, { target });
    flushSync();

    usePlayer.setState({
      index: 1,
      lastTransition: { kind: 'next', seq: 1 },
      nowPlaying: {
        videoId: track2.videoId,
        title: track2.title,
        artist: 'Second Artist',
        artworkUrl: track2.thumbnail,
        durationSec: 210,
        stream: null,
        streamInfo: null,
      },
    });
    flushSync();

    expect(target.querySelector<HTMLElement>('.desktop-art-track')?.dataset.sliding).toBeUndefined();
    expect(target.querySelector<HTMLElement>('.desktop-track-info-viewport')?.dataset.sliding).toBeUndefined();
    expect(target.querySelector('.desktop-art-slide.is-outgoing')).toBeNull();
  });
});
