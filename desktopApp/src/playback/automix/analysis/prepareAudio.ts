import { VOCAL_SR, VOCAL_WINDOW_SEC } from './constants';
import type { AnalyzeRequest } from './analysis.worker';
import { preparePcm } from './preparePcm';

/** Decode once; retain only mono PCM and the stereo windows the vocal model uses. */
async function decode(bytes: ArrayBuffer, signal: AbortSignal) {
  const context = new OfflineAudioContext({ numberOfChannels: 1, length: 1, sampleRate: VOCAL_SR });
  // decodeAudioData detaches its input; the compressed cache must remain reusable.
  const decoded = await context.decodeAudioData(bytes.slice(0));
  signal.throwIfAborted();
  const samples = new Float32Array(decoded.length);
  for (let ch = 0; ch < decoded.numberOfChannels; ch++) {
    const channel = decoded.getChannelData(ch);
    for (let i = 0; i < samples.length; i++) samples[i]! += channel[i]! / decoded.numberOfChannels;
  }

  const vocalWindows: NonNullable<AnalyzeRequest['vocalWindows']> = [];
  const left = decoded.getChannelData(0);
  const right = decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : left;
  const durationSec = decoded.duration;
  const starts = [0, VOCAL_WINDOW_SEC].filter((s) => s + VOCAL_WINDOW_SEC <= durationSec);
  for (let k = 1; k <= 3; k++) {
    const start = durationSec - k * VOCAL_WINDOW_SEC;
    if (start >= 2 * VOCAL_WINDOW_SEC) starts.push(start);
  }
  for (const start of starts) {
    const a = Math.round(start * VOCAL_SR);
    const b = Math.min(left.length, a + Math.floor(VOCAL_WINDOW_SEC * VOCAL_SR));
    vocalWindows.push({ offsetSec: start, left: left.slice(a, b), right: right.slice(a, b) });
  }
  return { samples, vocalWindows, durationSec };
}

export async function prepareAnalysisAudio(
  bytes: ArrayBuffer,
  signal: AbortSignal,
  includeStructure: boolean,
) {
  signal.throwIfAborted();
  const native =
    includeStructure &&
    typeof window !== 'undefined' &&
    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
      ? await (await import('./nativeDecode')).decodeNativeAudio(bytes, signal)
      : null;
  if (native) return native;
  return preparePcm(await decode(bytes, signal), signal, includeStructure);
}
