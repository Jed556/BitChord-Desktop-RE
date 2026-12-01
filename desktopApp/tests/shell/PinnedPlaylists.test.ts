import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';

const ytPlaylists = [
  {
    kind: 'playlist' as const,
    id: 'VLPL_1',
    title: 'Phonk',
    subtitle: '',
    artists: [],
    album: null,
    thumbnail: null,
    wide: false,
    durationSec: null,
    explicit: false,
  },
  {
    kind: 'playlist' as const,
    id: 'VLPL_2',
    title: 'taste',
    subtitle: '',
    artists: [],
    album: null,
    thumbnail: null,
    wide: false,
    durationSec: null,
    explicit: false,
  },
  {
    kind: 'playlist' as const,
    id: 'VLPL_3',
    title: 'Favorite Songs',
    subtitle: '',
    artists: [],
    album: null,
    thumbnail: null,
    wide: false,
    durationSec: null,
    explicit: false,
  },
];

const playlistOptions = [
  { playlistId: 'PL_1', title: 'Phonk' },
  { playlistId: 'PL_2', title: 'taste' },
  { playlistId: 'PL_3', title: 'Favorite Songs' },
];

const spotifyPlaylists = [
  { id: 'sp-1', name: 'Chill Vibes', owner: 'Jed556', imageUrl: null },
  { id: 'sp-2', name: 'Late Night', owner: 'Jed556', imageUrl: null },
];

vi.mock('@/desktop/api', () => ({
  desktop: true,
  invoke: vi.fn(),
  readStore: vi.fn(async () => null),
  writeStore: vi.fn(async () => {}),
}));
vi.mock('@/data/music/queries', () => ({
  useYouTubeReady: () => ({ checking: false, ready: true, missing: false }),
  useSignedIn: () => ({ current: true }),
  useLibraryPlaylists: () => ({ data: ytPlaylists, isLoading: false, isError: false }),
  useLikeStatus: () => ({ data: 'INDIFFERENT', isPending: false }),
  useSetLiked: () => ({ mutate: vi.fn() }),
  useSetDisliked: () => ({ mutate: vi.fn() }),
  usePlaylistOptions: () => ({ data: playlistOptions, isPending: false, isError: false }),
  useAddToPlaylist: () => ({ mutate: vi.fn(), isPending: false }),
  libraryQuery: vi.fn(),
}));
vi.mock('@/data/spotify/queries', () => ({
  useSpotifyPlaylists: () => ({ data: spotifyPlaylists, isLoading: false, isError: false }),
}));
vi.mock('@/extension/useYtAuth', () => ({
  useYtAuth: () => ({
    current: {
      state: 'ready',
      auth: {
        browserSignedIn: true,
        connected: true,
        signedIn: true,
        accounts: [],
        active: { id: 'UC_ME', name: 'Jed556', avatarUrl: null, brand: false },
        problem: null,
      },
    },
  }),
  useSelectChannel: () => ({ mutate: vi.fn(), isPending: false, error: null }),
  useSetConnected: () => ({ mutate: vi.fn(), isPending: false, error: null }),
}));
vi.mock('@/extension/useSpotifyAuth', () => ({
  useSpotifySignedIn: () => ({ current: true }),
}));

import { playlistPinKey, sortWithPinned, usePinnedPlaylists } from '@/state/pinnedPlaylists';
import TrackMenuContent from '@/components/music/TrackMenuContent.svelte';
import Sidebar from '@/shell/Sidebar.svelte';

