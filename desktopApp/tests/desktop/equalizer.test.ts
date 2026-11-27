import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  EQ_PRESETS,
  equalizerResponseDb,
  manualCurve,
  matchingPreset,
  toneCurve,
} from '@/desktop/equalizer';
import { createOutputEffects } from '@/desktop/audioEffects';
import { useDesktopPreferences, validatePreferences } from '@/desktop/preferences';

describe('equalizer response', () => {
  it('boosts and cuts each manual bell in the requested direction, including headroom', () => {
    for (const index of [1, 2, 3, 4, 5]) {
      for (const gain of [-6, 6]) {
        const bands = [0, 0, 0, 0, 0, 0, 0];
        bands[index] = gain;
        const c = manualCurve(bands);
        const hz = [60, 150, 400, 1000, 2500, 6000, 14000][index]!;
        const net = equalizerResponseDb(c.gains, c.qs, hz) + c.preampDb;
        expect(net * Math.sign(gain)).toBeGreaterThan(2.9);
      }
    }
  });

  it('lifts the bass below its shelf and the treble above its shelf', () => {
    const bass = manualCurve(EQ_PRESETS['Bass boost']!);
    const treble = manualCurve(EQ_PRESETS['Treble boost']!);
    expect(equalizerResponseDb(bass.gains, bass.qs, 30) + bass.preampDb).toBeGreaterThan(2);
    expect(equalizerResponseDb(treble.gains, treble.qs, 19000) + treble.preampDb).toBeGreaterThan(
      2,
    );
  });

  it('keeps neutral and cut-only curves at unity headroom', () => {
    expect(manualCurve([]).preampDb).toBeCloseTo(0);
    expect(manualCurve([-6, -4, -2, -3, -4, -1, -5]).preampDb).toBeCloseTo(0);
    expect(toneCurve(0, 0, 1).gains.every((gain) => gain === 0)).toBe(true);
  });

  it('accounts for overlapping boosts instead of only the largest slider', () => {
    const c = manualCurve([0, 6, 6, 6, 0, 0, 0]);
    expect(c.preampDb).toBeLessThan(-3);
    expect(c.preampDb).toBeGreaterThan(-6);
  });

  it('makes left warm, right bright, up forward and down scooped', () => {
    const bright = toneCurve(6, 0, 1),
      warm = toneCurve(-6, 0, 1);
    expect(equalizerResponseDb(bright.gains, bright.qs, 60)).toBeLessThan(-5);
    expect(equalizerResponseDb(bright.gains, bright.qs, 14000)).toBeGreaterThan(5);
    expect(equalizerResponseDb(warm.gains, warm.qs, 60)).toBeGreaterThan(5);
    expect(equalizerResponseDb(warm.gains, warm.qs, 14000)).toBeLessThan(-5);
    for (const contour of [-6, 6]) {
      const c = toneCurve(0, contour, 1);
      expect(equalizerResponseDb(c.gains, c.qs, 1000)).toBeCloseTo(contour, 4);
    }
  });

  it('narrows the contour without increasing its gain in Focused mode', () => {
    const broad = toneCurve(0, 6, 1),
      focused = toneCurve(0, 6, 0.7 / 2.2);
    expect(equalizerResponseDb(broad.gains, broad.qs, 1000)).toBeCloseTo(6);
    expect(equalizerResponseDb(focused.gains, focused.qs, 1000)).toBeCloseTo(6);
    expect(equalizerResponseDb(focused.gains, focused.qs, 400)).toBeLessThan(
      equalizerResponseDb(broad.gains, broad.qs, 400),
    );
  });

  it('recognizes a restored preset by its actual bands', () => {
    expect(matchingPreset([...EQ_PRESETS.Rock!])).toBe('Rock');
    expect(matchingPreset([0, 0, 0, 0.5, 0, 0, 0])).toBe('Custom');
    expect(matchingPreset([0, 0, 0, 0, 0, 0, 0])).toBe('Flat');
  });

  it('defaults and clamps the stored balance without changing existing curves', () => {
    expect(validatePreferences(null).equalizerBalance).toBe(0);
    expect(validatePreferences({ equalizerBalance: -5 }).equalizerBalance).toBe(-1);
    expect(validatePreferences({ equalizerBalance: 5 }).equalizerBalance).toBe(1);
    expect(validatePreferences({ equalizerBalance: NaN }).equalizerBalance).toBe(0);
  });
});

