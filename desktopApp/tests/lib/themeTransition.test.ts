import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearThemeReveal, revealThemeFrom } from '@/lib/themeTransition';
import { initializeTheme, useTheme } from '@/state/theme';

vi.mock('@/tooltip/tooltipManager', () => ({ tooltipManager: { hide: vi.fn() } }));

interface TestAnimation {
  playState: string;
  finished: Promise<void>;
  cancel: ReturnType<typeof vi.fn>;
  finish: () => void;
  fail: () => void;
}
let animations: TestAnimation[];
let origin: HTMLButtonElement;
let stop: () => void;

beforeEach(() => {
  animations = [];
  document.body.innerHTML =
    '<main id="app"><button>Theme</button><div id="scroll"><input id="input" name="search"><svg><defs><clipPath id="mask" /></defs><path clip-path="url(#mask)" /></svg></div></main>';
  origin = document.querySelector('button')!;
  vi.spyOn(origin, 'getBoundingClientRect').mockReturnValue({
    left: 10,
    top: 20,
    width: 30,
    height: 40,
  } as DOMRect);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
    window.setTimeout(() => callback(0), 0),
  );
  vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
  vi.spyOn(window, 'matchMedia').mockReturnValue({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  } as unknown as MediaQueryList);
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  vi.spyOn(Element.prototype, 'animate').mockImplementation(() => {
    let finish!: () => void, fail!: () => void;
    const finished = new Promise<void>((resolve, reject) => {
      finish = resolve;
      fail = () => reject(new Error('cancelled'));
    });
    const animation: TestAnimation = {
      playState: 'running',
      finished,
      finish: () => {
        animation.playState = 'finished';
        finish();
      },
      fail,
      cancel: vi.fn(() => {
        animation.playState = 'idle';
        fail();
      }),
    };
    animations.push(animation);
    return animation as unknown as Animation;
  });
  useTheme.setState({ theme: 'light', preference: 'light' });
  stop = initializeTheme();
});

afterEach(async () => {
  stop();
  await Promise.resolve();
  document.body.innerHTML = '';
  delete document.documentElement.dataset.reduceAnimation;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const toggle = () => revealThemeFrom(origin, () => useTheme.getState().toggle());
const layerCount = () => document.querySelectorAll('.theme-reveal-layer').length;

describe('circular theme reveal', () => {
  it('expands from the control center and keeps inert copies with local SVG references and input state', async () => {
    const input = document.querySelector('input')!;
    input.value = 'current search';
    document.querySelector('#scroll')!.scrollTop = 140;
    await toggle();
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(Element.prototype.animate).toHaveBeenCalledWith(
      {
        clipPath: [
          'circle(0px at 25px 40px)',
          expect.stringMatching(/^circle\(\d+px at 25px 40px\)$/),
        ],
      },
      expect.objectContaining({ duration: 560, fill: 'both' }),
    );
    expect(layerCount()).toBe(2);
    const layers = [...document.querySelectorAll<HTMLElement>('.theme-reveal-layer')];
    for (const layer of layers) {
      expect(layer.inert).toBe(true);
      expect(layer.getAttribute('aria-hidden')).toBe('true');
      expect(layer.querySelector('input')!.value).toBe('current search');
      const mask = layer.querySelector('clipPath')!;
      expect(mask.id).not.toBe('mask');
      expect(layer.querySelector('path')!.getAttribute('clip-path')).toBe(`url(#${mask.id})`);
      expect(layer.querySelector('[id$="scroll"]')!.scrollTop).toBe(140);
    }
    animations[0]!.finish();
    await Promise.resolve();
    expect(layerCount()).toBe(0);
    expect(document.documentElement.classList.contains('theme-revealing')).toBe(false);
  });

  it('honors a burst of toggles without cancelling running circles or losing the final saved choice', async () => {
    await Promise.all(Array.from({ length: 11 }, toggle));
    expect(animations).toHaveLength(11);
    expect(animations.every((animation) => animation.cancel.mock.calls.length === 0)).toBe(true);
    expect(useTheme.getState().theme).toBe('dark');
    expect(localStorage.getItem('bitchord:theme')).toBe('dark');
    animations[7]!.finish();
    await Promise.resolve();
    expect(layerCount()).toBe(4);
    animations[10]!.finish();
    await Promise.resolve();
    expect(layerCount()).toBe(0);
  });

  it.each(['reduced motion', 'app reduced animation', 'hidden', 'unsupported'])(
    'applies directly for %s',
    async (mode) => {
      if (mode === 'reduced motion')
        vi.mocked(window.matchMedia).mockReturnValue({ matches: true } as MediaQueryList);
      if (mode === 'app reduced animation')
        document.documentElement.dataset.reduceAnimation = 'true';
      if (mode === 'hidden')
        Object.defineProperty(document, 'hidden', { configurable: true, value: true });
      if (mode === 'unsupported')
        Object.defineProperty(Element.prototype, 'animate', {
          configurable: true,
          value: undefined,
        });
      await toggle();
      expect(useTheme.getState().theme).toBe('dark');
      expect(layerCount()).toBe(0);
    },
  );

  it('still applies the theme if snapshot or animation setup fails', async () => {
    vi.spyOn(origin, 'getBoundingClientRect').mockImplementationOnce(() => {
      throw new Error('unavailable');
    });
    await toggle();
    expect(useTheme.getState().theme).toBe('dark');
    vi.mocked(Element.prototype.animate).mockImplementationOnce(() => {
      throw new Error('unavailable');
    });
    await toggle();
    expect(useTheme.getState().theme).toBe('light');
    expect(layerCount()).toBe(0);
  });

  it('cleans cancelled waves and no-op preference changes', async () => {
    await revealThemeFrom(origin, () => useTheme.getState().setPreference('light'));
    expect(layerCount()).toBe(0);
    await toggle();
    animations[0]!.fail();
    await Promise.resolve();
    await Promise.resolve();
    expect(layerCount()).toBe(0);
  });

  it('clears snapshots on resize and discards captures queued before teardown', async () => {
    await toggle();
    window.dispatchEvent(new Event('resize'));
    expect(layerCount()).toBe(0);
    const update = vi.fn();
    const capture = revealThemeFrom(origin, update);
    clearThemeReveal();
    await capture;
    expect(update).not.toHaveBeenCalled();
  });

  it('passes a control origin through both store actions', async () => {
    useTheme.getState().toggle(origin);
    await vi.waitFor(() => expect(animations).toHaveLength(1));
    useTheme.getState().setPreference('light', origin);
    await vi.waitFor(() => expect(animations).toHaveLength(2));
    expect(useTheme.getState().preference).toBe('light');
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it('preserves scrollable-page selector targets in snapshot layers', async () => {
    const main = document.createElement('main');
    main.id = 'scrollable-page';
    main.className = 'desktop-scrollable-page';
    document.querySelector('#app')!.append(main);

    await toggle();
    const layers = [...document.querySelectorAll<HTMLElement>('.theme-reveal-layer')];
    expect(layers.length).toBeGreaterThan(0);
    for (const layer of layers) {
      const clone = layer.querySelector('[id$="scrollable-page"], .desktop-scrollable-page');
      expect(clone).not.toBeNull();
    }
  });
});
