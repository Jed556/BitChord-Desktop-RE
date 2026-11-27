import { expect, it } from 'vitest';
import { buildMixWaveform } from '@/playback/automix/analysis/waveform';
import { waveformPaths } from '@/shell/automixWaveform';
import type { AutomixOverviewDeck } from '@/playback/automix/engine/autodj';

it('separates decoded bass, midrange and treble peaks and retains silent time', () => {
  const rate = 44100;
  const samples = Float32Array.from({ length: rate * 4 }, (_, i) => {
    const second = Math.floor(i / rate);
    return second === 3 ? 0 : Math.sin((2 * Math.PI * [20, 1000, 9000][second]! * i) / rate) * 0.5;
  });
  const wave = buildMixWaveform(samples, rate);
  const peak = (band: Float32Array, sec: number) =>
    Math.max(...band.slice(sec * 40 + 10, (sec + 1) * 40));
  expect(wave.durationSec).toBe(4);
  expect(wave.low).toHaveLength(160);
  expect(peak(wave.low, 0)).toBeGreaterThan(peak(wave.mid, 0) * 3);
  expect(peak(wave.mid, 1)).toBeGreaterThan(peak(wave.low, 1) * 3);
  expect(peak(wave.high, 2)).toBeGreaterThan(peak(wave.mid, 2) * 3);
  for (const band of [wave.low, wave.mid, wave.high]) expect(peak(band, 3)).toBeLessThan(1e-6);
});

it('crops cue windows without stretching absent audio or using coarse energy as peaks', () => {
  const wave = buildMixWaveform(new Float32Array(1000).fill(0.3), 100);
  const deck: AutomixOverviewDeck = {
    videoId: 'a',
    title: 'a',
    artist: '',
    bpm: null,
    durationSec: 10,
    cue: [8, 10],
    waveform: wave,
    energy: [1],
    analyzing: false,
  };
  const paths = waveformPaths(deck, 71);
  expect(paths).toHaveLength(3);
  // The outgoing audio has ended in the right-hand context of the popup.
  expect(paths[0]).toContain('399,71.00');
  expect(paths.join('')).not.toMatch(/NaN|Infinity/);
  expect(waveformPaths({ ...deck, waveform: undefined }, 71)).toEqual([]);
  expect(waveformPaths({ ...deck, cue: [5, 5] }, 71)).toEqual([]);
  expect(waveformPaths({ ...deck, cue: [2, 4], repeats: 4 }, 71)[0]).not.toContain('399,71.00');
});

it('keeps silence flat and rejects invalid sample rates', () => {
  const wave = buildMixWaveform(new Float32Array(100), 100);
  expect([...wave.low, ...wave.mid, ...wave.high].every((v) => v === 0)).toBe(true);
  expect(buildMixWaveform(new Float32Array(0), 0).low).toHaveLength(0);
});
