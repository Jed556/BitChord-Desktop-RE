import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import Scrubber from '@/shell/Scrubber.svelte';
import { usePlayer } from '@/state/player';
import { useUi } from '@/state/ui';

const transport = vi.hoisted(() => ({ audio: null as HTMLAudioElement | null, seek: vi.fn() }));
vi.mock('@/state/player', async () => {
  const { createStore } = await import('zustand/vanilla');
  return {
    usePlayer: createStore(() => ({
      status: 'paused',
      deck: 0,
      mixing: false,
      nowPlaying: { durationSec: 100 },
      seek: transport.seek,
    })),
    getAudio: () => transport.audio,
    getPlayhead: () =>
      transport.audio
        ? { sec: transport.audio.currentTime, paused: transport.audio.paused }
        : null,
    getMixBeat: () => null,
  };
});
vi.mock('@/desktop/preferences', async () => {
  const { createStore } = await import('zustand/vanilla');
  return { useDesktopPreferences: createStore(() => ({ values: { reduceAnimation: false } })) };
});
vi.mock('@/data/spotify/canvas', () => ({ useReducedMotion: () => ({ current: false }) }));

let app: ReturnType<typeof mount> | undefined;
let target: HTMLDivElement;
beforeEach(() => {
  target = document.createElement('div');
  document.body.append(target);
  transport.audio = document.createElement('audio');
  Object.defineProperty(transport.audio, 'duration', { value: 100, configurable: true });
  transport.audio.currentTime = 25;
  transport.seek.mockClear();
  usePlayer.setState({ status: 'paused', mixing: false, deck: 0 });
  useUi.setState({ fullScreen: false });
});
afterEach(async () => {
  if (app) await unmount(app);
  app = undefined;
  target.remove();
  transport.audio = null;
  useUi.setState({ fullScreen: false });
});
function render() {
  app = mount(Scrubber, { target });
  flushSync();
  const slider = target.querySelector<HTMLElement>('[role=slider]')!;
  slider.getBoundingClientRect = () => ({ left: 10, width: 200 }) as DOMRect;
  slider.setPointerCapture = vi.fn();
  return slider;
}
describe('translated media scrubber', () => {
  it('draws the media clock and refreshes it after a seek', () => {
    const slider = render();
    expect(slider.querySelector('span')?.textContent).toBe('0:25');
    transport.audio!.currentTime = 40;
    transport.audio!.dispatchEvent(new Event('seeked'));
    expect(slider.querySelector('span')?.textContent).toBe('0:40');
  });
  it('seeks on pointer release and ignores a cancelled drag', () => {
    const slider = render();
    slider.dispatchEvent(
      new PointerEvent('pointerdown', { clientX: 110, pointerId: 1, bubbles: true }),
    );
    flushSync();
    expect(transport.seek).not.toHaveBeenCalled();
    slider.dispatchEvent(
      new PointerEvent('pointerup', { clientX: 150, pointerId: 1, bubbles: true }),
    );
    flushSync();
    expect(transport.seek).toHaveBeenCalledWith(70);
    transport.seek.mockClear();
    slider.dispatchEvent(
      new PointerEvent('pointerdown', { clientX: 110, pointerId: 1, bubbles: true }),
    );
    flushSync();
    slider.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1, bubbles: true }));
    flushSync();
    slider.dispatchEvent(
      new PointerEvent('pointerup', { clientX: 190, pointerId: 1, bubbles: true }),
    );
    expect(transport.seek).not.toHaveBeenCalled();
  });
  it('supports keyboard seeking and removes the media listener on teardown', async () => {
    const remove = vi.spyOn(transport.audio!, 'removeEventListener');
    const slider = render();
    slider.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(transport.seek).toHaveBeenCalledWith(30);
    await unmount(app!);
    app = undefined;
    expect(remove).toHaveBeenCalledWith('seeked', expect.any(Function));
  });
  it('pauses requestAnimationFrame while document is hidden and resumes when visible', () => {
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1);
    let hidden = true;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    document.dispatchEvent(new Event('visibilitychange'));
    try {
      usePlayer.setState({ status: 'playing', mixing: false, deck: 0 });
      Object.defineProperty(transport.audio!, 'paused', { value: false, configurable: true });
      render();
      expect(raf).not.toHaveBeenCalled();

      hidden = false;
      document.dispatchEvent(new Event('visibilitychange'));
      flushSync();
      expect(raf).toHaveBeenCalled();
    } finally {
      Object.defineProperty(document, 'hidden', { configurable: true, value: false });
      document.dispatchEvent(new Event('visibilitychange'));
      raf.mockRestore();
    }
  });

  it('pauses the mini scrubber while the full-screen player is open and resumes when closed', () => {
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1);
    try {
      usePlayer.setState({ status: 'playing', mixing: false, deck: 0 });
      Object.defineProperty(transport.audio!, 'paused', { value: false, configurable: true });
      useUi.setState({ fullScreen: true });
      render();
      expect(raf).not.toHaveBeenCalled();

      useUi.setState({ fullScreen: false });
      flushSync();
      expect(raf).toHaveBeenCalled();
    } finally {
      raf.mockRestore();
    }
  });
});
