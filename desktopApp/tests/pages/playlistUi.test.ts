import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, unmount, flushSync, tick } from 'svelte';
import PlaylistPage from '@/pages/PlaylistPage.svelte';
import DetailHeader from '@/components/music/DetailHeader.svelte';
import TrackList from '@/components/music/TrackList.svelte';
import Artwork from '@/components/music/Artwork.svelte';
import Shelf from '@/components/music/Shelf.svelte';
import RecentsShelf from '@/components/music/RecentsShelf.svelte';
import HomePage from '../support/HomePageHarness.svelte';
import { usePlayer } from '@/state/player';
import { useSleepTimer } from '@/desktop/sleepTimer';
import type { HeaderInfo, Track, Shelf as ShelfData } from '@/data/music/types';

const actions = vi.hoisted(() => ({
  save: vi.fn(),
  liked: vi.fn(),
  disliked: vi.fn(),
  add: vi.fn(),
  remove: vi.fn(),
}));
const home = vi.hoisted(() => ({
  signedIn: true,
  editable: true,
  recent: {} as any,
  core: {} as any,
  releases: {} as any,
  discovery: {} as any,
  explore: {} as any,
  recentHook: vi.fn(),
  supplementHook: vi.fn(),
}));
vi.mock('@/data/music/queries', () => ({
  useSignedIn: () => ({
    get current() {
      return home.signedIn;
    },
  }),
  useHome: () => home.core,
  useExplore: () => home.explore,
  useYouTubeReady: () => ({ ready: true, missing: false, checking: false }),
  useHomeRecents: (enabled: boolean) => {
    home.recentHook(enabled);
    return home.recent;
  },
  useHomeSupplement: (id: string, enabled: boolean) => {
    home.supplementHook(id, enabled);
    return id === 'FEmusic_new_releases' ? home.releases : home.discovery;
  },
  usePlaylist: () => ({
    data: { pages: [{ header: { ...header, editable: home.editable }, tracks: [
      { ...track('duplicate'), setVideoId: 'first' }, { ...track('duplicate'), setVideoId: 'second' },
    ] }] },
  }),
  useRemoveFromPlaylist: () => ({ mutateAsync: actions.remove }),
  useSetListSaved: () => ({ mutate: actions.save, isPending: false }),
  useLikeStatus: () => ({ data: 'INDIFFERENT', isPending: false }),
  useSetLiked: () => ({ mutate: actions.liked }),
  useSetDisliked: () => ({ mutate: actions.disliked }),
  usePlaylistOptions: () => ({ isPending: false, isError: false, data: [] }),
  useAddToPlaylist: () => ({ mutate: actions.add, isPending: false }),
}));
vi.mock('@/desktop/musicVersions', () => ({ counterpartVersion: async () => null }));
vi.mock('@/state/player', async () => {
  const { createStore } = await import('zustand/vanilla');
  return {
    PLAYBACK_SPEED_CHOICES: [0.5, 0.75, 1, 1.25, 1.5, 2],
    getAudio: () => null,
    usePlayer: createStore(() => ({
      nowPlaying: null,
      status: 'idle',
      playbackRate: 1,
      shuffle: false,
      playTracks: vi.fn(),
      playTrack: vi.fn(),
      togglePlay: vi.fn(),
      playNext: vi.fn(),
      addToQueue: vi.fn(),
      setPlaybackRate: vi.fn(),
      reloadCurrentTrack: vi.fn(),
      replaceCurrentTrack: vi.fn(),
    })),
  };
});
vi.mock('@/desktop/sources', async () => {
  const { createStore } = await import('zustand/vanilla');
  return {
    useSources: createStore(() => ({ sources: [] })),
    playbackStreams: new Map(),
    sourceTracks: new Map(),
    requestQualityUpgrade: vi.fn(),
    qualityUpgradeSources: vi.fn(() => []),
    setOriginalBypassed: vi.fn(),
  };
});
vi.mock('@/desktop/deviceLibrary', async () => {
  const { createStore } = await import('zustand/vanilla');
  return {
    useDeviceLibrary: createStore(() => ({ local: [], jobs: [], cached: [], history: [] })),
    downloadTrack: vi.fn(),
    reportDeviceError: vi.fn(),
  };
});
vi.mock('@/data/music/api', () => ({ fetchRadio: vi.fn(), findArtistPageId: vi.fn() }));
vi.mock('@/shell/nowPlayingLinks', () => ({ albumPageFor: vi.fn() }));

const original = usePlayer.getState(),
  playTracks = vi.fn(),
  togglePlay = vi.fn(),
  playNext = vi.fn(),
  queue = vi.fn();
