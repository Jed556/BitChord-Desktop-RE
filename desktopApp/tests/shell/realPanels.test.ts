import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';

vi.mock('@/desktop/glass', () => ({
  liquidGlass: () => ({ destroy() {} }),
  glassAppearance: {
    getState: () => ({ mode: 'frosted' as const, motion: false }),
    subscribe: () => () => {},
  },
}));
vi.mock('@/shell/MeshBackdrop.svelte', () => ({ default: () => null }));
vi.mock('@/desktop/artworkFlight', () => ({
  cancelArtworkFlight: vi.fn(),
  dragArtwork: vi.fn(),
  flyArtworkClose: vi.fn((_el, _opts, cb) => cb?.()),
  flyArtworkOpen: vi.fn(),
  settleArtworkDrag: vi.fn(),
}));
vi.mock('@/desktop/playerDrag', () => ({ playerDrag: () => ({ destroy() {} }) }));
vi.mock('@/lyrics/repository', () => ({
  lookupLyrics: vi.fn(async () => null),
  forgetLyrics: vi.fn(),
}));

import RealPanelsHarness from '../support/RealPanelsHarness.svelte';
import { DEFAULT_PREFERENCES, useDesktopPreferences } from '@/desktop/preferences';
import { usePlayer } from '@/state/player';
import { useUi } from '@/state/ui';
import { queryClient } from '@/lib/queryClient';
import type { Track } from '@/data/music/types';

const track: Track = {
  videoId: 'track-1',
  title: 'Song One',
  artists: [{ name: 'Artist One', id: null }],
  album: { name: 'Album One', id: 'alb-1' },
  durationSec: 200,
  explicit: false,
  thumbnail: null,
  index: null,
  plays: null,
};

describe('Real player bar, side panel, and fullscreen player integration', () => {
  const initialPlayer = usePlayer.getState();
  const initialUi = useUi.getState();
  let target: HTMLDivElement;
  let app: ReturnType<typeof mount> | undefined;

  beforeEach(() => {
    useUi.setState({ sidePanel: null, fullScreen: false });
    useDesktopPreferences.setState({ values: { ...DEFAULT_PREFERENCES, reduceAnimation: true } });
    usePlayer.setState({
      queue: [{ entryId: 'e-1', track, tier: 'context', source: null }],
      index: 0,
      status: 'paused',
      nowPlaying: {
        videoId: track.videoId,
        title: track.title,
        artist: 'Artist One',
        artworkUrl: null,
        durationSec: 200,
        stream: null,
        streamInfo: null,
      },
    });
    target = document.createElement('div');
    document.body.append(target);
  });

  afterEach(async () => {
    if (app) await unmount(app);
    app = undefined;
    target.remove();
    queryClient.clear();
    usePlayer.setState(initialPlayer);
    useUi.setState(initialUi);
    useDesktopPreferences.setState({ values: { ...DEFAULT_PREFERENCES } });
  });

  it('opens sidebar queue, sidebar lyrics, and fullscreen player cleanly with unmocked LyricsPanel and CurrentLyricStrip', () => {
    app = mount(RealPanelsHarness, { target });
    flushSync();

    const queueBtn = target.querySelector<HTMLButtonElement>('button[aria-label="Up Next"]')!;
    const lyricsBtn = target.querySelector<HTMLButtonElement>('button[aria-label="Lyrics"]')!;
    const expandBtn = target.querySelector<HTMLButtonElement>(
      'button[aria-label="Open full screen player"]',
    )!;

    expect(queueBtn).not.toBeNull();
    expect(lyricsBtn).not.toBeNull();
    expect(expandBtn).not.toBeNull();

    // Open Up Next sidebar
    queueBtn.click();
    flushSync();
    expect(target.querySelector('aside[aria-label="Up Next"]')).not.toBeNull();

    // Switch to Lyrics sidebar (unmocked useLyrics + LyricsPanel)
    lyricsBtn.click();
    flushSync();
    expect(target.querySelector('aside[aria-label="Lyrics"]')).not.toBeNull();

    // Switch back to Up Next sidebar
    queueBtn.click();
    flushSync();
    expect(target.querySelector('aside[aria-label="Up Next"]')).not.toBeNull();

    // Open FullScreenPlayer (unmocked DesktopNowPlaying + CurrentLyricStrip)
    expandBtn.click();
    flushSync();
    expect(target.querySelector('[data-full-screen]')).not.toBeNull();
    expect(target.querySelector('.desktop-current-lyric')).not.toBeNull();

    // Close FullScreenPlayer and verify Up Next can still open
    target.querySelector<HTMLButtonElement>('button[aria-label="Close Now Playing"]')?.click();
    useUi.getState().setFullScreen(false);
    flushSync();
    expect(target.querySelector('[data-full-screen]')).toBeNull();
    expect(target.querySelector('aside[aria-label="Up Next"]')).not.toBeNull();
  });
});
