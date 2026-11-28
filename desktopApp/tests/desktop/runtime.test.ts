import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/desktop/api', () => ({
  desktop: true,
  invoke: vi.fn(() => Promise.resolve(null)),
  nativeJson: vi.fn(),
  nativeRequest: vi.fn(),
  mediaUrl: vi.fn((url: string) => Promise.resolve(url)),
  readStore: vi.fn(() => Promise.resolve(null)),
  writeStore: vi.fn(() => Promise.resolve()),
}));
vi.mock('@/desktop/scrobbling', () => ({
  startScrobbling: () => () => {},
}));
vi.mock('@/desktop/listeningStats', () => ({
  startListeningStatistics: () => () => {},
}));
vi.mock('@/desktop/silence', () => ({
  startSilenceSkipping: () => () => {},
}));
vi.mock('@/desktop/windowAppearance', () => ({
  initializeWindowAppearance: () => () => {},
}));

import { startDesktopRuntime } from '@/desktop/runtime';
import { useUi } from '@/state/ui';

let stopRuntime: (() => void) | undefined;

beforeEach(() => {
  location.hash = '#/home';
  useUi.setState({ fullScreen: false, drawerOpen: false });
});

afterEach(() => {
  stopRuntime?.();
  stopRuntime = undefined;
  useUi.setState({ fullScreen: false, drawerOpen: false });
  location.hash = '';
});

describe('desktop runtime tray navigation', () => {
  it('navigates to /settings, closes fullscreen/drawer overlays, and cleans up on stop', () => {
    stopRuntime = startDesktopRuntime();

    useUi.setState({ fullScreen: true, drawerOpen: true });
    window.dispatchEvent(new Event('bitchord:navigate-settings'));

    expect(location.hash).toBe('#/settings');
    expect(useUi.getState().fullScreen).toBe(false);
    expect(useUi.getState().drawerOpen).toBe(false);

    stopRuntime();
    stopRuntime = undefined;
    location.hash = '#/home';
    useUi.setState({ fullScreen: true, drawerOpen: true });

    window.dispatchEvent(new Event('bitchord:navigate-settings'));

    expect(location.hash).toBe('#/home');
    expect(useUi.getState().fullScreen).toBe(true);
    expect(useUi.getState().drawerOpen).toBe(true);
  });
});
