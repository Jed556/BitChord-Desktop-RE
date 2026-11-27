import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { createStore } from 'zustand/vanilla';

const { upNextMount, lyricsMount } = vi.hoisted(() => ({
  upNextMount: vi.fn(),
  lyricsMount: vi.fn(),
}));

vi.mock('@/shell/UpNext.svelte', () => ({
  default: () => {
    upNextMount();
    return null;
  },
}));

vi.mock('@/shell/LyricsPanel.svelte', () => ({
  default: () => {
    lyricsMount();
    return null;
  },
}));

vi.mock('@/party/listenTogether', () => ({
  party: { setAutoplay: vi.fn() },
  useParty: createStore(() => ({ code: null as string | null })),
}));

vi.mock('@/desktop/glass', () => ({
  liquidGlass: () => ({ destroy() {} }),
  glassAppearance: createStore(() => ({ mode: 'frosted' as const, motion: false })),
}));

vi.mock('@/desktop/preferences', () => ({
  useDesktopPreferences: createStore(() => ({ values: { reduceAnimation: true } })),
}));

import SidePanel from '@/shell/SidePanel.svelte';
import { usePlayer } from '@/state/player';
import { useUi } from '@/state/ui';

describe('SidePanel', () => {
  const initialPlayer = usePlayer.getState();
  const initialUi = useUi.getState();
  let target: HTMLDivElement;
  let app: ReturnType<typeof mount> | undefined;

  beforeEach(() => {
    vi.clearAllMocks();
    useUi.setState({ sidePanel: null, fullScreen: false });
    usePlayer.setState({ queue: [], index: -1 });
    target = document.createElement('div');
    document.body.append(target);
  });

  afterEach(async () => {
    if (app) await unmount(app);
    app = undefined;
    target.remove();
    usePlayer.setState(initialPlayer);
    useUi.setState(initialUi);
  });

  it('mounts Lyrics immediately without first mounting UpNext when opened from closed', () => {
    app = mount(SidePanel, { target });
    flushSync();

    expect(target.querySelector('aside')).toBeNull();
    expect(upNextMount).not.toHaveBeenCalled();

    useUi.getState().toggleSidePanel('lyrics');
    flushSync();

    const aside = target.querySelector('aside');
    expect(aside?.getAttribute('aria-label')).toBe('Lyrics');
    expect(lyricsMount).toHaveBeenCalledTimes(1);
    expect(upNextMount).not.toHaveBeenCalled();

    useUi.getState().toggleSidePanel('up-next');
    flushSync();

    expect(target.querySelector('aside')?.getAttribute('aria-label')).toBe('Up Next');
    expect(upNextMount).toHaveBeenCalledTimes(1);

    useUi.getState().closeSidePanel();
    flushSync();
    expect(target.querySelector('aside')).toBeNull();

    useUi.getState().toggleSidePanel('lyrics');
    flushSync();
    expect(target.querySelector('aside')?.getAttribute('aria-label')).toBe('Lyrics');
    expect(lyricsMount).toHaveBeenCalledTimes(2);
    expect(upNextMount).toHaveBeenCalledTimes(1);
  });
});
