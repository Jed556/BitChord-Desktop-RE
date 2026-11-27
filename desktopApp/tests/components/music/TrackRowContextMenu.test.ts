import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import TrackRow from '@/components/music/TrackRow.svelte';
import type { Track } from '@/data/music/types';

vi.mock('@/data/music/queries', () => ({
  useSignedIn: () => ({ current: false }),
  useLikeStatus: () => ({ data: 'INDIFFERENT', isPending: false }),
  useSetLiked: () => ({ mutate: vi.fn() }),
  useSetDisliked: () => ({ mutate: vi.fn() }),
  usePlaylistOptions: () => ({ data: [] }),
  useAddToPlaylist: () => ({ mutate: vi.fn() }),
}));
vi.mock('@/desktop/musicVersions', () => ({ counterpartVersion: async () => null }));
vi.mock('@/data/music/api', () => ({ fetchRadio: vi.fn(), findArtistPageId: vi.fn() }));
vi.mock('@/shell/nowPlayingLinks', () => ({ albumPageFor: vi.fn() }));

const track: Track = {
  videoId: 'row-context-track',
  title: 'Row Song',
  artists: [{ name: 'Row Artist', id: null }],
  album: null,
  durationSec: 210,
  explicit: false,
  thumbnail: null,
  index: 1,
  plays: null,
};

describe('TrackRow context menu positioning', () => {
  let app: ReturnType<typeof mount> | undefined;
  let target: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1200 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
    target = document.createElement('div');
    document.body.append(target);
  });

  afterEach(async () => {
    if (app) await unmount(app);
    app = undefined;
    target.remove();
  });

  it('opens the menu near the cursor when right-clicking a row', () => {
    app = mount(TrackRow, {
      target,
      props: { track, variant: 'album', position: 1, onPlayRow: vi.fn() },
    });
    flushSync();

    const row = target.querySelector<HTMLElement>('[role="row"]')!;
    const trigger = row.querySelector<HTMLButtonElement>('[data-track-menu-trigger]')!;
    vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue({
      left: 1140,
      right: 1168,
      top: 150,
      bottom: 178,
      width: 28,
      height: 28,
      x: 1140,
      y: 150,
      toJSON: () => {},
    });

    row.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: 120,
        clientY: 160,
      }),
    );
    flushSync();

    const menu = document.body.querySelector<HTMLElement>('[role="menu"]');
    expect(menu).not.toBeNull();
    expect(menu!.style.left).toBe('122px');
    expect(menu!.style.top).toBe('162px');
    expect(menu!.style.right).toBe('');
  });

  it('flips horizontally and vertically when right-clicked near viewport edges', () => {
    app = mount(TrackRow, {
      target,
      props: { track, variant: 'playlist', position: 1, onPlayRow: vi.fn() },
    });
    flushSync();

    const row = target.querySelector<HTMLElement>('[role="row"]')!;
    row.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: 1150,
        clientY: 750,
      }),
    );
    flushSync();

    const menu = document.body.querySelector<HTMLElement>('[role="menu"]');
    expect(menu).not.toBeNull();
    expect(menu!.style.left).toBe('');
    expect(menu!.style.right).toBe('52px');
    expect(menu!.style.top).toBe('');
    expect(menu!.style.bottom).toBe('52px');
  });

  it('anchors to the 3-dots trigger button when clicked directly', () => {
    app = mount(TrackRow, {
      target,
      props: { track, variant: 'album', position: 1, onPlayRow: vi.fn() },
    });
    flushSync();

    const trigger = target.querySelector<HTMLButtonElement>('[data-track-menu-trigger]')!;
    vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue({
      left: 1140,
      right: 1168,
      top: 150,
      bottom: 178,
      width: 28,
      height: 28,
      x: 1140,
      y: 150,
      toJSON: () => {},
    });

    trigger.click();
    flushSync();

    const menu = document.body.querySelector<HTMLElement>('[role="menu"]');
    expect(menu).not.toBeNull();
    expect(menu!.style.right).toBe('32px');
    expect(menu!.style.top).toBe('184px');
    expect(menu!.style.left).toBe('');
  });
});
