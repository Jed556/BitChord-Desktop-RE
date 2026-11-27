import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';

const api = vi.hoisted(() => ({
  invoke: vi.fn(async () => undefined),
}));
vi.mock('@/desktop/api', () => ({
  desktop: true,
  invoke: api.invoke,
}));

import Titlebar from '@/shell/Titlebar.svelte';
import { useUi } from '@/state/ui';

let app: ReturnType<typeof mount> | undefined;
let target: HTMLDivElement;

beforeEach(() => {
  target = document.createElement('div');
  document.body.append(target);
  useUi.getState().setFullScreen(false);
  api.invoke.mockClear();
});

afterEach(async () => {
  if (app) await unmount(app);
  app = undefined;
  target.remove();
  useUi.getState().setFullScreen(false);
  vi.clearAllMocks();
});

describe('Titlebar', () => {
  it('renders normal titlebar and handles window actions when not expanded', () => {
    app = mount(Titlebar, { target });
    flushSync();

    const titlebar = target.querySelector('.desktop-titlebar')!;
    expect(titlebar).not.toBeNull();
    expect(titlebar.classList.contains('desktop-player-titlebar')).toBe(false);

    const controls = target.querySelector('.desktop-caption-buttons')!;
    expect(controls).not.toBeNull();
    expect(document.body.querySelector('.desktop-player-caption-buttons')).toBeNull();

    for (const [label, action] of [
      ['Minimize window', 'minimize'],
      ['Maximize or restore window', 'maximize'],
      ['Close window', 'close'],
    ]) {
      controls
        .querySelector(`[aria-label="${label}"]`)!
        .dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(api.invoke).toHaveBeenLastCalledWith('desktop_window', { action });
    }

    const drag = target.querySelector('.desktop-drag')!;
    drag.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, detail: 1 }));
    expect(api.invoke).toHaveBeenCalledWith('desktop_window', { action: 'drag' });

    drag.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, detail: 2 }));
    expect(api.invoke).toHaveBeenCalledWith('desktop_window', { action: 'maximize' });
  });

  it('keeps window controls outside titlebar stacking context via portal when expanded', () => {
    useUi.getState().setFullScreen(true);
    app = mount(Titlebar, { target });
    flushSync();

    const titlebar = target.querySelector('.desktop-titlebar')!;
    expect(titlebar).not.toBeNull();
    expect(titlebar.classList.contains('desktop-player-titlebar')).toBe(true);

    // Titlebar inside container does not contain caption buttons
    expect(titlebar.querySelector('.desktop-caption-buttons')).toBeNull();
    expect(titlebar.querySelector('.desktop-player-drag-gap')).not.toBeNull();

    for (const drag of titlebar.querySelectorAll('.desktop-drag')) {
      api.invoke.mockClear();
      drag.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, detail: 1 }));
      expect(api.invoke).toHaveBeenCalledExactlyOnceWith('desktop_window', { action: 'drag' });
    }
    api.invoke.mockClear();
    titlebar
      .querySelector('.desktop-player-drag-gap')!
      .dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, detail: 1 }));
    expect(api.invoke).not.toHaveBeenCalled();

    // Caption buttons are portaled to document.body
    const portaledControls = document.body.querySelector('.desktop-player-caption-buttons')!;
    expect(portaledControls).not.toBeNull();
    expect(portaledControls.parentElement).toBe(document.body);

    for (const [label, action] of [
      ['Minimize window', 'minimize'],
      ['Maximize or restore window', 'maximize'],
      ['Close window', 'close'],
    ]) {
      portaledControls
        .querySelector(`[aria-label="${label}"]`)!
        .dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(api.invoke).toHaveBeenLastCalledWith('desktop_window', { action });
    }
  });

  it('dynamically switches when fullScreen state changes', async () => {
    app = mount(Titlebar, { target });
    flushSync();

    expect(target.querySelector('.desktop-player-titlebar')).toBeNull();
    expect(document.body.querySelector('.desktop-player-caption-buttons')).toBeNull();

    useUi.getState().setFullScreen(true);
    flushSync();

    expect(target.querySelector('.desktop-player-titlebar')).not.toBeNull();
    expect(document.body.querySelector('.desktop-player-caption-buttons')).not.toBeNull();

    useUi.getState().setFullScreen(false);
    flushSync();

    expect(target.querySelector('.desktop-player-titlebar')).toBeNull();
    expect(document.body.querySelector('.desktop-player-caption-buttons')).toBeNull();
  });
});
