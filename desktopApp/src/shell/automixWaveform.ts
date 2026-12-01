import type { AutomixOverviewDeck } from '@/playback/automix/engine/autodj';

// Match MixViewPopup.kt: the transition occupies the middle, with 24% context either side.
export const MIX_WIDTH = 400;
export const BOX_START = (MIX_WIDTH * 0.24) / 1.48;
export const BOX_END = MIX_WIDTH - BOX_START;

/** Crop actual PCM peaks to the cue window. A missing decode stays empty. */
export function waveformPaths(
  deck: AutomixOverviewDeck,
  centre: number,
  fallbackCue?: [number, number],
): string[] {
  const wave = deck.waveform,
    cue = deck.cue ?? fallbackCue ?? null;
  if (!wave || !cue || cue[1] <= cue[0] || wave.durationSec <= 0 || !wave.low.length) return [];
  const repeats = deck.repeats ?? 1;
  const span = (cue[1] - cue[0]) * repeats;
  const shownStart = cue[0] - span * 0.24;
  const count = 400;
  return [wave.low, wave.mid, wave.high].map((band, layer) => {
    const values = Array.from({ length: count }, (_, col) => {
      let from = shownStart + (col / count) * span * 1.48;
      let to = shownStart + ((col + 1) / count) * span * 1.48;
      if (deck.repeats !== undefined && from >= cue[0] && from < cue[0] + span) {
        const length = cue[1] - cue[0];
        from = cue[0] + ((from - cue[0]) % length);
        to = Math.min(cue[1], from + (span * 1.48) / count);
      } else if (deck.repeats !== undefined && from >= cue[0] + span) {
        // After releasing a repeated loop, the song continues from the loop's end.
        const offset = span - (cue[1] - cue[0]);
        from -= offset;
        to -= offset;
      }
      if (to <= 0 || from >= wave.durationSec) return 0;
      const a = Math.max(0, Math.floor((from / wave.durationSec) * band.length));
      const b = Math.min(
        band.length,
        Math.max(a + 1, Math.ceil((to / wave.durationSec) * band.length)),
      );
      let peak = 0;
      for (let i = a; i < b; i++) peak = Math.max(peak, band[i] ?? 0);
      return Number.isFinite(peak) ? peak : 0;
    });
    // Mobile normalizes each visible band by its 97th percentile, retaining quiet gaps.
    const sorted = values.filter((v) => v > 0).sort((a, b) => a - b);
    const reference = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.97))] ?? 0;
    const ceiling = [1, 0.82, 0.5][layer]! * 47.3;
    const height = (v: number) => (reference > 1e-6 ? Math.min(1.08, v / reference) * ceiling : 0);
    const top = values.map((v, i) => `${i},${(centre - height(v)).toFixed(2)}`);
    const bottom = values.map((v, i) => `${i},${(centre + height(v)).toFixed(2)}`).reverse();
    return `M${top.join(' L')} L${bottom.join(' L')} Z`;
  });
}

export function faderPath(levels: number[], centre: number) {
  return levels
    .map(
      (gain, i) =>
        `${i ? 'L' : 'M'}${(BOX_START + ((BOX_END - BOX_START) * i) / Math.max(1, levels.length - 1)).toFixed(2)},${(centre + 55 * (1 - Math.max(0, Math.min(1, gain)))).toFixed(2)}`,
    )
    .join(' ');
}
