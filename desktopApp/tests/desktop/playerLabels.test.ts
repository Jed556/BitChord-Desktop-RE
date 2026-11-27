import { describe, expect, it } from 'vitest';
import { line } from '@/lyrics/model';
import type { LyricsResult } from '@/lyrics/repository';
import { lyricPreview, qualityBadge, playbackQualityBadge } from '@/desktop/playerLabels';

const result: LyricsResult = {
  source: 'lrc-red',
  label: 'lrc.red',
  ttml: '',
  synced: true,
  wordSynced: false,
  lines: [line(1000, 'First line'), line(2000, ''), line(4000, 'Next line')],
};
describe('current lyric preview', () => {
  it('shows intro copy before vocals and preserves instrumental gaps', () => {
    expect(lyricPreview(result, 0, false, 'track').kind).toBe('instrumental');
    expect(lyricPreview(result, 1500, false, 'track').text).toBe('First line');
    expect(lyricPreview(result, 2500, false, 'track').text).toBe('Instrumental');
    expect(lyricPreview(result, 4000, false, 'track').text).toBe('Next line');
  });
  it('keeps loading copy stable for a track and distinguishes a completed miss', () => {
    expect(lyricPreview(null, 100, true, 'track')).toEqual(lyricPreview(null, 500, true, 'track'));
    expect(lyricPreview(null, 0, false, 'track')).toEqual({
      text: 'Lyrics unavailable',
      kind: 'missing',
    });
  });
  it('shows "Lyrics" as unsynced when lyrics lack timings', () => {
    const unsynced: LyricsResult = {
      source: 'genius',
      label: 'Genius',
      ttml: '',
      synced: false,
      wordSynced: false,
      lines: [line(0, 'Some unsynced lyric line 1'), line(0, 'Line 2')],
    };
    expect(lyricPreview(unsynced, 0, false, 'track')).toEqual({
      text: 'Lyrics',
      kind: 'unsynced',
    });
  });
});
describe('quality badges', () => {
  const stream = { codec: 'FLAC', bitDepth: 16, sampleRateHz: 44100, bitrateKbps: 900 };
  it('recognizes hi-res from either bit depth or sample rate', () => {
    expect(qualityBadge(stream)?.text).toBe('Lossless');
    expect(qualityBadge({ ...stream, bitDepth: 24 })?.text).toBe('Hi-Res Lossless');
    expect(qualityBadge({ ...stream, sampleRateHz: 96000 })?.text).toBe('Hi-Res Lossless');
  });
  it('uses the current app labels and omits badges below high quality', () => {
    expect(qualityBadge({ ...stream, codec: 'AAC', bitrateKbps: 256 })?.text).toBe('High quality');
    expect(qualityBadge({ ...stream, codec: 'Opus', bitrateKbps: 160 })).toBeNull();
    expect(qualityBadge({ ...stream, codec: 'ec-3' })?.text).toBe('Dolby Atmos');
  });
});

describe('playback quality badge with upgrading state', () => {
  const flacStream = { codec: 'FLAC', bitDepth: 16, sampleRateHz: 44100, bitrateKbps: 900 };
  const opusStream = { codec: 'Opus', bitDepth: 16, sampleRateHz: 48000, bitrateKbps: 160 };

  it('shows Upgrading Quality while racing and current stream is not lossless', () => {
    expect(playbackQualityBadge({ stream: opusStream, stillRacing: true })).toEqual({
      text: 'Upgrading Quality',
      kind: 'upgrading',
    });
    expect(playbackQualityBadge({ stream: null, stillRacing: true })).toEqual({
      text: 'Upgrading Quality',
      kind: 'upgrading',
    });
  });

  it('shows confirmed Lossless badge once lossless stream arrives, even if still racing flag has not cleared', () => {
    expect(playbackQualityBadge({ stream: flacStream, stillRacing: true })?.kind).toBe('lossless');
  });

  it('shows Upgrading Quality while loading with lossless requested and no stream measured yet', () => {
    expect(
      playbackQualityBadge({ isLoading: true, losslessRequested: true, stream: null }),
    ).toEqual({
      text: 'Upgrading Quality',
      kind: 'upgrading',
    });
  });

  it('does not flash Upgrading Quality on seek rebuffering when stream is already known and not racing', () => {
    expect(
      playbackQualityBadge({ isLoading: true, losslessRequested: true, stream: opusStream }),
    ).toBeNull();
  });

  it('does not show Upgrading Quality during regular load when lossless was not requested', () => {
    expect(
      playbackQualityBadge({ isLoading: true, losslessRequested: false, stream: null }),
    ).toBeNull();
  });
});
