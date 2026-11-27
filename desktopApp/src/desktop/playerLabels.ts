import type { LyricsResult } from '@/lyrics/repository';
import type { StreamStats } from '@/playback/youtube/engine';
import { text } from './i18n';

// Keep these phrases aligned with the shared app's player strings.
const INTRO = [
  'The beat is landing',
  'The song is starting',
  'Warming up',
  'Setting the mood',
  'Bass first, words later',
  'Wait for it',
  'Feel that build',
  'Just the groove for now',
  'The hook is on the way',
  'Let it breathe',
  'Cue the vocals',
  'First notes in',
];
const LOADING = [
  'Getting the lyrics',
  'Finding the words',
  'Fetching the verses',
  'Lyrics are loading',
  'Checking the lyric sheet',
  'Searching the songbook',
  'Lining up the lyrics',
  'Words are on the way',
  'Checking the archives',
  'Finding the right words',
  'Lyrics are coming together',
  'Almost found the words',
];
function phrase(choices: string[], track: string) {
  const hash = Array.from(track).reduce((value, char) => (value * 31 + char.charCodeAt(0)) >>> 0, 0);
  return choices[hash % choices.length]!;
}
export function lyricPreview(
  result: LyricsResult | null,
  timeMs: number,
  loading: boolean,
  track: string,
): { text: string; kind: 'loading' | 'missing' | 'instrumental' | 'lyric' | 'unsynced' } {
  if (!result)
    return {
      text: loading ? phrase(LOADING, track) : 'Lyrics unavailable',
      kind: loading ? 'loading' : 'missing',
    };
  const isSynced = Boolean(result.synced && result.lines.some((line) => line.timeMs > 0 || line.words.length > 0));
  if (!isSynced && result.lines.length > 0) {
    return {
      text: text('open_lyrics', 'Lyrics'),
      kind: 'unsynced',
    };
  }
  const index = result.synced ? result.lines.findLastIndex((line) => line.timeMs <= timeMs) : 0;
  const current = result.lines[index];
  if (current?.text.trim()) return { text: current.text, kind: 'lyric' };
  const firstSung = result.lines.findIndex((line) => line.text.trim());
  return {
    text: firstSung >= 0 && index < firstSung ? phrase(INTRO, track) : 'Instrumental',
    kind: 'instrumental',
  };
}
export type QualityBadgeKind = 'lossless' | 'dolby' | 'high' | 'upgrading';

export interface QualityBadgeResult {
  text: string;
  kind: QualityBadgeKind;
}

export function qualityBadge(
  stream: Pick<StreamStats, 'codec' | 'bitDepth' | 'sampleRateHz' | 'bitrateKbps'>,
): QualityBadgeResult | null {
  const codec = stream.codec ?? '';
  if (/flac|alac|pcm|wav|aiff|dsd/i.test(codec))
    return {
      text:
        (stream.bitDepth ?? 0) > 16 || (stream.sampleRateHz ?? 0) > 48000 ? 'Hi-Res Lossless' : 'Lossless',
      kind: 'lossless',
    };
  if (/ec-?3|eac3|atmos|joc/i.test(codec)) return { text: 'Dolby Atmos', kind: 'dolby' };
  if ((stream.bitrateKbps ?? 0) >= 256) return { text: 'High quality', kind: 'high' };
  return null;
}

/**
 * Computes the quality badge or the breathing "Upgrading Quality" indicator
 * below the scrubber progress bar in the full-screen song view, matching
 * mobile's LosslessOrStats behavior.
 */
export function playbackQualityBadge(params: {
  stream?: Pick<StreamStats, 'codec' | 'bitDepth' | 'sampleRateHz' | 'bitrateKbps'> | null;
  isLoading?: boolean;
  stillRacing?: boolean;
  losslessRequested?: boolean;
}): QualityBadgeResult | null {
  const { stream, isLoading = false, stillRacing = false, losslessRequested = false } = params;
  const currentBadge = stream ? qualityBadge(stream) : null;
  const isLossless = currentBadge?.kind === 'lossless';

  // Matching mobile PlayerControls.kt:
  // (stillRacing && nerdStats?.isLossless != true) || (isLoading && losslessRequested && nerdStats == null)
  if ((stillRacing && !isLossless) || (isLoading && losslessRequested && !stream)) {
    return {
      text: text('upgrading_quality', 'Upgrading Quality'),
      kind: 'upgrading',
    };
  }

  return currentBadge;
}
