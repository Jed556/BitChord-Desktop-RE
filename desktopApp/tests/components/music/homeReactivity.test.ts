import { afterEach, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import TopPicksProbe from '../../support/TopPicksProbe.svelte';
import TopPicksShelf from '@/components/music/TopPicksShelf.svelte';
import Shelf from '@/components/music/Shelf.svelte';
import type { TopPick } from '@/data/music/topPicks';
import { currentHourSlot } from '@/data/music/topPicks';
import type { Shelf as ShelfData } from '@/data/music/types';

vi.mock('@/desktop/deviceLibrary', () => ({
  useDeviceLibrary: { getState: () => ({ history: [] }) },
}));
vi.mock('@/data/apple/artistArt', () => ({ fetchAppleArtistArt: vi.fn() }));

vi.mock('@/data/music/queries', () => ({
  useYouTubeReady: () => ({ ready: true }),
  libraryQuery: vi.fn(),
}));
vi.mock('@/extension/useYtAuth', () => ({
  useYtAuth: () => ({ current: { state: 'unavailable' } }),
  identityOf: () => 'anonymous',
  ytAuthSnapshot: () => ({ signedIn: false }),
}));

let app: ReturnType<typeof mount> | undefined;
let target: HTMLDivElement;
afterEach(async () => {
  if (app) await unmount(app);
  app = undefined;
  target?.remove();
  localStorage.clear();
  vi.unstubAllGlobals();
});

function setup() {
  target = document.createElement('div');
  document.body.append(target);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
}

const pick: TopPick = {
  id: 'release:one',
  kind: 'LATEST_RELEASE',
  eyebrow: 'New from Artist',
  title: 'Album',
  subtitle: 'Artist',
  artworkUrl: null,
  secondaryArtUrls: [],
  browseId: 'MPREb_one',
  watch: null,
  mood: null,
  seedArtist: null,
};

it('settles Top Picks while waiting for Home data', () => {
  setup();
  app = mount(TopPicksProbe, { target, props: { shelves: [] } });
  flushSync();
  expect(target.textContent).toBe('loading:0');
});

it.each(['2000-01-01T00', currentHourSlot()])(
  'settles Top Picks with cached cards from %s',
  (hour) => {
    setup();
    localStorage.setItem(
      'bitchord:top-picks-v1',
      JSON.stringify({
        owner: 'anonymous',
        hour,
        picks: [pick],
      }),
    );
    app = mount(TopPicksProbe, { target, props: { shelves: [] } });
    flushSync();
    expect(target.textContent).toBe('ready:1');
  },
);

it('finishes fresh Top Picks when Home data changes during the build', async () => {
  setup();
  const probe = mount(TopPicksProbe, { target, props: { shelves: [] } });
  app = probe;
  flushSync();
  const shelves: ShelfData[] = [
    {
      title: 'Albums',
      strapline: null,
      seeAll: null,
      layout: 'square',
      items: [],
    },
  ];
  probe.setShelves(shelves);
  flushSync();
  probe.setShelves([...shelves, { ...shelves[0]!, title: 'More albums' }]);
  flushSync();
  await vi.waitFor(() => {
    flushSync();
    expect(target.textContent).toBe('ready:2');
  });
  expect(JSON.parse(localStorage.getItem('bitchord:top-picks-v1')!).picks).toHaveLength(2);
});

it('settles the Top Picks shelf after measuring cards', () => {
  setup();
  app = mount(TopPicksShelf, { target, props: { picks: [pick], feedReady: false } });
  flushSync();
  expect(target.querySelectorAll('[data-pick-id]')).toHaveLength(1);
});

it('settles a Home shelf while measuring its visible items', () => {
  setup();
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    width: 220,
    height: 300,
    top: 0,
    left: 0,
    right: 220,
    bottom: 300,
    x: 0,
    y: 0,
    toJSON() {},
  });
  app = mount(Shelf, {
    target,
    props: {
      shelf: {
        title: 'Albums',
        strapline: null,
        seeAll: null,
        layout: 'square',
        items: [
          {
            id: 'one',
            title: 'Album',
            kind: 'album',
            subtitle: 'Artist',
            thumbnail: null,
            explicit: false,
            artists: [],
            album: null,
            durationSec: null,
            wide: false,
          },
        ],
      },
    },
  });
  flushSync();
  expect(target.querySelectorAll('[data-shelf-item]')).toHaveLength(1);
});
