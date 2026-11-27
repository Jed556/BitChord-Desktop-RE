import { describe, expect, it } from 'vitest';
import { buildSweptUnits, computeLyricLinePreview, isRtlText } from '@/desktop/currentLyric';
import type { LyricLine } from '@/lyrics/model';
import type { LyricsResult } from '@/lyrics/repository';

describe('currentLyric - buildSweptUnits', () => {
  it('returns empty array when line is null or empty', () => {
    expect(buildSweptUnits(null, null, true)).toEqual([]);
    expect(
      buildSweptUnits(
        {
          timeMs: 1000,
          text: '   ',
          words: [],
          sungUntilMs: null,
          background: null,
          alignment: 'start',
        },
        null,
        true,
      ),
    ).toEqual([]);
  });

  it('handles unsynced lines as a single untimed unit', () => {
    const line: LyricLine = {
      timeMs: 0,
      text: 'Simple plain lyric text',
      words: [],
      sungUntilMs: null,
      background: null,
      alignment: 'start',
    };
    const units = buildSweptUnits(line, null, false);
    expect(units).toHaveLength(1);
    expect(units[0]).toMatchObject({
      text: 'Simple plain lyric text',
      isTimed: false,
    });
  });

  it('handles line-synced lines (no words array) as a single timed unit with exact spacing', () => {
    const line: LyricLine = {
      timeMs: 5000,
      text: 'We can meddle about, right?',
      words: [],
      sungUntilMs: 8000,
      background: null,
      alignment: 'start',
    };
    const units = buildSweptUnits(line, null, true);
    expect(units).toHaveLength(1);
    expect(units[0]).toMatchObject({
      text: 'We can meddle about, right?',
      startMs: 5000,
      endMs: 8000,
      isTimed: true,
    });
  });

  it('guarantees accurate spaces between words matching line text (like am-lyrics)', () => {
    const line: LyricLine = {
      timeMs: 1000,
      text: 'We can meddle about, right?',
      words: [
        { text: 'We', startMs: 1000, endMs: 1200, syllables: [] },
        { text: 'can', startMs: 1200, endMs: 1400, syllables: [] },
        { text: 'meddle', startMs: 1400, endMs: 1800, syllables: [] },
        { text: 'about,', startMs: 1800, endMs: 2200, syllables: [] },
        { text: 'right?', startMs: 2200, endMs: 2600, syllables: [] },
      ],
      sungUntilMs: null,
      background: null,
      alignment: 'start',
    };
    const units = buildSweptUnits(line, null, true);
    expect(units).toHaveLength(5);
    expect(units.map((u) => u.text)).toEqual(['We ', 'can ', 'meddle ', 'about, ', 'right?']);
    // All unit texts concatenated must equal line.text exactly!
    expect(units.map((u) => u.text).join('')).toBe(line.text);
  });

  it('preserves multi-syllable word structure with trailing space only on the last syllable', () => {
    const line: LyricLine = {
      timeMs: 1000,
      text: 'We meddle around',
      words: [
        { text: 'We', startMs: 1000, endMs: 1200, syllables: [] },
        {
          text: 'meddle',
          startMs: 1200,
          endMs: 1600,
          syllables: [
            { startMs: 1200, endMs: 1400, startChar: 0, endChar: 3 }, // "med"
            { startMs: 1400, endMs: 1600, startChar: 3, endChar: 6 }, // "dle"
          ],
        },
        { text: 'around', startMs: 1600, endMs: 2000, syllables: [] },
      ],
      sungUntilMs: null,
      background: null,
      alignment: 'start',
    };
    const units = buildSweptUnits(line, null, true);
    expect(units.map((u) => u.text)).toEqual(['We ', 'med', 'dle ', 'around']);
    expect(units.map((u) => u.text).join('')).toBe(line.text);
  });

  it('never collapses spaces even if word.text match is offset or punctuation differs', () => {
    const line: LyricLine = {
      timeMs: 1000,
      text: 'Different text stream',
      words: [
        { text: 'WordA', startMs: 1000, endMs: 1200, syllables: [] },
        { text: 'WordB', startMs: 1200, endMs: 1400, syllables: [] },
      ],
      sungUntilMs: null,
      background: null,
      alignment: 'start',
    };
    const units = buildSweptUnits(line, null, true);
    // Even when WordA and WordB do not appear in line.text, space is guaranteed between them
    expect(units[0]!.text).toBe('WordA ');
    expect(units[1]!.text).toBe('WordB');
  });
});