const track = (id: string): Track => ({
  videoId: id,
  title: `Song ${id}`,
  artists: [{ name: 'Credited Artist', id: 'UC-test' }],
  album: { name: 'Album', id: 'MPREb_test' },
  thumbnail: null,
  durationSec: 180,
  explicit: false,
  index: null,
  plays: null,
});
const source = { title: 'Playlist', type: 'playlist' as const, id: 'VL-test' };
const header: HeaderInfo = {
  title: 'Playlist',
  subtitle: 'Playlist · Private',
  meta: '3 songs',
  artists: [],
  description: 'A long playlist description. '.repeat(12),
  thumbnail: null,
  explicit: false,
  library: { playlistId: 'test', saved: true },
};
let app: ReturnType<typeof mount> | undefined, target: HTMLDivElement;
beforeEach(() => {
  target = document.createElement('div');
  target.id = 'scrollable-page';
  document.body.append(target);
  usePlayer.setState({
    ...original,
    nowPlaying: null,
    status: 'idle',
    playTracks,
    togglePlay,
    playNext,
    addToQueue: queue,
  });
  vi.clearAllMocks();
  localStorage.removeItem('bitchord.homeRecentsViewType');
  home.signedIn = true;
  home.editable = true;
  home.core = { data: { pages: [{ data: [] }] }, refetch: vi.fn() };
  home.recent = { data: { pages: [{ data: { tracks: [track('recent')] } }] }, refetch: vi.fn() };
  home.releases = { data: { shelves: [] }, refetch: vi.fn() };
  home.discovery = { data: { shelves: [] }, refetch: vi.fn() };
  home.explore = { data: [], refetch: vi.fn() };
});
afterEach(async () => {
  if (app) await unmount(app);
  app = undefined;
  target.remove();
  useSleepTimer.getState().cancel();
  usePlayer.setState(original);
  vi.useRealTimers();
});
function button(label: string, scope: ParentNode = target) {
  return [...scope.querySelectorAll<HTMLButtonElement>('button')].find(
    (b) => b.getAttribute('aria-label') === label || b.textContent?.trim() === label,
  )!;
}
function click(element: HTMLElement) {
  expect(element).toBeDefined();
  element.click();
  flushSync();
}

