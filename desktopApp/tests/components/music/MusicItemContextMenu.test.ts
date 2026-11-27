import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import FindYourMoodShelf from '@/components/music/FindYourMoodShelf.svelte';
import Shelf from '@/components/music/Shelf.svelte';
import TopPicksShelf from '@/components/music/TopPicksShelf.svelte';
import type { TopPick } from '@/data/music/topPicks';
import type { Shelf as ShelfData } from '@/data/music/types';
import { usePlayer } from '@/state/player';

const navigateSpy = vi.fn();

vi.mock('@/routes', () => ({
  navigate: (...args: unknown[]) => navigateSpy(...args),
}));

vi.mock('@/data/music/queries', () => ({
  useSignedIn: () => ({ current: false }),
  useLikeStatus: () => ({ data: 'INDIFFERENT', isPending: false }),
  useSetLiked: () => ({ mutate: vi.fn() }),
  useSetDisliked: () => ({ mutate: vi.fn() }),
  usePlaylistOptions: () => ({ data: [] }),
  useAddToPlaylist: () => ({ mutate: vi.fn() }),
  useYouTubeReady: () => ({ ready: true }),
  libraryQuery: vi.fn(),
}));
vi.mock('@/desktop/musicVersions', () => ({ counterpartVersion: async () => null }));
vi.mock('@/data/music/api', () => ({
  fetchAlbum: vi.fn(),
  fetchArtist: vi.fn(),
  fetchPlaylist: vi.fn(),
  fetchRadio: vi.fn(),
  findArtistPageId: vi.fn(),
}));
vi.mock('@/shell/nowPlayingLinks', () => ({ albumPageFor: vi.fn() }));
vi.mock('@/data/canvas/useCanvas', () => ({ useMotionAllowed: () => ({ current: false }) }));
vi.mock('@/desktop/deviceLibrary', () => ({
  downloadTrack: vi.fn(),
  reportDeviceError: vi.fn(),
  useDeviceLibrary: Object.assign(() => ({ jobs: [], history: [], local: [], cached: [] }), {
    subscribe: (
      fn: (v: { jobs: unknown[]; history: unknown[]; local: unknown[]; cached: unknown[] }) => void,
    ) => {
      fn({ jobs: [], history: [], local: [], cached: [] });
      return () => {};
    },
    getState: () => ({ jobs: [], history: [], local: [], cached: [] }),
  }),
}));