describe('pinned playlists', () => {
  let app: ReturnType<typeof mount> | undefined;
  let target: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1200 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
    localStorage.removeItem('bitchord:pinned-playlists');
    usePinnedPlaylists.setState({ pinned: [] });
    target = document.createElement('div');
    document.body.append(target);
  });

  afterEach(async () => {
    if (app) await unmount(app);
    app = undefined;
    target.remove();
    localStorage.removeItem('bitchord:pinned-playlists');
    usePinnedPlaylists.setState({ pinned: [] });
    vi.unstubAllGlobals();
  });

  function openContextMenu(anchor: Element) {
    anchor.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: 100,
        clientY: 200,
      }),
    );
    flushSync();
    return document.body.querySelector<HTMLElement>('[role="menu"]');
  }

  function clickMenuAction(menu: HTMLElement, label: string) {
    const item = [...menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((el) =>
      el.textContent?.includes(label),
    );
    expect(item, `expected menuitem "${label}"`).toBeDefined();
    item!.click();
    flushSync();
  }

  function sidebarYtPlaylistLinks() {
    return [...target.querySelectorAll<HTMLAnchorElement>('a[href^="#/playlist/"]')];
  }

  function sidebarSpotifyPlaylistLinks() {
    return [...target.querySelectorAll<HTMLAnchorElement>('a[href^="#/spotify-playlist/"]')];
  }

  it('persists normalized pinned keys and sorts pinned items first across VL and raw IDs', () => {
    expect(playlistPinKey('playlist', 'VLPL_3')).toBe(playlistPinKey('playlist', 'PL_3'));

    usePinnedPlaylists.getState().pin('playlist', 'VLPL_3');
    usePinnedPlaylists.getState().pin('playlist', 'VLPL_2');

    expect(usePinnedPlaylists.getState().pinned).toEqual([
      playlistPinKey('playlist', 'PL_3'),
      playlistPinKey('playlist', 'PL_2'),
    ]);
    expect(JSON.parse(localStorage.getItem('bitchord:pinned-playlists') ?? '[]')).toEqual([
      'playlist:PL_3',
      'playlist:PL_2',
    ]);

    const sortedSidebar = sortWithPinned(
      ytPlaylists,
      'playlist',
      (p) => p.id,
      usePinnedPlaylists.getState().pinned,
    );
    expect(sortedSidebar.map((p) => p.title)).toEqual(['Favorite Songs', 'taste', 'Phonk']);

    const sortedOptions = sortWithPinned(
      playlistOptions,
      'playlist',
      (p) => p.playlistId,
      usePinnedPlaylists.getState().pinned,
    );
    expect(sortedOptions.map((p) => p.title)).toEqual(['Favorite Songs', 'taste', 'Phonk']);

    usePinnedPlaylists.getState().unpin('playlist', 'VLPL_3');
    expect(usePinnedPlaylists.getState().pinned).toEqual(['playlist:PL_2']);
  });

  it('pins and unpins YouTube playlists from the sidebar context menu and swaps the left icon', () => {
    app = mount(Sidebar, { target });
    flushSync();

    expect(sidebarYtPlaylistLinks().map((a) => a.textContent?.trim())).toEqual([
      'Phonk',
      'taste',
      'Favorite Songs',
    ]);
    expect(target.querySelector('[data-icon="list-pin"]')).toBeNull();

    const favLink = sidebarYtPlaylistLinks().find((a) => a.textContent?.includes('Favorite Songs'))!;
    const menu = openContextMenu(favLink)!;
    expect(menu).not.toBeNull();
    expect(menu.textContent).toContain('Pin to Top');
    clickMenuAction(menu, 'Pin to Top');

    const reordered = sidebarYtPlaylistLinks();
    expect(reordered.map((a) => a.textContent?.trim())).toEqual([
      'Favorite Songs',
      'Phonk',
      'taste',
    ]);
    expect(reordered[0]?.querySelector('[data-icon="list-pin"]')).not.toBeNull();
    expect(reordered[1]?.querySelector('[data-icon="list-pin"]')).toBeNull();
    expect(JSON.parse(localStorage.getItem('bitchord:pinned-playlists') ?? '[]')).toEqual([
      'playlist:PL_3',
    ]);

    const pinnedMenu = openContextMenu(reordered[0]!)!;
    expect(pinnedMenu.textContent).toContain('Unpin');
    clickMenuAction(pinnedMenu, 'Unpin');

    expect(sidebarYtPlaylistLinks().map((a) => a.textContent?.trim())).toEqual([
      'Phonk',
      'taste',
      'Favorite Songs',
    ]);
    expect(target.querySelector('[data-icon="list-pin"]')).toBeNull();
    expect(localStorage.getItem('bitchord:pinned-playlists')).toBeNull();
  });

  it('does not offer Pin to Top on Liked Music', () => {
    app = mount(Sidebar, { target });
    flushSync();

    const likedLink = target.querySelector<HTMLAnchorElement>('a[href="#/liked"]')!;
    const menu = openContextMenu(likedLink)!;
    expect(menu).not.toBeNull();
    expect(menu.textContent).not.toContain('Pin to Top');
    expect(menu.textContent).not.toContain('Unpin');
  });

  it('pins Spotify playlists to the top of the Spotify section with the ListPin icon', () => {
    app = mount(Sidebar, { target });
    flushSync();

    const lateNight = sidebarSpotifyPlaylistLinks().find((a) =>
      a.textContent?.includes('Late Night'),
    )!;
    const menu = openContextMenu(lateNight)!;
    clickMenuAction(menu, 'Pin to Top');

    const reordered = sidebarSpotifyPlaylistLinks();
    expect(reordered.map((a) => a.textContent?.trim())).toEqual(['Late Night', 'Chill Vibes']);
    expect(reordered[0]?.querySelector('[data-icon="list-pin"]')).not.toBeNull();
    expect(reordered[1]?.querySelector('[data-icon="list-pin"]')).toBeNull();
  });

  it('sorts pinned playlists to the top of the Add to Playlist menu with the ListPin icon', () => {
    usePinnedPlaylists.getState().pin('playlist', 'VLPL_3');
    app = mount(TrackMenuContent, {
      target,
      props: {
        track: {
          videoId: 'vid-1',
          title: 'Test Track',
          artists: [{ name: 'Test Artist', id: null }],
          album: null,
          durationSec: 180,
          explicit: false,
          thumbnail: null,
          index: null,
          plays: null,
        },
        onClose: vi.fn(),
        onOpenInfo: vi.fn(),
      },
    });
    flushSync();

    clickMenuAction(target, 'Add to Playlist');

    const items = [...target.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].filter(
      (el) => !el.textContent?.includes('Back'),
    );
    expect(items.map((el) => el.textContent?.trim())).toEqual([
      'Favorite Songs',
      'Phonk',
      'taste',
    ]);
    expect(items[0]?.querySelector('[data-icon="list-pin"]')).not.toBeNull();
    expect(items[1]?.querySelector('[data-icon="list-pin"]')).toBeNull();
    expect(items[2]?.querySelector('[data-icon="list-pin"]')).toBeNull();
  });
});
