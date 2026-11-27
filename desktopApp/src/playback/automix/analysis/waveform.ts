// Three-band peak envelopes, adapted from Android's MixWaveform.kt.
// Copyright (C) 2026 Kushagra Singh. GPL-3.0-or-later.

/** Compact, evenly spaced peaks over the decoded track; not a phrase-energy estimate. */
export interface MixWaveform {
  durationSec: number;
  low: Float32Array;
  mid: Float32Array;
  high: Float32Array;
}

/** Runs in the analysis worker, using PCM already decoded for analysis. */
export function buildMixWaveform(samples: Float32Array, sampleRate: number): MixWaveform {
  const durationSec = sampleRate > 0 ? samples.length / sampleRate : 0;
  // 40 peaks/second preserves transients within a beat without storing decoded audio.
  const bins = Math.ceil(durationSec * 40);
  const low = new Float32Array(bins),
    mid = new Float32Array(bins),
    high = new Float32Array(bins);
  const lowA = 1 - Math.exp((-2 * Math.PI * 200) / sampleRate);
  const highA = 1 - Math.exp((-2 * Math.PI * 2500) / sampleRate);
  let l1 = 0,
    l2 = 0,
    h1 = 0,
    h2 = 0;
  for (let i = 0; i < samples.length && bins; i++) {
    const x = Number.isFinite(samples[i]) ? samples[i]! : 0;
    l1 += lowA * (x - l1);
    l2 += lowA * (l1 - l2);
    h1 += highA * (x - h1);
    h2 += highA * (h1 - h2);
    const bin = Math.min(bins - 1, Math.floor((i * bins) / samples.length));
    low[bin] = Math.max(low[bin]!, Math.abs(l2));
    mid[bin] = Math.max(mid[bin]!, Math.abs(h2 - l2));
    high[bin] = Math.max(high[bin]!, Math.abs(x - h2));
  }
  return { durationSec, low, mid, high };
}
