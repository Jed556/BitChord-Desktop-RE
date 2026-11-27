import { BEAT_SR, VOCAL_SR } from './constants';
import { resampleMono } from './resample';

export interface DecodedAnalysisAudio {
  samples: Float32Array;
  durationSec: number;
  vocalWindows: { offsetSec: number; left: Float32Array; right: Float32Array }[];
}
export interface PreparedAnalysisAudio extends DecodedAnalysisAudio {
  sampleRate: number;
  beatWindows: { offsetSec: number; pcm: Float32Array }[];
  structuralPcm?: Float32Array;
}
const BEAT_WINDOW_SEC = 59;

/** Shared filtering keeps the worker and Web Audio fallback sample-equivalent. */
export async function preparePcm(
  decoded: DecodedAnalysisAudio,
  signal: AbortSignal,
  includeStructure: boolean,
): Promise<PreparedAnalysisAudio> {
  signal.throwIfAborted();
  const { samples, vocalWindows, durationSec } = decoded;
  const structuralPcm = includeStructure ? await resampleMono(samples, 4, signal) : undefined;
  const headCount = Math.round(Math.min(durationSec, BEAT_WINDOW_SEC) * BEAT_SR);
  const beatWindows = [{ offsetSec: 0, pcm: await resampleMono(samples, 2, signal, 0, headCount) }];
  if (durationSec > BEAT_WINDOW_SEC) {
    const from = durationSec - BEAT_WINDOW_SEC;
    beatWindows.push({
      offsetSec: from,
      pcm: await resampleMono(samples, 2, signal, Math.round(from * BEAT_SR)),
    });
  }
  return { samples, sampleRate: VOCAL_SR, durationSec, beatWindows, vocalWindows, structuralPcm };
}

export function analysisAudioTransfers(audio: PreparedAnalysisAudio): ArrayBuffer[] {
  return [
    audio.samples.buffer,
    ...audio.beatWindows.map((window) => window.pcm.buffer),
    ...audio.vocalWindows.flatMap((window) => [window.left.buffer, window.right.buffer]),
    ...(audio.structuralPcm ? [audio.structuralPcm.buffer] : []),
  ] as ArrayBuffer[];
}
