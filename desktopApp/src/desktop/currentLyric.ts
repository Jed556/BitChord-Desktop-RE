import { lyricPreview } from './playerLabels';
import type { LyricLine } from '@/lyrics/model';
import type { LyricsResult } from '@/lyrics/repository';

export interface SweptUnit {
  key: string;
  text: string;
  startMs: number;
  endMs: number;
  isTimed: boolean;
  trailingSpace?: string;
}

export interface SlotState {
  key: string;
  kind: 'loading' | 'missing' | 'instrumental' | 'lyric' | 'unsynced';
  text: string;
  units: SweptUnit[];
  isRtl: boolean;
}

export const isRtlText = (text: string) => /[\u0591-\u07FF\uFB1D-\uFDFD\uFE70-\uFEFC]/.test(text);

export function buildSweptUnits(
  line: LyricLine | null | undefined,
  nextLineTimeMs: number | null,
  synced: boolean,
): SweptUnit[] {
  if (!line || !line.text.trim()) return [];
  if (!synced) {
    return [
      {
        key: `${line.timeMs}-unsynced`,
        text: line.text,
        startMs: 0,
        endMs: 0,
        isTimed: false,
      },
    ];
  }
  if (!line.words || line.words.length === 0) {
    const end = line.sungUntilMs ?? nextLineTimeMs ?? line.timeMs + 5000;
    return [
      {
        key: `${line.timeMs}-line`,
        text: line.text,
        startMs: line.timeMs,
        endMs: Math.max(end, line.timeMs + 500),
        isTimed: true,
      },
    ];
  }

  const units: SweptUnit[] = [];
  let cursor = 0;
  for (let wIdx = 0; wIdx < line.words.length; wIdx++) {
    const word = line.words[wIdx]!;
    const matchIdx = line.text.indexOf(word.text, cursor);
    const isMatched = matchIdx >= 0;
    const start = isMatched ? matchIdx : cursor;

    if (wIdx === 0 && isMatched && start > 0) {
      const leading = line.text.slice(0, start);
      units.push({
        key: `${line.timeMs}-lead`,
        text: leading,
        startMs: word.startMs,
        endMs: word.startMs,
        isTimed: false,
      });
    }

    const wordEnd = start + word.text.length;
    cursor = wordEnd;

    let trailingSpace = '';
    const nextWord = line.words[wIdx + 1];
    if (nextWord) {
      const nextMatch = line.text.indexOf(nextWord.text, cursor);
      if (nextMatch > cursor) {
        trailingSpace = line.text.slice(cursor, nextMatch);
        cursor = nextMatch;
      } else {
        trailingSpace = ' ';
      }
    } else if (isMatched && cursor < line.text.length) {
      trailingSpace = line.text.slice(cursor);
      cursor = line.text.length;
    }

    if (word.syllables && word.syllables.length > 1) {
      word.syllables.forEach((s, sIdx) => {
        const isLastSyllable = sIdx === word.syllables.length - 1;
        const sylText = word.text.slice(s.startChar, s.endChar);
        const textWithSpace = isLastSyllable
          ? sylText.endsWith(' ')
            ? sylText
            : sylText + trailingSpace
          : sylText;
        units.push({
          key: `${line.timeMs}-${wIdx}-${sIdx}`,
          text: textWithSpace,
          startMs: s.startMs,
          endMs: s.endMs,
          isTimed: true,
        });
      });
    } else {
      const textWithSpace = word.text.endsWith(' ') ? word.text : word.text + trailingSpace;
      units.push({
        key: `${line.timeMs}-${wIdx}`,
        text: textWithSpace,
        startMs: word.startMs,
        endMs: word.endMs,
        isTimed: true,
      });
    }
  }

  return units;
}

export function computeLyricLinePreview(
  data: LyricsResult | null | undefined,
  isFetching: boolean,
  track: string,
  songMs: number,
  mode: 'original' | 'translated' | 'romanized' = 'original',
  translations: string[] | null = null,
  romanizations: string[] | null = null,
) {
  const base = lyricPreview(data ?? null, songMs, isFetching, track);
  let lineIndex = -1;
  let currentLine: LyricLine | null = null;
  let nextLineTimeMs: number | null = null;

  if (base.kind === 'unsynced') {
    lineIndex = 0;
    currentLine = {
      timeMs: 0,
      text: base.text,
      words: [],
      sungUntilMs: null,
      background: null,
      alignment: 'start',
    };
    return {
      kind: 'unsynced' as const,
      text: base.text,
      lineIndex,
      currentLine,
      nextLineTimeMs: null,
      synced: false,
    };
  }

  if (data && data.synced) {
    lineIndex = data.lines.findLastIndex((l) => l.timeMs <= songMs);
    if (lineIndex >= 0) {
      currentLine = data.lines[lineIndex] ?? null;
      nextLineTimeMs = data.lines[lineIndex + 1]?.timeMs ?? null;
    }
  } else if (data && !data.synced && data.lines.length > 0) {
    lineIndex = 0;
    currentLine = data.lines[0] ?? null;
  }

  let text = base.text;
  if (base.kind === 'lyric' && lineIndex >= 0) {
    if (mode === 'translated' && translations && translations[lineIndex]) {
      text = translations[lineIndex] ?? base.text;
    } else if (mode === 'romanized' && romanizations && romanizations[lineIndex]) {
      text = romanizations[lineIndex] ?? base.text;
    }
  }

  // Alternate text has line timing, but the original word/syllable offsets no
  // longer describe it. Sweep the replacement as one line instead.
  if (currentLine && text !== currentLine.text && base.kind === 'lyric') {
    currentLine = { ...currentLine, text, words: [] };
  }

  return {
    kind: base.kind as 'loading' | 'missing' | 'instrumental' | 'lyric' | 'unsynced',
    text,
    lineIndex,
    currentLine,
    nextLineTimeMs,
    synced: Boolean(data?.synced),
  };
}