describe('Home and shelf item context menus', () => {
  const initialPlayer = usePlayer.getState();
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
    target = document.createElement('div');
    document.body.append(target);
  });

  afterEach(async () => {
    if (app) await unmount(app);
    app = undefined;
    target.remove();
    usePlayer.setState(initialPlayer);
    vi.unstubAllGlobals();
  });

  it('opens a track menu near the cursor when right-clicking a song in Shelf', () => {
    const shelf: ShelfData = {
      title: 'Quick picks',
      strapline: null,
      layout: 'tracks',
      seeAll: null,
      items: [
        {
          kind: 'song',
          id: 'song-1',
          title: 'Shelf Song',
          subtitle: 'Shelf Artist',
          artists: [{ name: 'Shelf Artist', id: 'UC1' }],
          album: { name: 'Shelf Album', id: 'MPREb_1' },
          thumbnail: null,
          wide: false,
          durationSec: 185,
          explicit: false,
        },
      ],
    };

    app = mount(Shelf, { target, props: { shelf } });
    flushSync();

    const button = target.querySelector<HTMLButtonElement>('button[aria-label="Shelf Song"]')!;
    const event = new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: 210,
      clientY: 260,
    });
    button.dispatchEvent(event);
    flushSync();

    expect(event.defaultPrevented).toBe(true);
    const menu = document.body.querySelector<HTMLElement>('[role="menu"]');
    expect(menu).not.toBeNull();
    expect(menu!.style.left).toBe('212px');
    expect(menu!.style.top).toBe('262px');
    expect(menu!.textContent).toContain('Play Next');
    expect(menu!.textContent).toContain('Song Info');
  });

  it('opens an entity menu near the cursor for playlists and albums in Shelf', () => {
    const shelf: ShelfData = {
      title: 'Playlists',
      strapline: null,
      layout: 'square',
      seeAll: null,
      items: [
        {
          kind: 'playlist',
          id: 'VLPL123',
          title: 'Chill Mix',
          subtitle: 'BitChord',
          artists: [],
          album: null,
          thumbnail: null,
          wide: false,
          durationSec: null,
          explicit: false,
        },
      ],
    };

    app = mount(Shelf, { target, props: { shelf } });
    flushSync();

    const button = target.querySelector<HTMLButtonElement>('button[aria-label="Chill Mix"]')!;
    button.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: 300,
        clientY: 180,
      }),
    );
    flushSync();

    const menu = document.body.querySelector<HTMLElement>('[role="menu"]');
    expect(menu).not.toBeNull();
    expect(menu!.style.left).toBe('302px');
    expect(menu!.style.top).toBe('182px');
    expect(menu!.textContent).toContain('Play');
    expect(menu!.textContent).toContain('Shuffle');
    expect(menu!.textContent).toContain('Open Playlist');

    const openBtn = [...menu!.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((el) =>
      el.textContent?.includes('Open Playlist'),
    );
    openBtn?.click();
    flushSync();
    expect(navigateSpy).toHaveBeenCalledWith('/playlist/VLPL123');
  });

  it('opens a context menu near the cursor for TopPicksShelf cards', () => {
    const pick: TopPick = {
      id: 'release:one',
      kind: 'LATEST_RELEASE',
      eyebrow: 'New from Artist',
      title: 'Midnight Record',
      subtitle: 'Artist',
      artworkUrl: null,
      secondaryArtUrls: [],
      browseId: 'MPREb_one',
      watch: null,
      mood: null,
      seedArtist: null,
    };

    app = mount(TopPicksShelf, { target, props: { picks: [pick], loading: false } });
    flushSync();

    const button = target.querySelector<HTMLButtonElement>('[data-pick-id="release:one"] button')!;
    button.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: 160,
        clientY: 310,
      }),
    );
    flushSync();

    const menu = document.body.querySelector<HTMLElement>('[role="menu"]');
    expect(menu).not.toBeNull();
    expect(menu!.style.left).toBe('162px');
    expect(menu!.style.top).toBe('312px');
    expect(menu!.textContent).toContain('Open Album');
  });

  it('opens a context menu near the cursor for FindYourMoodShelf cards', () => {
    app = mount(FindYourMoodShelf, { target });
    flushSync();

    const button = target.querySelector<HTMLButtonElement>('ul button')!;
    button.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: 140,
        clientY: 220,
      }),
    );
    flushSync();

    const menu = document.body.querySelector<HTMLElement>('[role="menu"]');
    expect(menu).not.toBeNull();
    expect(menu!.style.left).toBe('142px');
    expect(menu!.style.top).toBe('222px');
    expect(menu!.textContent).toContain('Play');
    expect(menu!.textContent).toContain('Play Next');
    expect(menu!.textContent).toContain('Add to Queue');
  });

  function songShelf(): ShelfData {
    return {
      title: 'Quick picks',
      strapline: null,
      layout: 'tracks',
      seeAll: null,
      items: [
        {
          kind: 'song',
          id: 'song-1',
          title: 'Shelf Song',
          subtitle: 'Shelf Artist',
          artists: [{ name: 'Shelf Artist', id: 'UC1' }],
          album: { name: 'Shelf Album', id: 'MPREb_1' },
          thumbnail: null,
          wide: false,
          durationSec: 185,
          explicit: false,
        },
      ],
    };
  }

  function openSongMenu() {
    const button = target.querySelector<HTMLButtonElement>('button[aria-label="Shelf Song"]')!;
    button.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: 210,
        clientY: 260,
      }),
    );
    flushSync();
    return document.body.querySelector<HTMLElement>('[role="menu"]')!;
  }

  function clickMenuAction(menu: HTMLElement, label: string) {
    const item = [...menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((el) =>
      el.textContent?.includes(label),
    );
    expect(item, `expected menuitem "${label}"`).toBeDefined();
    item!.click();
    flushSync();
  }

  it('queues a valid track (never null) for Play Next and Add to Queue from a Shelf context menu', () => {
    const playingTrack = {
      videoId: 'playing-1',
      title: 'Now Playing',
      artists: [{ name: 'Artist 0', id: null }],
      album: null,
      durationSec: 200,
      explicit: false,
      thumbnail: null,
      index: null,
      plays: null,
    };
    const trailingTrack = {
      ...playingTrack,
      videoId: 'trailing-1',
      title: 'Trailing Song',
    };
    usePlayer.setState({
      index: 0,
      autoplay: false,
      queue: [
        { entryId: 'e0', track: playingTrack, tier: 'context', source: null },
        { entryId: 'e1', track: trailingTrack, tier: 'context', source: null },
      ],
    });

    app = mount(Shelf, { target, props: { shelf: songShelf() } });
    flushSync();

    clickMenuAction(openSongMenu(), 'Play Next');
    expect(document.body.querySelector('[role="menu"]')).toBeNull();
    let queue = usePlayer.getState().queue;
    expect(queue).toHaveLength(3);
    expect(queue[1]?.tier).toBe('user');
    expect(queue[1]?.track).toEqual({
      videoId: 'song-1',
      musicVideo: false,
      title: 'Shelf Song',
      artists: [{ name: 'Shelf Artist', id: 'UC1' }],
      album: { name: 'Shelf Album', id: 'MPREb_1' },
      durationSec: 185,
      explicit: false,
      thumbnail: null,
      index: null,
      plays: null,
    });

    clickMenuAction(openSongMenu(), 'Add to Queue');
    queue = usePlayer.getState().queue;
    expect(queue).toHaveLength(4);
    expect(queue[2]?.track?.videoId).toBe('song-1');
    expect(queue[3]?.track?.videoId).toBe('trailing-1');
  });

  it('navigates to album and artist and opens Song Info from a Shelf context menu', () => {
    app = mount(Shelf, { target, props: { shelf: songShelf() } });
    flushSync();

    clickMenuAction(openSongMenu(), 'Go to Album');
    expect(navigateSpy).toHaveBeenCalledWith('/album/MPREb_1');

    clickMenuAction(openSongMenu(), 'Go to Artist');
    expect(navigateSpy).toHaveBeenCalledWith('/artist/UC1');

    clickMenuAction(openSongMenu(), 'Song Info');
    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"][aria-label="Song Info"]');
    expect(dialog).not.toBeNull();
    expect(dialog!.textContent).toContain('Shelf Song');
    expect(dialog!.textContent).toContain('song-1');

    dialog!.querySelector<HTMLButtonElement>('button[aria-label="Close song info"]')?.click();
    flushSync();
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  });
});
