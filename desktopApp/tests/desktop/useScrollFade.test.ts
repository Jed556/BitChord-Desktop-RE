// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { scrollFadeState, scrollFade } from '@/desktop/useScrollFade';

describe('AutoMidiPlayer scroll edge fade behavior', () => {
  it('does not fade content that fits', () => {
    expect(scrollFadeState(0, 300, 300)).toEqual({ top: 1, bottom: 1, overflowing: false });
    expect(scrollFadeState(0, 300.5, 300)).toEqual({ top: 1, bottom: 1, overflowing: false });
  });
  it('shows the first edge fully and fades only the hidden bottom content', () => {
    expect(scrollFadeState(0, 1000, 300)).toEqual({ top: 1, bottom: 0, overflowing: true });
  });
  it('reveals the last edge when the bottom is reached', () => {
    expect(scrollFadeState(700, 1000, 300)).toEqual({ top: 0, bottom: 1, overflowing: true });
  });
  it('ramps in with scroll distance instead of abruptly cutting off the first row', () => {
    const near = scrollFadeState(1, 1000, 300).top;
    const halfway = scrollFadeState(16, 1000, 300).top;
    expect(near).toBeGreaterThan(halfway);
    expect(halfway).toBeGreaterThan(0);
    expect(scrollFadeState(32, 1000, 300).top).toBe(0);
  });
  it('clamps overscroll so the fade cannot invert', () => {
    expect(scrollFadeState(-20, 1000, 300).top).toBe(1);
    expect(scrollFadeState(900, 1000, 300).bottom).toBe(1);
  });
});

let root: { destroy: () => void } | null = null;
let viewport: HTMLDivElement;
let host: HTMLDivElement;
let frames: FrameRequestCallback[];
let resize: () => void;
beforeEach(() => {
  frames = [];
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => {
    frames.push(fn);
    return frames.length;
  });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resize = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
  viewport = document.createElement('div');
  host = document.createElement('div');
  document.body.append(viewport, host);
});
afterEach(async () => {
  root?.destroy();
  root = null;
  viewport.remove();
  host.remove();
  vi.unstubAllGlobals();
});
async function mount({ width = 300, client = 300, left = 0 } = {}) {
  Object.defineProperties(viewport, {
    offsetWidth: { configurable: true, value: width },
    clientWidth: { configurable: true, value: client },
    clientLeft: { configurable: true, value: left },
    scrollHeight: { configurable: true, value: 1000 },
    clientHeight: { configurable: true, value: 300 },
  });
  root = scrollFade(viewport, { enabled: true }) ?? null;
}
function flushFrames() {
  const pending = frames;
  frames = [];
  pending.forEach((fn) => fn(0));
}

describe('transparent scroll surface masks', () => {
  it('fades the full width with an overlay scrollbar, without an opaque edge strip', async () => {
    await mount();
    expect(viewport.style.maskSize).toBe('100% 100%');
    expect(viewport.style.maskMode).toBe('alpha');
    expect(viewport.style.maskImage).not.toContain('linear-gradient(#000,#000)');
    expect(viewport.hasAttribute('data-scroll-mask')).toBe(true);
    expect(viewport.style.background).toBe('');
    viewport.scrollTop = 100;
    viewport.dispatchEvent(new Event('scroll'));
    flushFrames();
    expect(viewport.style.maskImage).toContain('rgba(0,0,0,0) 0px');
  });
  it('keeps the real left-hand scrollbar opaque without treating borders as scrollbar width', async () => {
    viewport.style.border = '1px solid red';
    await mount({ width: 312, client: 300, left: 11 });
    expect(viewport.style.maskSize).toBe('calc(100% - 10px) 100%, 10px 100%');
    expect(viewport.style.maskPosition).toBe('right top, left top');
    expect(viewport.style.maskMode).toBe('alpha, alpha');
  });
  it('removes the fade when content fits again and restores prior styles on unmount', async () => {
    viewport.style.setProperty('mask-image', 'linear-gradient(white, white)', 'important');
    const original = viewport.style.getPropertyValue('mask-image');
    await mount();
    Object.defineProperty(viewport, 'scrollHeight', { configurable: true, value: 300 });
    resize();
    flushFrames();
    expect(viewport.style.getPropertyValue('mask-image')).toBe(original);
    expect(viewport.style.getPropertyPriority('mask-image')).toBe('important');
    root?.destroy();
    root = null;
    expect(viewport.hasAttribute('data-scroll-mask')).toBe(false);
    expect(viewport.style.getPropertyValue('mask-image')).toBe(original);
  });
});
