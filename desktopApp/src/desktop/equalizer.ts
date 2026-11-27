export const EQ_FREQUENCIES = [60, 150, 400, 1000, 2500, 6000, 14000];
export const EQ_PRESETS: Record<string, number[]> = {
  Flat: [0, 0, 0, 0, 0, 0, 0],
  Acoustic: [3, 1.5, 0, 1.5, 2.5, 2, 1],
  'Bass boost': [6, 4, 1.5, 0, 0, 0, 0],
  'Bass cut': [-6, -4, -1.5, 0, 0, 0, 0],
  Vocal: [-3, -1.5, 1, 3.5, 3, 1, -1],
  'Treble boost': [0, 0, 0, 0, 1.5, 3.5, 5],
  'Treble cut': [0, 0, 0, 0, -1.5, -3.5, -5],
  Loudness: [6, 3.5, 0, -1.5, -1, 2, 5],
  'Spoken word': [-5, -2.5, 1.5, 4, 3.5, 1.5, -2],
  Electronic: [5, 3, -1, 0, 1, 3, 4],
  Rock: [4, 2.5, -1, -1.5, 1, 3, 3.5],
  'Hip hop': [6, 4, 0.5, -1, 0.5, 2, 2.5],
  Jazz: [3, 1.5, 0, 1, 1.5, 2, 2.5],
  Classical: [3, 2, 0, 0, 1, 2.5, 3],
  'Small speakers': [5, 4, 2, 0.5, 0, -1, -2],
  'Late night': [3, 1, 0, 1.5, 1, -1, -3],
  // Keep the desktop's existing preset available for saved tunings.
  Pop: [-1, 1, 3, 3, 1, -1, -1],
};

export const EQ_FILTERS = [
  ...EQ_FREQUENCIES.map((frequency, index) => ({
    frequency,
    type: (index === 0 ? 'lowshelf' : index === 6 ? 'highshelf' : 'peaking') as BiquadFilterType,
  })),
  { frequency: 250, type: 'lowshelf' as const },
  { frequency: 1000, type: 'peaking' as const },
  { frequency: 4000, type: 'highshelf' as const },
];

export interface EqualizerCurve {
  gains: number[];
  qs: number[];
  preampDb: number;
}

export function matchingPreset(bands: readonly number[]) {
  return (
    Object.keys(EQ_PRESETS).find(
      (name) =>
        bands.length === 7 &&
        EQ_PRESETS[name]!.every((gain, index) => Math.abs(gain - bands[index]!) < 0.05),
    ) ?? 'Custom'
  );
}

/** The same bell/shelf response as the output filters, including frequency warping. */
export function equalizerResponseDb(
  gains: readonly number[],
  qs: readonly number[],
  hz: number,
  sampleRate = 48000,
) {
  return EQ_FILTERS.reduce((sum, slot, index) => {
    const gain = gains[index] ?? 0;
    if (Math.abs(gain) < 0.001) return sum;
    const a = 10 ** (gain / 40);
    const a2 = a * a;
    const x =
      Math.tan((Math.PI * hz) / sampleRate) / Math.tan((Math.PI * slot.frequency) / sampleRate);
    const x2 = x * x;
    // Web Audio shelves have a fixed slope of 1; their Q parameter is unused.
    const qq = slot.type === 'peaking' ? (qs[index] ?? 1) ** 2 : 0.5;
    let magnitude: number;
    if (slot.type === 'peaking') {
      const flat = (1 - x2) ** 2;
      magnitude = Math.sqrt((flat + (x2 * a2) / qq) / (flat + x2 / (a2 * qq)));
    } else {
      const common = (x2 * a) / qq;
      const low = (a - x2) ** 2 + common;
      const high = (1 - a * x2) ** 2 + common;
      magnitude = a * Math.sqrt(slot.type === 'lowshelf' ? low / high : high / low);
    }
    return sum + 20 * Math.log10(magnitude);
  }, 0);
}

function curve(gains: number[], qs: number[], sampleRate: number): EqualizerCurve {
  let peak = 0;
  const upperHz = Math.min(20000, sampleRate / 2 - 1);
  for (let point = 0; point < 96; point++) {
    const hz = 20 * (upperHz / 20) ** (point / 95);
    peak = Math.max(peak, equalizerResponseDb(gains, qs, hz, sampleRate));
  }
  // Like mobile, recover half the actual peak boost; the limiter handles overs.
  // Subtracting the entire boost made raising a band read as a volume reduction.
  return { gains, qs, preampDb: -peak * 0.5 };
}

export function manualCurve(bands: readonly number[], sampleRate = 48000) {
  return curve(
    EQ_FILTERS.map((_, index) => (index < 7 ? Math.max(-12, Math.min(12, bands[index] ?? 0)) : 0)),
    EQ_FILTERS.map(() => 1),
    sampleRate,
  );
}

export function toneCurve(tilt: number, contour: number, width: number, sampleRate = 48000) {
  const gains = EQ_FILTERS.map(() => 0);
  const qs = EQ_FILTERS.map(() => 1);
  gains[7] = -Math.max(-12, Math.min(12, tilt));
  gains[8] = Math.max(-12, Math.min(12, contour));
  gains[9] = -gains[7]!;
  // Retain saved desktop widths: 1 is Broad, 0.7 / 2.2 is Focused.
  qs[8] = 0.7 / Math.max(0.25, Math.min(2, width));
  return curve(gains, qs, sampleRate);
}

export const dynamicCurve = (tilt: number, contour: number, width: number) =>
  toneCurve(tilt, contour, width).gains;

export const formatGain = (value: number) => `${value > 0 ? '+' : ''}${Number(value.toFixed(1))}`;
export const formatFrequency = (hz: number) => (hz >= 1000 ? `${hz / 1000}k` : String(hz));
