import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';

vi.mock('@/desktop/api', () => ({
  desktop: true,
  invoke: vi.fn(),
  readStore: vi.fn(async () => null),
  writeStore: vi.fn(async () => {}),
}));
vi.mock('@/desktop/deviceLibrary', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/desktop/deviceLibrary')>();
  return {
    ...actual,
    downloadTrack: vi.fn(async () => {}),
    pauseDownload: vi.fn(async () => {}),
    removeDownload: vi.fn(async () => {}),
    scanLocal: vi.fn(async () => {}),
  };
});
vi.mock('@/data/music/queries', () => ({
  useYouTubeReady: () => ({ checking: false, ready: true, missing: false }),
  useSignedIn: () => ({ current: true }),
  useLibraryPlaylists: () => ({ data: [], isLoading: false, isError: false }),
  useLibrary: (section: string) => {
    const item = (id: string, title: string, kind: 'playlist' | 'album' | 'artist') => ({
      kind,
      id,
      title,
      subtitle: kind,
      artists: [],
      album: null,
      thumbnail: null,
      wide: false,
      durationSec: null,
      explicit: false,
    });
    const grid =
      section === 'playlists'
        ? [item('LM', 'Liked Music', 'playlist')]
        : section === 'albums'
          ? [item('MPREb_1', 'Test Album', 'album')]
          : section === 'artists'
            ? [item('UC_1', 'Test Artist', 'artist')]
            : section === 'subscriptions'
              ? [item('UC_2', 'Subscribed Channel', 'artist')]
              : [];
    return {
      isLoading: false,
      isError: false,
      data: {
        pages: [{ data: { title: section, grid, shelves: [], tracks: [] }, next: null }],
      },
    };
  },
}));
vi.mock('@/data/spotify/queries', () => ({
  useSpotifyPlaylists: () => ({ data: [], isLoading: false, isError: false }),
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
vi.mock('@/lib/meshPalette', () => ({
  meshPalette: vi.fn(async () => [[120, 20, 24]]),
}));

import { downloadTrack, removeDownload, useDeviceLibrary } from '@/desktop/deviceLibrary';
import { useListeningStats } from '@/desktop/listeningStats';
import { useDesktopPreferences, validatePreferences } from '@/desktop/preferences';
import { parseRoute, route } from '@/routes';
import Sidebar from '@/shell/Sidebar.svelte';
import LibraryPage from '@/pages/LibraryPage.svelte';
import DevicePage from '@/pages/DevicePage.svelte';

let app: ReturnType<typeof mount> | undefined;
let target: HTMLDivElement;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  useDesktopPreferences.setState({ values: validatePreferences(null) });
  useDeviceLibrary.setState({
    ready: true,
    local: [],
    cached: [],
    jobs: [],
    folders: [],
    history: [],
    views: {},
    error: null,
  });
  useListeningStats.setState({ ready: true, events: [], genres: {} });
  route.set(parseRoute('#/library'));
  target = document.createElement('div');
  document.body.append(target);
});

afterEach(async () => {
  if (app) await unmount(app);
  app = undefined;
  target.remove();
  vi.unstubAllGlobals();
});

describe('mobile-style library layout & downloads recovery', () => {
  it('omits History, Downloads and Local Music from the sidebar and highlights Library for subpages', () => {
    app = mount(Sidebar, { target });
    flushSync();
    const links = [...target.querySelectorAll('a')].map((a) => ({
      text: a.textContent?.trim(),
      href: a.getAttribute('href'),
    }));
    expect(links.some((l) => l.href === '#/history')).toBe(false);
    expect(links.some((l) => l.href === '#/downloads')).toBe(false);
    expect(links.some((l) => l.href === '#/local-music')).toBe(false);
    expect(links.some((l) => l.href === '#/library')).toBe(true);

    route.set(parseRoute('#/downloads'));
    flushSync();
    const libraryLink = target.querySelector('a[href="#/library"]');
    expect(libraryLink?.getAttribute('aria-current')).toBe('page');
  });

  it('renders Replay cards, clickable sub-page rows and library shelves on LibraryPage', () => {
    const song = {
      videoId: 'vid-1',
      title: 'Cry Baby',
      artists: [{ name: 'The Neighbourhood', id: null }],
      album: { name: 'Wiped Out!', id: null },
      durationSec: 235,
      explicit: false,
      thumbnail: null,
      index: null,
      plays: null,
    };
    useListeningStats.setState({
      ready: true,
      events: [
        {
          id: 'e1',
          track: song,
          startedAt: new Date(2026, 9, 15).getTime(),
          listenedMs: 120_000,
          counted: true,
        },
      ],
      genres: {},
    });
    app = mount(LibraryPage, { target });
    flushSync();

    expect(target.textContent).toContain('Your listening experience');
    expect(target.textContent).toContain('MINUTES LISTENED');
    expect(target.textContent).toContain('Cry Baby');
    expect(target.textContent).toContain('JED556');
    expect(target.textContent).toContain('10/26');
    const replayScroller = target.querySelector('[data-replay-cards]');
    expect(replayScroller?.className).toContain('px-(--body-gutter)');
    expect(replayScroller?.className).toContain('scroll-px-(--body-gutter)');

    expect(target.querySelector('a[href="#/history"]')).not.toBeNull();
    expect(target.querySelector('a[href="#/downloads"]')).not.toBeNull();
    expect(target.querySelector('a[href="#/local-music"]')).not.toBeNull();
    expect(target.querySelector('a[href="#/cached-songs"]')).not.toBeNull();
    expect(target.querySelector('a[href="#/library/spotify"]')).not.toBeNull();

    expect(target.textContent).toContain('Playlists');
    expect(target.textContent).toContain('New playlist');
    expect(target.textContent).toContain('Albums');
    expect(target.textContent).toContain('Artists');
    expect(target.textContent).toContain('Subscriptions');
    expect(target.querySelector('a[href="#/library/playlists"]')).not.toBeNull();
    expect(target.querySelector('a[href="#/library/albums"]')).not.toBeNull();
  });

  it('shows failed download retry/remove actions and filters cached tracks out of Downloads', async () => {
    const cryBaby = {
      videoId: 'yt-cry-baby',
      title: 'Cry Baby',
      artists: [{ name: 'The Neighbourhood', id: null }],
      album: { name: 'Wiped Out!', id: null },
      durationSec: 235,
      explicit: false,
      thumbnail: null,
      index: null,
      plays: null,
    };
    const cachedSong = { ...cryBaby, videoId: 'yt-cached', title: 'Cached Only' };
    useDeviceLibrary.setState({
      cached: [
        {
          id: 'cache-1',
          track: cachedSong,
          codec: 'opus',
          sampleRateHz: 48000,
          bitDepth: null,
          channels: 2,
          size: 1024,
          addedAt: 1,
          modifiedAt: 1,
        },
      ],
      jobs: [
        {
          id: 'job-err',
          cache: false,
          track: cryBaby,
          status: 'error',
          downloaded: 0,
          total: null,
          error: 'error decoding response body',
          file: null,
          createdAt: 1,
        },
        {
          id: 'job-cache',
          cache: true,
          track: cachedSong,
          status: 'completed',
          downloaded: 1024,
          total: 1024,
          error: null,
          file: null,
          createdAt: 2,
        },
      ],
    });

    app = mount(DevicePage, { target, props: { kind: 'downloads' } });
    flushSync();

    expect(target.querySelector('a[href="#/library"]')).not.toBeNull();
    expect(target.textContent).toContain('Cry Baby');
    expect(target.textContent).toContain('error · error decoding response body');
    expect(target.textContent).not.toContain('Cached Only');

    const retryBtn = [...target.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Retry'),
    );
    expect(retryBtn).toBeDefined();
    retryBtn!.click();
    expect(vi.mocked(downloadTrack)).toHaveBeenCalledWith(cryBaby);

    const removeBtn = target.querySelector<HTMLButtonElement>('button[aria-label="Remove Cry Baby"]');
    expect(removeBtn).not.toBeNull();
    removeBtn!.click();
    expect(vi.mocked(removeDownload)).toHaveBeenCalledWith('job-err');
  });
});
