// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('@/desktop/api', () => ({ desktop: true, invoke: vi.fn(), writeStore: vi.fn() }));
import { invoke } from '@/desktop/api';
import { DEFAULT_PREFERENCES, useDesktopPreferences } from '@/desktop/preferences';
import { initializeTheme, useTheme } from '@/state/theme';
import { initializeWindowAppearance } from '@/desktop/windowAppearance';

let stop: (() => void) | undefined;
beforeEach(() => {
  vi.mocked(invoke).mockReset().mockResolvedValue(true);
  useTheme.setState({ theme: 'light', preference: 'light' });
  useDesktopPreferences.setState({ values: { ...DEFAULT_PREFERENCES, windowBackdrop: 'MICA' } });
});
afterEach(() => stop?.());

describe('native window appearance', () => {
  it('applies the saved light appearance, then follows theme changes with the same material', () => {
    stop = initializeWindowAppearance();
    expect(invoke).toHaveBeenLastCalledWith('desktop_set_backdrop', {
      backdrop: 'MICA',
      theme: 'light',
    });
    useTheme.getState().toggle();
    expect(invoke).toHaveBeenLastCalledWith('desktop_set_backdrop', {
      backdrop: 'MICA',
      theme: 'dark',
    });
    useTheme.getState().toggle();
    expect(invoke).toHaveBeenLastCalledWith('desktop_set_backdrop', {
      backdrop: 'MICA',
      theme: 'light',
    });
  });

  it('follows the OS appearance while using the system preference', () => {
    const media = new EventTarget() as MediaQueryList;
    Object.defineProperty(media, 'matches', { value: false, writable: true });
    const mockMedia = vi.spyOn(window, 'matchMedia').mockReturnValue(media);
    const stopTheme = initializeTheme();
    stop = initializeWindowAppearance();
    useTheme.getState().setPreference('system');
    Object.defineProperty(media, 'matches', { value: true });
    media.dispatchEvent(new Event('change'));
    expect(invoke).toHaveBeenLastCalledWith('desktop_set_backdrop', {
      backdrop: 'MICA',
      theme: 'dark',
    });
    stopTheme();
    mockMedia.mockRestore();
  });

  it('syncs material changes and does not reapply for unrelated preferences', () => {
    stop = initializeWindowAppearance();
    useDesktopPreferences.setState({
      values: { ...DEFAULT_PREFERENCES, windowBackdrop: 'ACRYLIC' },
    });
    expect(invoke).toHaveBeenLastCalledWith('desktop_set_backdrop', {
      backdrop: 'ACRYLIC',
      theme: 'light',
    });
    useDesktopPreferences.setState({
      values: { ...useDesktopPreferences.getState().values, reduceAnimation: true },
    });
    expect(
      vi.mocked(invoke).mock.calls.filter(([command]) => command === 'desktop_set_backdrop'),
    ).toHaveLength(2);
    useDesktopPreferences.setState({ values: { ...DEFAULT_PREFERENCES, windowBackdrop: 'OFF' } });
    expect(invoke).toHaveBeenLastCalledWith('desktop_set_backdrop', {
      backdrop: 'OFF',
      theme: 'light',
    });
  });

  it('defaults to 0 transparency with opaque background', () => {
    expect(DEFAULT_PREFERENCES.windowTransparency).toBe(0);
    useDesktopPreferences.setState({ values: { ...DEFAULT_PREFERENCES } });
    stop = initializeWindowAppearance();
    expect(document.documentElement.style.getPropertyValue('--window-background-opacity')).toBe(
      '100%',
    );
  });

  it('updates only background alpha with material off without reapplying the native backdrop', () => {
    useDesktopPreferences.setState({
      values: { ...DEFAULT_PREFERENCES, windowBackdrop: 'OFF', windowTransparency: 0 },
    });
    stop = initializeWindowAppearance();
    expect(document.documentElement.style.getPropertyValue('--window-background-opacity')).toBe(
      '100%',
    );
    vi.mocked(invoke).mockClear();
    for (const transparency of [50, 100, 0]) {
      useDesktopPreferences.setState({
        values: { ...useDesktopPreferences.getState().values, windowTransparency: transparency },
      });
      expect(document.documentElement.style.getPropertyValue('--window-background-opacity')).toBe(
        `${100 - transparency}%`,
      );
      expect(document.documentElement.style.opacity).toBe('');
    }
    expect(invoke).not.toHaveBeenCalled();
  });

  it('ignores a stale native response after switching themes', async () => {
    let resolveOld!: (applied: boolean) => void;
    vi.mocked(invoke).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveOld = resolve;
        }),
    );
    stop = initializeWindowAppearance();
    useTheme.getState().toggle();
    await Promise.resolve();
    resolveOld(false);
    await Promise.resolve();
    expect(document.documentElement.dataset.windowBackdrop).toBe('MICA');
  });

  it('restores opaque surfaces when the native material is unavailable', async () => {
    vi.mocked(invoke).mockRejectedValueOnce(new Error('Unavailable'));
    stop = initializeWindowAppearance();
    await Promise.resolve();
    await Promise.resolve();
    expect(document.documentElement.dataset.windowBackdrop).toBe('OFF');
  });

  it('suppresses Mica and Acrylic while Liquid Glass is active, then restores them', () => {
    stop = initializeWindowAppearance();
    for (const backdrop of ['MICA', 'ACRYLIC'] as const) {
      useDesktopPreferences.setState({
        values: { ...DEFAULT_PREFERENCES, windowBackdrop: backdrop, liquidGlass: true },
      });
      expect(invoke).toHaveBeenLastCalledWith('desktop_set_backdrop', {
        backdrop: 'OFF',
        theme: 'light',
      });
      useDesktopPreferences.setState({
        values: { ...DEFAULT_PREFERENCES, windowBackdrop: backdrop, liquidGlass: false },
      });
      expect(invoke).toHaveBeenLastCalledWith('desktop_set_backdrop', {
        backdrop,
        theme: 'light',
      });
    }
  });

  it('unsubscribes when the runtime stops', () => {
    stop = initializeWindowAppearance();
    stop();
    useTheme.getState().toggle();
    expect(invoke).toHaveBeenCalledTimes(1);
  });
});
