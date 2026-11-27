import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import html from '../../index.html?raw';

const native = vi.hoisted(() => ({ invoke: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@/desktop/api', () => ({ invoke: native.invoke }));

let startup: typeof import('@/desktop/startup');
beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers();
  native.invoke.mockResolvedValue(undefined);
  const body = html.match(/<body>([\s\S]*)<\/body>/)?.[1] ?? '';
  document.body.innerHTML = body.replace(/<script[\s\S]*?<\/script>/g, '');
  startup = await import('@/desktop/startup');
});
afterEach(async () => {
  startup.finishStartup();
  await vi.runAllTimersAsync();
  vi.useRealTimers();
  document.body.innerHTML = '';
  delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
});

describe('Startup splash', () => {
  it('keeps the shell inaccessible until the completed splash leaves and releases controls', async () => {
    Object.assign(window, { __TAURI_INTERNALS__: {} });
    startup.bindStartupControls();
    const close = document.querySelector<HTMLButtonElement>('[data-startup-action="close"]')!;
    close.click();
    expect(native.invoke).toHaveBeenCalledWith('desktop_window', { action: 'close' });
    expect(document.querySelector('.startup-titlebar')?.hasAttribute('hidden')).toBe(false);
    const keyboard = vi.fn();
    window.addEventListener('keydown', keyboard);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ' }));
    expect(keyboard).not.toHaveBeenCalled();
    startup.updateStartup('Loading library', 70);
    startup.updateStartup('Loading music sources', 52);
    expect(document.getElementById('startup-progress')?.getAttribute('aria-valuenow')).toBe('70');
    startup.finishStartup();
    expect(document.getElementById('app')?.hasAttribute('inert')).toBe(true);
    await vi.runAllTimersAsync();
    expect(document.getElementById('startup-screen')).toBeNull();
    expect(document.getElementById('app')?.hasAttribute('inert')).toBe(false);
    expect(document.getElementById('app')?.hasAttribute('aria-hidden')).toBe(false);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ' }));
    expect(keyboard).toHaveBeenCalledOnce();
    window.removeEventListener('keydown', keyboard);
    native.invoke.mockClear();
    close.click();
    expect(native.invoke).not.toHaveBeenCalled();
  });

  it('waits for both resources, reports the remaining work, and preserves partial failures', async () => {
    let libraryReady!: () => void;
    const report = vi.fn();
    const loading = startup.loadStartupResources(
      [
        {
          label: 'Library',
          run: () =>
            new Promise<void>((resolve) => {
              libraryReady = resolve;
            }),
        },
        {
          label: 'Sources',
          run: async () => {
            throw new Error('Unavailable');
          },
        },
      ],
      report,
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(report).toHaveBeenLastCalledWith('Library', 72);
    libraryReady();
    expect(await loading).toEqual(['Sources: Error: Unavailable']);
    expect(report).toHaveBeenLastCalledWith('Preparing your music…', 92);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('bounds a stalled resource so startup can still reveal the shell', async () => {
    const loading = startup.loadStartupResources(
      [{ label: 'Library', run: () => new Promise<void>(() => {}) }],
      vi.fn(),
      1000,
    );
    await vi.advanceTimersByTimeAsync(1000);
    expect(await loading).toEqual(['Library: Error: Timed out. Restart BitChord to try again.']);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps a fatal loading error visible with a retry action', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    startup.failStartup(new Error('Bundle unavailable'));
    expect(document.getElementById('startup-status')?.textContent).toContain('Unable to start');
    expect(document.getElementById('startup-retry')?.hasAttribute('hidden')).toBe(false);
    expect(document.getElementById('app')?.hasAttribute('inert')).toBe(true);
    log.mockRestore();
  });
});
