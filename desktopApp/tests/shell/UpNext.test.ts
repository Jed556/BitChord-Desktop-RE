import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import UpNext from '@/shell/UpNext.svelte';
import { usePlayer } from '@/state/player';
import { DEFAULT_PREFERENCES, useDesktopPreferences } from '@/desktop/preferences';
import type { Track } from '@/data/music/types';

vi.mock('@/party/listenTogether', () => ({
  party: { setAutoplay: vi.fn() },
  useParty: (selector: (s: any) => any) =>
    selector({ code: null, playback: { autoplayEnabled: false } }),
}));

vi.mock('@/components/music/Artwork.svelte', () => ({
  default: () => null,
}));

vi.mock('@/data/music/queries', () => ({
  useSignedIn: () => ({ current: false }),
  useLikeStatus: () => ({ data: 'INDIFFERENT', isPending: false }),
  useSetLiked: () => ({ mutate: vi.fn() }),
  useSetDisliked: () => ({ mutate: vi.fn() }),
  usePlaylistOptions: () => ({ data: [] }),
  useAddToPlaylist: () => ({ mutate: vi.fn() }),
}));

function makeTrack(id: string, title: string): Track {
  return {
    videoId: id,
    title,
    artists: [{ name: 'Artist ' + id, id: null }],
    album: null,
    durationSec: 200,
    explicit: false,
    thumbnail: null,
    index: null,
    plays: null,
  };
}

