export const BEAT_MODELS = [
  { value: 'final0', label: 'Beat This! final0 · 23 MB', url: '/models/beat_this_final0_q8.onnx' },
] as const;
export type BeatModel = (typeof BEAT_MODELS)[number]['value'];