describe('shared output effects', () => {
  class Param {
    value = 0;
    setTargetAtTime(value: number) {
      this.value = value;
    }
  }
  class Node {
    gain = new Param();
    Q = new Param();
    connect(_target?: unknown) {
      return this;
    }
    disconnect() {}
  }
  let gains: Node[], filters: Node[], effects: ReturnType<typeof createOutputEffects>;
  beforeEach(() => {
    gains = [];
    filters = [];
    vi.stubGlobal(
      'GainNode',
      class extends Node {
        constructor() {
          super();
          gains.push(this);
        }
      },
    );
    vi.stubGlobal(
      'BiquadFilterNode',
      class extends Node {
        constructor() {
          super();
          filters.push(this);
        }
      },
    );
    for (const name of ['ChannelSplitterNode', 'ChannelMergerNode', 'DynamicsCompressorNode'])
      vi.stubGlobal(name, Node);
    useDesktopPreferences.setState({
      values: validatePreferences({
        equalizerEnabled: true,
        equalizerMode: 'manual',
        equalizerBands: [0, 0, 0, 6, 0, 0, 0],
        eqTilt: -5,
        eqContour: -4,
      }),
    });
    effects = createOutputEffects(
      { currentTime: 1, sampleRate: 48000 } as AudioContext,
      {} as AudioNode,
    );
  });
  afterEach(() => {
    effects.dispose();
    vi.unstubAllGlobals();
  });
  const set = (change: Record<string, unknown>) =>
    useDesktopPreferences.setState({
      values: validatePreferences({ ...useDesktopPreferences.getState().values, ...change }),
    });

  it('routes manual and dynamic tuning to independent slots when switching', () => {
    expect(filters.map((node) => node.gain.value)).toEqual([0, 0, 0, 6, 0, 0, 0, 0, 0, 0]);
    expect(gains[1]!.gain.value).toBeGreaterThan(0.7);
    set({ equalizerMode: 'dynamic' });
    expect(filters.map((node) => node.gain.value)).toEqual([0, 0, 0, 0, 0, 0, 0, 5, -4, -5]);
    set({ equalizerMode: 'manual' });
    expect(filters[3]!.gain.value).toBe(6);
    expect(filters.slice(7).every((node) => node.gain.value === 0)).toBe(true);
  });

  it('balances the correct output and bypasses both EQ and balance when off', () => {
    // input, preamp, L→L, L→R, R→L, R→R
    set({ equalizerBalance: 1 });
    expect(gains.slice(2).map((node) => node.gain.value)).toEqual([0, 0, 0, 1]);
    set({ equalizerBalance: -1 });
    expect(gains.slice(2).map((node) => node.gain.value)).toEqual([1, 0, 0, 0]);
    set({ equalizerEnabled: false });
    expect(gains.slice(2).map((node) => node.gain.value)).toEqual([1, 0, 0, 1]);
    expect(gains[1]!.gain.value).toBe(1);
    expect(filters.every((node) => node.gain.value === 0)).toBe(true);
  });

  it('applies balance after spatial crossfeed, keeping a muted side silent', () => {
    set({ spatialAudio: true, equalizerBalance: -1 });
    expect(gains.slice(2).map((node) => node.gain.value || 0)).toEqual([1.15, 0, -0.15, 0]);
    set({ equalizerBalance: 1 });
    expect(gains.slice(2).map((node) => node.gain.value || 0)).toEqual([0, -0.15, 0, 1.15]);
  });

  it('bypasses Web Audio DSP nodes directly to destination when both EQ and spatial audio are off', () => {
    set({ equalizerEnabled: false, spatialAudio: false });
    const dest = { label: 'destination' } as unknown as AudioNode;
    const connectSpy = vi.spyOn(Node.prototype, 'connect');
    const customEffects = createOutputEffects(
      { currentTime: 1, sampleRate: 48000 } as AudioContext,
      dest,
    );
    const input = gains.at(-6)!;
    const preamp = gains.at(-5)!;
    // Direct connection: input.connect(dest) should occur while bypassing.
    expect(
      connectSpy.mock.calls.some(
        (call, idx) => connectSpy.mock.instances[idx] === input && call[0] === dest,
      ),
    ).toBe(true);

    connectSpy.mockClear();
    set({ spatialAudio: true });
    expect(
      connectSpy.mock.calls.some(
        (call, idx) => connectSpy.mock.instances[idx] === input && call[0] === preamp,
      ),
    ).toBe(true);
    customEffects.dispose();
    connectSpy.mockRestore();
  });
});
