// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AUTO_MIX_ARTWORK_TUNING,
  autoMixVisualFeed,
  blurRadiusPx,
  buildMottledNoiseField,
  computeArtworkProgress,
  fillMottledAlphaBuffer,
  revealProgress,
  useAutoMixVisual,
  windowAfter,
} from '@/playback/automix/visualFeed';

describe('AutoMix visual reveal & feed', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    autoMixVisualFeed.resetForTests();
  });

  afterEach(() => {
    autoMixVisualFeed.resetForTests();
    vi.useRealTimers();
  });

  it('schedules the artwork reveal window after swap respecting lead time and minimum window', () => {
    // Prepared well ahead -> uses standard 0.6s cosmetic lag and 2.6s duration.
    expect(windowAfter(10, 20, 3)).toEqual({
      startSec: 10 + AUTO_MIX_ARTWORK_TUNING.START_LAG_AFTER_SWAP,
      endSec: 10 + AUTO_MIX_ARTWORK_TUNING.START_LAG_AFTER_SWAP + AUTO_MIX_ARTWORK_TUNING.WINDOW_SECONDS,
    });

    // Too little overlap remaining after swap -> skips dissolve cleanly.
    expect(windowAfter(10, 10.7, 3)).toBeNull();

    // Late arm close to swap prefers prepare lead while still preserving MIN_WINDOW_SECONDS.
    const late = windowAfter(10, 12.2, 0.2)!;
    expect(late.startSec).toBeCloseTo(11.3, 5);
    expect(late.endSec - late.startSec).toBeCloseTo(0.9, 5);

    const tight = windowAfter(10, 11.4, 0.2)!;
    expect(tight.startSec).toBeCloseTo(10.6, 5);
    expect(tight.endSec - tight.startSec).toBeCloseTo(
      AUTO_MIX_ARTWORK_TUNING.MIN_WINDOW_SECONDS,
      5,
    );
  });

  it('computes reveal progression and quadratic blur radius', () => {
    expect(revealProgress(0)).toBe(0);
    expect(revealProgress(0.5)).toBeCloseTo(0.5, 5);
    expect(revealProgress(1)).toBe(1);

    expect(blurRadiusPx(0)).toBe(0);
    expect(blurRadiusPx(0.01)).toBeGreaterThan(19);
    expect(blurRadiusPx(AUTO_MIX_ARTWORK_TUNING.BLUR_END_PROGRESS)).toBe(0);
    expect(blurRadiusPx(1)).toBe(0);
  });

  it('generates deterministic 3-octave mottled noise fields and alpha ramp', () => {
    const a = buildMottledNoiseField(32, 7);
    const b = buildMottledNoiseField(32, 7);
    const c = buildMottledNoiseField(32, 8);
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);

    const rgba = new Uint8ClampedArray(a.length * 4);
    fillMottledAlphaBuffer(a, 0, rgba);
    expect(Array.from(rgba).filter((_, i) => i % 4 === 3).every((v) => v === 0)).toBe(true);

    fillMottledAlphaBuffer(a, 0.5, rgba);
    const midAlphas = Array.from(rgba).filter((_, i) => i % 4 === 3);
    expect(midAlphas.some((v) => v > 0 && v < 255)).toBe(true);

    fillMottledAlphaBuffer(a, 1, rgba);
    expect(Array.from(rgba).filter((_, i) => i % 4 === 3).every((v) => v === 255)).toBe(true);
  });

  it('tracks lifecycle from arm through swap/advance to complete and honors preference fences', () => {
    const out = { entryId: 'e1', videoId: 'v1', artworkUrl: 'https://img.example/1.jpg' };
    const inc = { entryId: 'e2', videoId: 'v2', artworkUrl: 'https://img.example/2.jpg' };

    const gen = autoMixVisualFeed.arm(out, inc, 10, 20);
    expect(useAutoMixVisual.getState().state?.phase).toBe('armed');

    vi.advanceTimersByTime(2000);
    autoMixVisualFeed.start(gen, 10, 20);
    autoMixVisualFeed.swap(gen, 15, 20);

    const afterSwap = useAutoMixVisual.getState().state!;
    expect(afterSwap.phase).toBe('mixing');
    expect(afterSwap.swapSec).toBe(15);
    expect(afterSwap.artworkWindow).toEqual({ startSec: 15.6, endSec: 18.2 });
    expect(autoMixVisualFeed.isAllowed(afterSwap, true, true, 'main')).toBe(true);
    expect(autoMixVisualFeed.isAllowed(afterSwap, false, true, 'main')).toBe(false);

    // Toggling preference mid-mix fences the interrupted mix generation.
    autoMixVisualFeed.notePreferenceToggle('main', false);
    expect(autoMixVisualFeed.isAllowed(afterSwap, true, true, 'main')).toBe(false);
    expect(autoMixVisualFeed.isAllowed(afterSwap, true, true, 'mini')).toBe(true);

    autoMixVisualFeed.advance(gen, 16.9, 20);
    const mid = useAutoMixVisual.getState().state!;
    expect(mid.artworkProgress).toBeCloseTo(0.5, 4);
    expect(computeArtworkProgress(mid, 18.2)).toBe(1);

    autoMixVisualFeed.complete(gen);
    expect(useAutoMixVisual.getState().state?.phase).toBe('completed');

    const gen2 = autoMixVisualFeed.arm(out, inc, 30, 40);
    autoMixVisualFeed.start(gen2, 30, 40);
    autoMixVisualFeed.cancel(gen2);
    expect(useAutoMixVisual.getState().state?.phase).toBe('cancelled');
  });
});
