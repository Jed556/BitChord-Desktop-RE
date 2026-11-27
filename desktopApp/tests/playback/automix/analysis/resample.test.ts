// @vitest-environment node
import { expect, it } from 'vitest';
import { resampleMono } from '@/playback/automix/analysis/resample';

const signal = () => new AbortController().signal;
const rms = (samples: Float32Array) =>
  Math.sqrt(samples.reduce((sum, v) => sum + v * v, 0) / samples.length);
const tone = (hz: number) =>
  Float32Array.from({ length: 44100 }, (_, i) => Math.sin((2 * Math.PI * hz * i) / 44100));

it.each([2, 4] as const)(
  'preserves the pass band and rejects frequencies above the new Nyquist at divisor %i',
  async (divisor) => {
    const low = await resampleMono(tone(440), divisor, signal());
    const high = await resampleMono(tone(16000), divisor, signal());
    expect(low.length).toBe(44100 / divisor);
    expect(rms(low.subarray(100, -100))).toBeCloseTo(Math.SQRT1_2, 3);
    expect(rms(high.subarray(100, -100))).toBeLessThan(0.0001);
  },
);

it('keeps constant levels and impulse timing, including short inputs', async () => {
  const dc = await resampleMono(new Float32Array(44100).fill(0.4), 4, signal());
  expect(dc[100]).toBeCloseTo(0.4, 6);
  const impulse = new Float32Array(1024);
  impulse[512] = 1;
  const output = await resampleMono(impulse, 4, signal());
  const peak = output.reduce((best, v, i) => (v > output[best]! ? i : best), 0);
  expect(peak).toBe(128);
  expect(await resampleMono(new Float32Array(1), 4, signal())).toHaveLength(0);
});

it('stops a long resample when cancellation arrives between batches', async () => {
  const controller = new AbortController();
  const resampling = resampleMono(new Float32Array(88200), 2, controller.signal);
  controller.abort(new Error('resample cancelled'));
  await expect(resampling).rejects.toThrow('resample cancelled');
});