describe('playlist header and track interactions', () => {
  it('removes the selected playlist entry when a song appears twice', async () => {
    actions.remove.mockRejectedValueOnce(new Error('Edit failed')).mockResolvedValueOnce(undefined);
    app = mount(PlaylistPage, { target, props: { id: 'VL-test' } });
    flushSync();
    click(target.querySelectorAll<HTMLButtonElement>('[data-track-menu-trigger]')[1]!);
    click(button('Remove from Playlist', document));
    await vi.waitFor(() => {
      expect(document.querySelector('[role="alert"]')?.textContent).toContain('Edit failed');
    });
    click(button('Remove from Playlist', document));
    expect(actions.remove).toHaveBeenLastCalledWith({
      playlistId: 'VL-test', videoId: 'duplicate', setVideoId: 'second',
    });
    await vi.waitFor(() => expect(document.querySelector('[role="menu"]')).toBeNull());
  });
  it.each([[false, true, 'VL-test'], [true, false, 'VL-test'], [true, true, 'LM']] as const)(
    'hides playlist removal with signedIn=%s editable=%s id=%s',
    (signedIn, editable, id) => {
      home.signedIn = signedIn;
      home.editable = editable;
      app = mount(PlaylistPage, { target, props: { id } });
      flushSync();
      click(target.querySelector<HTMLButtonElement>('[data-track-menu-trigger]')!);
      expect(document.querySelector('[role="menu"]')).not.toBeNull();
      expect(document.querySelector('[role="menu"]')?.textContent).not.toContain('Remove from Playlist');
    },
  );
  it('places account Recents before core and supplementary Home shelves', () => {
    const shelf = (title: string) => ({
      title,
      layout: 'square',
      items: [],
      seeAll: null,
      strapline: null,
    });
    home.core.data.pages[0].data = [shelf('Listen again'), shelf('Recently played')];
    home.releases.data.shelves = [shelf('New releases')];
    home.discovery.data.shelves = [shelf('Listen again'), shelf('Explore')];
    app = mount(HomePage, { target });
    flushSync();
    expect([...target.querySelectorAll('h2')].map((el) => el.textContent?.trim())).toEqual([
      'Recents',
      'Find Your Mood',
      'Listen again',
      'New releases',
      'Explore',
    ]);
  });

  it('hides cached account Recents after sign-out', () => {
    home.signedIn = false;
    app = mount(HomePage, { target });
    flushSync();
    expect(target.textContent).not.toContain('Recents');
    expect(target.querySelector('[aria-label="Song recent"]')).toBeNull();
  });

  it('keeps Home additions out of Explore', () => {
    app = mount(HomePage, { target, props: { explore: true } });
    flushSync();
    expect(home.recentHook).toHaveBeenCalledWith(false);
    expect(home.supplementHook).toHaveBeenCalledWith('FEmusic_explore', false);
    expect(target.querySelector('[aria-label="Song recent"]')).toBeNull();
  });

  it('keeps the core feed visible while Recents is loading or fails', async () => {
    home.core.data.pages[0].data = [
      { title: 'Main feed', layout: 'square', items: [], seeAll: null, strapline: null },
    ];
    home.recent = { isLoading: true };
    app = mount(HomePage, { target });
    flushSync();
    expect(target.querySelector('section[aria-hidden="true"]')).not.toBeNull();
    expect(target.textContent).toContain('Main feed');
    await unmount(app);
    const retry = vi.fn();
    home.recent = { isError: true, refetch: retry };
    app = mount(HomePage, { target });
    flushSync();
    expect(target.textContent).toContain('Main feed');
    target.querySelector<HTMLButtonElement>('[role="alert"] button')!.click();
    expect(retry).toHaveBeenCalledOnce();
  });

  it('switches Recents layouts, persists the choice, and plays the selected song', async () => {
    app = mount(RecentsShelf, { target, props: { tracks: [track('recent')] } });
    flushSync();
    expect(target.querySelector('h2')?.textContent).toContain('Recents');
    const toggle = target.querySelector<HTMLButtonElement>('[aria-label="Show Recents as grid"]')!;
    toggle.focus();
    toggle.click();
    flushSync();
    expect(document.activeElement).toBe(toggle);
    expect(localStorage.getItem('bitchord.homeRecentsViewType')).toBe('grid');
    expect(target.querySelector('[aria-label="Show Recents as list"]')).not.toBeNull();
    target.querySelector<HTMLButtonElement>('[aria-label="Song recent"]')!.click();
    expect(usePlayer.getState().playTrack).toHaveBeenCalledWith(
      expect.objectContaining({ videoId: 'recent' }),
      { title: 'Recents', type: 'home' },
    );
    await unmount(app);
    app = mount(RecentsShelf, { target, props: { tracks: [track('recent')] } });
    flushSync();
    expect(target.querySelector('[aria-label="Show Recents as list"]')).not.toBeNull();
  });

  it('keeps Play, Shuffle, library save and description expansion functional in the original header', () => {
    const onPlay = vi.fn(),
      onShuffle = vi.fn();
    app = mount(DetailHeader, {
      target,
      props: { info: header, canPlay: true, onPlay, onShuffle },
    });
    flushSync();
    click(button('Play'));
    click(button('Shuffle'));
    expect(onPlay).toHaveBeenCalledOnce();
    expect(onShuffle).toHaveBeenCalledOnce();
    click(button('Remove from Library'));
    expect(actions.save).toHaveBeenCalledWith({ playlistId: 'test', saved: false });
    click(button('MORE'));
    expect(target.querySelector('.line-clamp-3')).toBeNull();
    expect(target.textContent).toContain(header.description);
  });
  it('disables header transport when a playlist has no playable songs', () => {
    app = mount(DetailHeader, {
      target,
      props: {
        info: { ...header, description: null },
        canPlay: false,
        onPlay: vi.fn(),
        onShuffle: vi.fn(),
      },
    });
    flushSync();
    expect(button('Play').disabled).toBe(true);
    expect(button('Shuffle').disabled).toBe(true);
  });
  it('preserves playlist queue context and selected position while filtering unavailable rows', () => {
    const tracks = [
      track('a'),
      { ...track('missing'), unavailable: 'missing' as const },
      { ...track('b'), artists: [] },
    ];
    app = mount(TrackList, {
      target,
      props: {
        tracks,
        source,
        fallbackArtwork: 'cover.jpg',
        fallbackArtists: [{ name: 'Fallback Artist', id: null }],
      },
    });
    flushSync();
    click(button('Play Song b'));
    expect(playTracks).toHaveBeenCalledWith(
      [
        expect.objectContaining({ videoId: 'a', thumbnail: 'cover.jpg' }),
        expect.objectContaining({ videoId: 'b', artists: [{ name: 'Fallback Artist', id: null }] }),
      ],
      1,
      source,
    );
    expect(button('Play Song missing').disabled).toBe(true);
    expect(target.querySelector('[data-unavailable="missing"]')?.textContent).toContain(
      'Not found',
    );
    expect(target.querySelectorAll('[role="columnheader"]').length).toBe(4);
  });
  it('toggles the current song instead of restarting the playlist', () => {
    const current = track('a');
    usePlayer.setState({
      nowPlaying: {
        videoId: 'a',
        title: current.title,
        artist: 'Credited Artist',
        artworkUrl: null,
        durationSec: 180,
        streamInfo: null,
        stream: null,
      },
      status: 'playing',
    });
    app = mount(TrackList, { target, props: { tracks: [current], source } });
    flushSync();
    click(button('Pause Song a'));
    expect(togglePlay).toHaveBeenCalledOnce();
    expect(playTracks).not.toHaveBeenCalled();
    expect(target.querySelector('[data-current]')).not.toBeNull();
  });
  it('plays a song row on one click and ignores the second click of a double-click', () => {
    app = mount(TrackList, { target, props: { tracks: [track('a'), track('b')], source } });
    flushSync();
    const title = [...target.querySelectorAll<HTMLElement>('[role="row"] span')].find(
      (element) => element.textContent === 'Song b',
    )!;
    title.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    flushSync();
    expect(playTracks).toHaveBeenCalledOnce();
    expect(playTracks).toHaveBeenCalledWith(expect.any(Array), 1, source);
    title.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
    title.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, detail: 2 }));
    expect(playTracks).toHaveBeenCalledOnce();
  });

  it('keeps artist links, unavailable rows and menu clicks from starting playback', () => {
    app = mount(TrackList, {
      target,
      props: { tracks: [track('a'), { ...track('missing'), unavailable: 'missing' }], source },
    });
    flushSync();
    const artistLink = target.querySelector<HTMLElement>('[role="row"] a')!;
    click(artistLink);
    click(target.querySelector<HTMLElement>('[data-unavailable="missing"]')!);
    click(button('More options for Song a'));
    expect(playTracks).not.toHaveBeenCalled();
    expect(togglePlay).not.toHaveBeenCalled();
  });
  it('opens row actions by keyboard and routes queue and sleep timer choices to existing stores', async () => {
    const current = track('a');
    app = mount(TrackList, { target, props: { tracks: [current], source } });
    flushSync();
    const row = target.querySelector<HTMLElement>('[role="rowgroup"] [role="row"]')!;
    row.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true, cancelable: true }),
    );
    flushSync();
    expect(document.querySelector('[role="menu"]')).not.toBeNull();
    click(button('Play Next', document));
    expect(playNext).toHaveBeenCalledWith([current]);
    click(button('More options for Song a'));
    click(
      [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) =>
        b.textContent?.includes('Sleep Timer'),
      )!,
    );
    click(button('End of this track', document));
    expect(useSleepTimer.getState().afterTrack).toBe(true);
    await unmount(app);
    app = undefined;
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });
  it('cancels the artwork retry timer when its component unmounts', async () => {
    vi.useFakeTimers();
    app = mount(Artwork, { target, props: { url: 'https://example.test/art.jpg' } });
    flushSync();
    const image = target.querySelector('img')!;
    image.dispatchEvent(new Event('error'));
    flushSync();
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    await unmount(app);
    app = undefined;
    expect(vi.getTimerCount()).toBe(0);
  });
  it('mounts restored shelf columns before scrolling and keeps a focused card mounted', async () => {
    const bounds = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 224,
      height: 224,
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 224,
      bottom: 224,
      toJSON: () => ({}),
    });
    const restored = vi.fn();
    const scroll = vi.spyOn(HTMLElement.prototype, 'scrollTo').mockImplementation(function (
      this: HTMLElement,
      options: ScrollToOptions | number,
    ) {
      // A saved position must already have nearby snap targets in the DOM.
      expect(this.querySelector('[aria-posinset="52"]')).not.toBeNull();
      this.scrollLeft = typeof options === 'number' ? options : (options.left ?? 0);
    });
    const shelf: ShelfData = {
      title: 'Albums',
      layout: 'square',
      strapline: null,
      seeAll: null,
      items: Array.from({ length: 403 }, (_, i) => ({
        kind: 'album',
        id: `album-${i}`,
        title: `Album ${i}`,
        subtitle: '',
        artists: [],
        album: null,
        wide: false,
        thumbnail: null,
        durationSec: null,
        explicit: false,
      })),
    };
    try {
      app = mount(Shelf, {
        target,
        props: { shelf, initialScrollLeft: 12000, onScroll: restored },
      });
      flushSync();
      await tick();
      flushSync();
      expect(scroll).toHaveBeenCalledWith({ left: 12000, behavior: 'instant' });
      expect(restored).toHaveBeenLastCalledWith(12000);
      expect(restored).not.toHaveBeenCalledWith(0);
      const list = target.querySelector('ul')!;
      const card = list.querySelector<HTMLButtonElement>('[data-shelf-item] button')!;
      card.focus();
      flushSync();
      list.scrollLeft = 50000;
      list.dispatchEvent(new Event('scroll'));
      flushSync();
      expect(card.isConnected).toBe(true);
      expect(document.activeElement).toBe(card);
      expect(list.querySelectorAll('[data-shelf-item]').length).toBeLessThan(16);
    } finally {
      bounds.mockRestore();
      scroll.mockRestore();
    }
  });
});
