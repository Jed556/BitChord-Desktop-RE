import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PREFERENCES, useDesktopPreferences } from '@/desktop/preferences';
import {
  glassAppearance,
  glassDisplacement,
  glassHighlight,
  initializeGlassAppearance,
  LENS_BAND,
  LENS_SCALE,
  liquidGlass,
} from '@/desktop/glass';

let stop: (() => void) | undefined;
let queries: Map<string, MediaQueryList>;
beforeEach(() => {
  queries = new Map();
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => {
    if (!queries.has(query)) {
      const media = new EventTarget() as MediaQueryList;
      Object.defineProperty(media, 'matches', { value: false, writable: true });
      queries.set(query, media);
    }
    return queries.get(query)!;
  });
  useDesktopPreferences.setState({ values: { ...DEFAULT_PREFERENCES } });
});
afterEach(() => {
  stop?.();
  stop = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('glass appearance policy', () => {
  it('uses lighter frost without refraction and keeps accessibility overrides first', () => {
    useDesktopPreferences.setState({
      values: { ...DEFAULT_PREFERENCES, liquidGlass: true, glassPerformance: true },
    });
    stop = initializeGlassAppearance();
    expect(document.documentElement.dataset.glassMode).toBe('frosted');
    expect(document.documentElement.dataset.glassPerformance).toBe('true');
    useDesktopPreferences.setState({
      values: { ...DEFAULT_PREFERENCES, glassPerformance: true, reduceDynamicBlur: true },
    });
    expect(document.documentElement.dataset.glassMode).toBe('solid');
  });
  it('applies saved glass settings immediately and lets reduce blur take precedence', () => {
    useDesktopPreferences.setState({ values: { ...DEFAULT_PREFERENCES, liquidGlass: true } });
    stop = initializeGlassAppearance();
    expect(document.documentElement.dataset.glassMode).toBe('liquid');
    useDesktopPreferences.setState({
      values: { ...DEFAULT_PREFERENCES, liquidGlass: true, reduceDynamicBlur: true },
    });
    expect(document.documentElement.dataset.glassMode).toBe('solid');
    expect(useDesktopPreferences.getState().values.liquidGlass).toBe(true);
    useDesktopPreferences.setState({ values: { ...DEFAULT_PREFERENCES, liquidGlass: true } });
    expect(document.documentElement.dataset.glassMode).toBe('liquid');
    useDesktopPreferences.setState({ values: { ...DEFAULT_PREFERENCES } });
    expect(document.documentElement.dataset.glassMode).toBe('frosted');
  });
  it.each(['(prefers-contrast: more)', '(prefers-reduced-transparency: reduce)'])(
    'responds live to %s and restores the saved preference',
    (query) => {
      useDesktopPreferences.setState({ values: { ...DEFAULT_PREFERENCES, liquidGlass: true } });
      stop = initializeGlassAppearance();
      const media = queries.get(query)!;
      Object.defineProperty(media, 'matches', { value: true });
      media.dispatchEvent(new Event('change'));
      expect(glassAppearance.getState().mode).toBe('solid');
      Object.defineProperty(media, 'matches', { value: false });
      media.dispatchEvent(new Event('change'));
      expect(glassAppearance.getState().mode).toBe('liquid');
    },
  );
  it('keeps static glass when motion is reduced and cleans up root state and listeners', () => {
    useDesktopPreferences.setState({
      values: { ...DEFAULT_PREFERENCES, liquidGlass: true, reduceAnimation: true },
    });
    stop = initializeGlassAppearance();
    expect(glassAppearance.getState()).toEqual({ mode: 'liquid', motion: false });
    expect(document.documentElement.dataset.motionReduced).toBe('true');
    const node = document.createElement('div');
    const surface = liquidGlass(node, false);
    expect(node.hasAttribute('data-glass-surface')).toBe(true);
    expect(node.style.getPropertyValue('--liquid-refraction')).toBe('');
    surface.destroy();
    expect(node.hasAttribute('data-glass-surface')).toBe(false);
    stop();
    stop = undefined;
    expect(document.documentElement.dataset.glassMode).toBeUndefined();
    const media = queries.get('(prefers-contrast: more)')!;
    Object.defineProperty(media, 'matches', { value: true });
    media.dispatchEvent(new Event('change'));
    expect(document.documentElement.dataset.glassMode).toBeUndefined();
  });
});

describe('rounded glass lens', () => {
  it('samples inward monotonically without folding or mirroring, including short surfaces', () => {
    for (const height of [20, 100]) {
      const map = glassDisplacement(100, height, 10);
      const top = map.pixels[(0 * map.width + 49) * 4 + 1]!;
      // SVG's normalized channel is (byte - 128) / 254 + 0.5.
      const displacement = LENS_SCALE * ((top - 128) / 254);
      const band = Math.min(LENS_BAND, (height / 2) * 0.85);
      const xMap = 1 - 0.5 / band;
      const shortLimit = Math.min(band * 0.5, Math.min(50, height / 2) * 0.42);
      const expected = shortLimit * xMap * xMap;
      expect(displacement).toBeCloseTo(expected, 0);

      let previous = -Infinity;
      for (let y = 0; y < map.height; y++) {
        const channel = map.pixels[(y * map.width + 49) * 4 + 1]!;
        const sampledY = y + LENS_SCALE * ((channel - 128) / 254);
        expect(sampledY).toBeGreaterThanOrEqual(0);
        expect(sampledY).toBeLessThanOrEqual(map.height);
        expect(sampledY).toBeGreaterThanOrEqual(previous - 0.5);
        previous = sampledY;
      }
    }
    const small = glassDisplacement(100, 20, 10);
    // Within the bevel band (band = 8.5), upper-half pixels sample inward/downward (channel > 128),
    // while the exact centre stays neutral (channel === 128).
    expect(small.pixels[(1 * small.width + 49) * 4 + 1]).toBeGreaterThan(128);
    expect(small.pixels[(Math.floor(small.height / 2) * small.width + 49) * 4 + 1]).toBe(128);
  });

  it('builds the SVG at full lens strength with a truly neutral centre, then releases it', () => {
    const disconnect = vi.fn();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect = disconnect;
      },
    );
    vi.spyOn(CSS, 'supports').mockReturnValue(true);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      putImageData: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,');
    useDesktopPreferences.setState({ values: { ...DEFAULT_PREFERENCES, liquidGlass: true } });
    stop = initializeGlassAppearance();
    const node = document.createElement('div');
    vi.spyOn(node, 'getBoundingClientRect').mockReturnValue({ width: 100, height: 60 } as DOMRect);
    const surface = liquidGlass(node);
    try {
      const id = node.style.getPropertyValue('--liquid-refraction').match(/#([^"\)]+)/)![1]!;
      const filter = document.getElementById(id)!;
      const maps = [...filter.querySelectorAll('feDisplacementMap')];
      expect(maps.map((map) => map.getAttribute('scale'))).toEqual([
        String(Math.round(LENS_SCALE * 1.08)),
        String(LENS_SCALE),
        String(Math.round(LENS_SCALE * 0.92)),
      ]);
      expect(node.style.getPropertyValue('--glass-rim-map')).toContain('data:image/png');
      for (const name of ['feFuncR', 'feFuncG']) {
        const transfer = filter.querySelector(name)!;
        const neutral =
          (128 / 255) * Number(transfer.getAttribute('slope')) +
          Number(transfer.getAttribute('intercept'));
        expect(neutral).toBe(0.5);
      }
      useDesktopPreferences.setState({
        values: { ...DEFAULT_PREFERENCES, reduceDynamicBlur: true },
      });
      expect(document.getElementById(id)).toBeNull();
      expect(node.style.getPropertyValue('--liquid-refraction')).toBe('');
      expect(node.style.getPropertyValue('--glass-rim-map')).toBe('');
      expect(disconnect).toHaveBeenCalledOnce();
    } finally {
      surface.destroy();
    }
  });

  it('bends opposite edges symmetrically inward while keeping the centre undistorted', () => {
    const map = glassDisplacement(100, 60, 20);
    const pixel = (x: number, y: number) => [
      ...map.pixels.slice((y * map.width + x) * 4, (y * map.width + x) * 4 + 4),
    ];
    expect(pixel(50, 30)).toEqual([128, 128, 128, 255]);
    expect(pixel(1, 30)[0]).toBeGreaterThan(128);
    expect(pixel(98, 30)[0]).toBeLessThan(128);
    expect(pixel(1, 30)[0]! + pixel(98, 30)[0]!).toBe(256);
    expect(pixel(50, 1)[1]).toBeGreaterThan(128);
    expect(pixel(50, 58)[1]).toBeLessThan(128);
    expect(pixel(0, 0)).toEqual([128, 128, 128, 255]);
  });

  it('lights top-left and bottom-right rims brightly while fading opposite corners', () => {
    const rim = glassHighlight(100, 60, 20);
    const alpha = (x: number, y: number) => rim.pixels[(y * rim.width + x) * 4 + 3]!;
    expect(alpha(2, 2)).toBeGreaterThan(120);
    expect(alpha(97, 57)).toBeGreaterThan(120);
    expect(alpha(50, 1)).toBeGreaterThanOrEqual(70);
    expect(alpha(50, 1)).toBeLessThanOrEqual(115);
    expect(alpha(97, 2)).toBeLessThan(20);
    expect(alpha(2, 57)).toBeLessThan(20);
  });
  it('refracts roundly along a wide 668x56 pill without mirroring or pinching', () => {
    const map = glassDisplacement(668, 56, 28);
    const midX = Math.floor(map.width / 2);
    const midY = Math.floor(map.height / 2);
    const midIdx = (midY * map.width + midX) * 4;
    expect([...map.pixels.slice(midIdx, midIdx + 4)]).toEqual([128, 128, 128, 255]);

    let previous = -Infinity;
    for (let y = 0; y < map.height; y++) {
      const channelG = map.pixels[(y * map.width + midX) * 4 + 1]!;
      const cssY = ((y + 0.5) / map.height) * 56;
      const sampledY = cssY + LENS_SCALE * ((channelG - 128) / 254);
      expect(sampledY).toBeGreaterThanOrEqual(previous - 0.5);
      previous = sampledY;
    }

    const quarterX = Math.round(map.width * 0.75);
    const channelR = map.pixels[(0 * map.width + quarterX) * 4]!;
    const dx = Math.abs(LENS_SCALE * ((channelR - 128) / 254));
    expect(dx).toBeGreaterThan(10);
    expect(dx).toBeLessThan(18);
  });

  it('bounds map allocation for large surfaces and clamps oversized corner radii', () => {
    const map = glassDisplacement(3840, 2160, 9999);
    expect(map.width).toBe(384);
    expect(map.height).toBe(216);
    expect(map.pixels.length).toBe(384 * 216 * 4);
    expect(glassDisplacement(100, 60, 9999)).toEqual(glassDisplacement(100, 60, 30));
  });
});