describe('UpNext', () => {
  const initial = usePlayer.getState();
  let app: ReturnType<typeof mount> | undefined;
  let target: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    target = document.createElement('div');
    document.body.append(target);
  });

  afterEach(async () => {
    if (app) await unmount(app);
    app = undefined;
    target.remove();
    usePlayer.setState(initial);
    useDesktopPreferences.setState({ values: { ...DEFAULT_PREFERENCES } });
  });

  it('renders desktop queue with Now Playing and upcoming items', () => {
    const t0 = makeTrack('t0', 'Song 0');
    const t1 = makeTrack('t1', 'Song 1');
    const t2 = makeTrack('t2', 'Song 2');
    const queue = [
      { entryId: 'e0', track: t0, tier: 'context' as const, source: null },
      { entryId: 'e1', track: t1, tier: 'context' as const, source: null },
      { entryId: 'e2', track: t2, tier: 'context' as const, source: null },
    ];
    usePlayer.setState({
      queue,
      index: 0,
      nowPlaying: {
        videoId: t0.videoId,
        title: t0.title,
        artist: 'Artist t0',
        artworkUrl: null,
        durationSec: 200,
        stream: null,
        streamInfo: null,
      },
    });

    app = mount(UpNext, { target, props: { variant: 'desktop' } });
    flushSync();

    expect(target.textContent).toContain('Queue');
    expect(target.textContent).toContain('Now Playing');
    expect(target.textContent).toContain('Song 0');
    expect(target.textContent).toContain('Song 1');
    expect(target.textContent).toContain('Song 2');

    const triggers = target.querySelectorAll('[data-track-menu-trigger]');
    expect(triggers.length).toBe(3);
  });

  it('opens track menu near cursor on contextmenu event and falls back to trigger at (0, 0)', () => {
    const t0 = makeTrack('t0', 'Song 0');
    const t1 = makeTrack('t1', 'Song 1');
    const queue = [
      { entryId: 'e0', track: t0, tier: 'context' as const, source: null },
      { entryId: 'e1', track: t1, tier: 'context' as const, source: null },
    ];
    usePlayer.setState({ queue, index: 0 });

    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });

    app = mount(UpNext, { target, props: { variant: 'desktop' } });
    flushSync();

    const rows = target.querySelectorAll('.queue-row');
    expect(rows.length).toBe(2);

    const trigger = rows[1]!.querySelector<HTMLButtonElement>('[data-track-menu-trigger]');
    expect(trigger).not.toBeNull();
    vi.spyOn(trigger!, 'getBoundingClientRect').mockReturnValue({
      left: 1200,
      right: 1228,
      top: 140,
      bottom: 168,
      width: 28,
      height: 28,
      x: 1200,
      y: 140,
      toJSON: () => {},
    });

    rows[1]!.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: 900,
        clientY: 150,
      }),
    );
    flushSync();

    const menu = document.body.querySelector<HTMLElement>('[role="menu"]');
    expect(menu).not.toBeNull();
    expect(menu!.style.left).toBe('902px');
    expect(menu!.style.top).toBe('152px');
    expect(menu!.style.right).toBe('');

    // Clicking the backdrop closes it; a (0, 0) keyboard contextmenu still falls back to trigger.click()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    flushSync();
    expect(document.body.querySelector('[role="menu"]')).toBeNull();

    const clickSpy = vi.spyOn(trigger!, 'click');
    rows[1]!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    expect(clickSpy).toHaveBeenCalled();
  });

  it('handles pointer drag and drop to reorder', () => {
    const t0 = makeTrack('t0', 'Song 0');
    const t1 = makeTrack('t1', 'Song 1');
    const t2 = makeTrack('t2', 'Song 2');
    const t3 = makeTrack('t3', 'Song 3');
    const queue = [
      { entryId: 'e0', track: t0, tier: 'context' as const, source: null },
      { entryId: 'e1', track: t1, tier: 'context' as const, source: null },
      { entryId: 'e2', track: t2, tier: 'context' as const, source: null },
      { entryId: 'e3', track: t3, tier: 'context' as const, source: null },
    ];
    const moveSpy = vi.fn();
    usePlayer.setState({ queue, index: 0, move: moveSpy });

    app = mount(UpNext, { target, props: { variant: 'desktop' } });
    flushSync();

    const rows = target.querySelectorAll('.queue-row');
    expect(rows.length).toBe(4);
    rows.forEach((row, i) => {
      vi.spyOn(row, 'getBoundingClientRect').mockReturnValue({
        top: i * 55,
        bottom: (i + 1) * 55,
        height: 55,
        left: 0,
        right: 300,
        width: 300,
        x: 0,
        y: i * 55,
        toJSON: () => {},
      });
    });
    const row1 = rows[1]!;
    const row2 = rows[2]!;

    row1.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        cancelable: true,
        pointerId: 1,
        button: 0,
        isPrimary: true,
        clientX: 50,
        clientY: 80,
      }),
    );

    // Drag over row2 bottom half (after)
    window.dispatchEvent(
      new PointerEvent('pointermove', {
        bubbles: true,
        cancelable: true,
        pointerId: 1,
        clientX: 50,
        clientY: 145,
      }),
    );
    flushSync();
    expect(row1.classList.contains('is-dragging')).toBe(true);
    expect(row2.classList.contains('is-over-bottom')).toBe(true);
    expect(target.querySelector('.queue-row-floating')).not.toBeNull();

    // Release pointer on row2
    window.dispatchEvent(
      new PointerEvent('pointerup', {
        bubbles: true,
        cancelable: true,
        pointerId: 1,
        clientX: 50,
        clientY: 145,
      }),
    );
    flushSync();

    expect(moveSpy).toHaveBeenCalledWith(1, 2);
    expect(target.querySelector('.queue-row-floating')).toBeNull();
  });

  it('omits duplicate heading, description, and top action buttons in drawer variant', () => {
    const t0 = makeTrack('t0', 'Song 0');
    const t1 = makeTrack('t1', 'Song 1');
    const queue = [
      {
        entryId: 'e0',
        track: t0,
        tier: 'context' as const,
        source: { type: 'playlist' as const, id: 'p1', title: 'Quick picks' },
      },
      { entryId: 'e1', track: t1, tier: 'context' as const, source: null },
    ];
    usePlayer.setState({ queue, index: 0 });

    app = mount(UpNext, { target, props: { variant: 'drawer' } });
    flushSync();

    expect(target.textContent).toContain('Song 1');
    expect(target.textContent).not.toContain('Up Next');
    expect(target.textContent).not.toContain('Playing from Quick picks');
    expect(target.textContent).not.toContain('Clear');
    expect(target.querySelector('[aria-label="AutoPlay"]')).toBeNull();
    expect(target.querySelector('[aria-label="Playback options"]')).toBeNull();
  });

  it('hides queue history by default when showQueueHistory is false', () => {
    const t0 = makeTrack('t0', 'Old Song');
    const t1 = makeTrack('t1', 'Now Song');
    const t2 = makeTrack('t2', 'Next Song');
    const queue = [
      { entryId: 'e0', track: t0, tier: 'context' as const, source: null },
      { entryId: 'e1', track: t1, tier: 'context' as const, source: null },
      { entryId: 'e2', track: t2, tier: 'context' as const, source: null },
    ];
    usePlayer.setState({ queue, index: 1 });

    app = mount(UpNext, { target, props: { variant: 'desktop' } });
    flushSync();

    expect(target.textContent).not.toContain('Previously Played');
    expect(target.textContent).not.toContain('Old Song');
    expect(target.textContent).toContain('Now Playing');
    expect(target.textContent).toContain('Now Song');
    expect(target.textContent).toContain('Next Song');
  });

  it('renders previously played queue history above now playing when showQueueHistory is true', () => {
    useDesktopPreferences.setState({
      values: { ...DEFAULT_PREFERENCES, showQueueHistory: true },
    });
    const t0 = makeTrack('t0', 'History Song 0');
    const t1 = makeTrack('t1', 'History Song 1');
    const t2 = makeTrack('t2', 'Current Song');
    const t3 = makeTrack('t3', 'Upcoming Song');
    const queue = [
      { entryId: 'e0', track: t0, tier: 'context' as const, source: null },
      { entryId: 'e1', track: t1, tier: 'context' as const, source: null },
      { entryId: 'e2', track: t2, tier: 'context' as const, source: null },
      { entryId: 'e3', track: t3, tier: 'context' as const, source: null },
    ];
    const jumpToSpy = vi.fn();
    const removeAtSpy = vi.fn();
    usePlayer.setState({ queue, index: 2, jumpTo: jumpToSpy, removeAt: removeAtSpy });

    app = mount(UpNext, { target, props: { variant: 'desktop' } });
    flushSync();

    expect(target.textContent).toContain('Previously Played');
    expect(target.textContent).toContain('History Song 0');
    expect(target.textContent).toContain('History Song 1');
    expect(target.textContent).toContain('Now Playing');
    expect(target.textContent).toContain('Current Song');
    expect(target.textContent).toContain('Up Next');
    expect(target.textContent).toContain('Upcoming Song');

    const historyRows = target.querySelectorAll('.queue-row');
    expect(historyRows.length).toBe(4);

    const playBtn = historyRows[1]!.querySelector('button[aria-label="Play History Song 1"]');
    expect(playBtn).not.toBeNull();
    playBtn!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(jumpToSpy).toHaveBeenCalledWith(1);

    historyRows[0]!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(jumpToSpy).toHaveBeenCalledWith(0);

    const removeBtn = historyRows[0]!.querySelector('button[aria-label="Remove History Song 0"]');
    expect(removeBtn).not.toBeNull();
    removeBtn!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(removeAtSpy).toHaveBeenCalledWith(0);
  });

  it('limits queue history to at most 25 items', () => {
    useDesktopPreferences.setState({
      values: { ...DEFAULT_PREFERENCES, showQueueHistory: true },
    });
    const queue = Array.from({ length: 30 }, (_, i) => ({
      entryId: `e${i}`,
      track: makeTrack(`t${i}`, `Track ${i}`),
      tier: 'context' as const,
      source: null,
    }));
    usePlayer.setState({ queue, index: 28 });

    app = mount(UpNext, { target, props: { variant: 'desktop' } });
    flushSync();

    expect(target.textContent).toContain('Previously Played');
    const rows = target.querySelectorAll('.queue-row');
    // 25 history items + 1 now playing + 1 upcoming
    expect(rows.length).toBe(27);
    expect(rows[0]!.textContent).toContain('Track 3');
    expect(rows[24]!.textContent).toContain('Track 27');
    expect(rows[25]!.textContent).toContain('Track 28');
    expect(rows[26]!.textContent).toContain('Track 29');
    expect(target.textContent).not.toContain('Track 2 ');
  });

  it.each([28, 200])(
    'opens a %i-song queue at Now Playing and preserves manual scrolling',
    async (length) => {
      useDesktopPreferences.setState({
        values: { ...DEFAULT_PREFERENCES, showQueueHistory: true },
      });
      const queue = Array.from({ length }, (_, i) => ({
        entryId: `e${i}`,
        track: makeTrack(`t${i}`, `Track ${i}`),
        tier: 'context' as const,
        source: null,
      }));
      usePlayer.setState({ queue, index: 20 });

      async function openQueue() {
        app = mount(UpNext, { target, props: { variant: 'desktop' } });
        flushSync();
        await new Promise(requestAnimationFrame);
        return target.querySelector<HTMLElement>('[data-player-drag-ignore]')!;
      }

      const scroller = await openQueue();
      expect(scroller.scrollTop).toBe(44 + 20 * 55);
      scroller.scrollTop = 100;
      usePlayer.setState({ index: 21 });
      flushSync();
      await new Promise(requestAnimationFrame);
      expect(scroller.scrollTop).toBe(100);

      await unmount(app!);
      expect((await openQueue()).scrollTop).toBe(44 + 21 * 55);
    },
  );

  it('virtualizes large queues instead of mounting every track row at once', () => {
    const widthSpy = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400);
    const heightSpy = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(550);
    try {
      const queue = Array.from({ length: 200 }, (_, i) => ({
        entryId: `v${i}`,
        track: makeTrack(`vt${i}`, `Virtual Track ${i}`),
        tier: 'context' as const,
        source: null,
      }));
      usePlayer.setState({ queue, index: 0 });

      app = mount(UpNext, { target, props: { variant: 'desktop' } });
      flushSync();

      const rows = target.querySelectorAll('.queue-row');
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.length).toBeLessThan(30);
      expect(target.textContent).toContain('Now Playing');
      expect(target.textContent).toContain('Virtual Track 0');
      expect(target.textContent).not.toContain('Virtual Track 199');
    } finally {
      widthSpy.mockRestore();
      heightSpy.mockRestore();
    }
  });
});