describe('currentLyric - isRtlText', () => {
  it('detects Hebrew and Arabic characters as RTL', () => {
    expect(isRtlText('שלום עולם')).toBe(true);
    expect(isRtlText('مرحبا بالعالم')).toBe(true);
    expect(isRtlText('Hello world')).toBe(false);
  });
});

describe('currentLyric - computeLyricLinePreview', () => {
  it.each(['translated', 'romanized'] as const)('uses %s text for the rendered sweep', (mode) => {
    const line: LyricLine = {
      timeMs: 1000,
      text: 'Original words',
      sungUntilMs: 4000,
      words: [{ text: 'Original', startMs: 1000, endMs: 2500, syllables: [] }],
      background: null,
      alignment: 'start',
    };
    const data: LyricsResult = {
      source: 'lrclib',
      label: 'LRCLIB',
      synced: true,
      wordSynced: true,
      ttml: '',
      lines: [line],
    };
    const preview = computeLyricLinePreview(
      data,
      false,
      'track',
      2000,
      mode,
      ['Translated line'],
      ['Romanized line'],
    );
    const units = buildSweptUnits(preview.currentLine, preview.nextLineTimeMs, preview.synced);
    expect(units).toHaveLength(1);
    expect(units[0]?.text).toBe(mode === 'translated' ? 'Translated line' : 'Romanized line');
    expect(units[0]?.startMs).toBe(1000);
    expect(units[0]?.endMs).toBe(4000);
    expect(line.text).toBe('Original words');
    expect(line.words).toHaveLength(1);
  });

  it('returns loading state when data is null and isFetching is true', () => {
    const preview = computeLyricLinePreview(null, true, 'track1', 0);
    expect(preview.kind).toBe('loading');
  });

  it('returns missing state when data is null and isFetching is false', () => {
    const preview = computeLyricLinePreview(null, false, 'track1', 0);
    expect(preview.kind).toBe('missing');
  });

  it('returns unsynced preview with "Lyrics" when lyrics have no timings', () => {
    const unsyncedData: LyricsResult = {
      source: 'genius',
      label: 'Genius',
      synced: false,
      wordSynced: false,
      ttml: '',
      lines: [
        {
          timeMs: 0,
          text: 'Unsynced lyrics text line 1',
          words: [],
          sungUntilMs: null,
          background: null,
          alignment: 'start',
        },
      ],
    };
    const preview = computeLyricLinePreview(unsyncedData, false, 'track1', 0);
    expect(preview.kind).toBe('unsynced');
    expect(preview.text).toBe('Lyrics');
    expect(preview.synced).toBe(false);
    expect(preview.currentLine?.text).toBe('Lyrics');

    const units = buildSweptUnits(preview.currentLine, preview.nextLineTimeMs, preview.synced);
    expect(units).toHaveLength(1);
    expect(units[0]?.text).toBe('Lyrics');
    expect(units[0]?.isTimed).toBe(false);
  });

  it('selects active line based on playback time', () => {
    const mockData: LyricsResult = {
      source: 'lrclib',
      label: 'LRCLIB',
      synced: true,
      wordSynced: false,
      ttml: '',
      lines: [
        {
          timeMs: 1000,
          text: 'First line',
          words: [],
          sungUntilMs: 3000,
          background: null,
          alignment: 'start',
        },
        {
          timeMs: 4000,
          text: 'Second line',
          words: [],
          sungUntilMs: 6000,
          background: null,
          alignment: 'start',
        },
      ],
    };

    const at2s = computeLyricLinePreview(mockData, false, 'track1', 2000);
    expect(at2s.kind).toBe('lyric');
    expect(at2s.text).toBe('First line');
    expect(at2s.lineIndex).toBe(0);
    expect(at2s.nextLineTimeMs).toBe(4000);

    const at5s = computeLyricLinePreview(mockData, false, 'track1', 5000);
    expect(at5s.kind).toBe('lyric');
    expect(at5s.text).toBe('Second line');
    expect(at5s.lineIndex).toBe(1);
    expect(at5s.nextLineTimeMs).toBeNull();
  });
});
