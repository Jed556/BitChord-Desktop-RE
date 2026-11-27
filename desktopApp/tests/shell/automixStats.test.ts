import { expect, it } from 'vitest';
import type { AutoDJSnapshot } from '@/playback/automix/engine/autodj';
import type { TrackAnalysis, TrackStructure } from '@/playback/automix/analysis/types';
import {
  describeAnalysis,
  describeAutomix,
  describeLoopStatus,
  describeSkippedAnalysis,
} from '@/shell/automixStats';

const analysis: TrackAnalysis = {
  fileKey: 'song',
  path: '',
  tags: { title: 'Song', artist: '' },
  durationSec: 200,
  bpm: 120,
  beatIntervalSec: 0.5,
  firstDownbeatSec: 0,
  gridConfidence: 0.8,
  camelot: { num: 8, letter: 'B' },
  keyName: 'C major',
  keyConfidence: 0.8,
  energy: 1,
  energyCurve: [],
  introEndSec: 8,
  outroStartSec: 198,
  analysisVersion: 10,
  beatModel: 'final0',
};
const snapshot: AutoDJSnapshot = {
  state: 'playing',
  currentKey: 'song',
  nextKey: 'next',
  nextLoaded: false,
  candidates: [],
  transitionAt: null,
  transitionDuration: 8,
  plan: null,
  window: null,
  startsInSec: 25.2,
  beatSec: 0.5,
  loop: null,
};

it('reports the measured head/tail model grid and vocal availability independently', () => {
  const a = {
    ...analysis,
    tailGrid: { bpm: 95, beatIntervalSec: 60 / 95, firstDownbeatSec: 140, gridConfidence: 0.7 },
    tailBeats: { bpm: 96, confidence: 0.9, beats: [140], downbeats: [140] },
    vocals: [{ startSec: 0, fps: 10, curve: [0.05] }],
  };
  expect(describeAnalysis(a, true)).toContain('96 BPM, C major, Model Grid 0.90, final0');
  expect(describeAnalysis(a, false)).toContain('120 BPM, C major, DSP Grid 0.80');
  expect(describeAnalysis(a, true)).toContain('Mask Ready (1 Window)');
  expect(describeAnalysis({ ...analysis, tailGrid: null }, true)).toContain('No Beat');
  expect(describeAnalysis({ ...analysis, vocals: [] }, true)).toContain('Mask Unavailable');
  expect(describeAnalysis({ ...analysis, musicVideo: true, skipped: true }, false, 'mobile')).toBe(
    'Skipped (Music Video)',
  );
});

it('uses the native DSP measurements that the adaptive planner reads when its model has no grid', () => {
  const a = {
    ...analysis,
    structure: { bpm: 118, beatConfidence: 0.65, key: 'A minor' } as TrackStructure,
  };
  expect(describeAnalysis(a, true, 'mobile')).toContain('118 BPM, A minor, DSP Grid 0.65');
  expect(describeAnalysis(a, true, 'loops')).toContain('120 BPM, C major, DSP Grid 0.80');
});

it('shows actual planned duration, countdown, playback rate and planner reason', () => {
  const detail = {
    style: 'blend' as const,
    rate: 1.0811,
    reason: 'phrase switch',
    vocalOverlap: 0,
    blocked: false,
  };
  expect(describeAutomix({ ...snapshot, transitionDetail: detail }, 'mobile')).toBe(
    'Automix • Mix in 26s • 4 Bars • Next at 1.081× • Phrase switch',
  );
  expect(describeAutomix(snapshot, 'loops')).toBe('Automix • Planned • 4 Bars • DJ Loops');
  expect(
    describeAutomix(
      {
        ...snapshot,
        transitionDuration: null,
        transitionDetail: { ...detail, blocked: true, reason: 'blocked-speech-or-live' },
      },
      'mobile',
    ),
  ).toBe('Automix • No Mix: Blocked-speech-or-live');
  const guardDetail = {
    ...detail,
    blocked: true,
    reason: 'content guard (Music Video)',
    guard: { out: null, in: 'Music Video' },
  };
  expect(
    describeAutomix(
      { ...snapshot, transitionDuration: null, transitionDetail: guardDetail },
      'mobile',
    ),
  ).toBe('Automix • No Mix: Content guard (Music Video)');
  expect(describeSkippedAnalysis(guardDetail, true)).toBe('Skipped (Next Track is Music Video)');
  expect(describeSkippedAnalysis(guardDetail, false)).toBe('Skipped (Music Video)');
  expect(
    describeSkippedAnalysis(
      { ...guardDetail, reason: 'content guard (Under 45s)', guard: undefined },
      true,
    ),
  ).toBe('Skipped (Under 45s)');
});

it('describes both loop clearance sources, tempo folding and release stage', () => {
  const pick = {
    key: 'song',
    loop: [140, 148] as [number, number],
    bars: 4,
    beatSec: 0.5,
    bpm: 120,
    vocal: 0,
    checkedBy: 'lyrics + mask' as const,
  };
  const s: AutoDJSnapshot = {
    ...snapshot,
    loopStage: 'letting go',
    loop: {
      out: pick,
      in: { ...pick, key: 'next', bpm: 180, checkedBy: 'mask' },
      fold: 2,
      enterBars: 4,
      rampBars: 12,
      exitBars: 2,
      totalBars: 18,
    },
  };
  expect(describeAutomix(s, 'loops')).toContain('Letting Go • Out 4-Bar, Clear by lyrics + mask');
  expect(describeAutomix(s, 'loops')).toContain(
    'In 4-Bar, Clear by mask • 120 → 90 BPM over 12 Bars (Next in double time)',
  );
});

it('reports pending lyrics and real refusal counts without calling missing data instrumental', () => {
  const s: AutoDJSnapshot = {
    ...snapshot,
    loopStatus: { phase: 'lyrics', reason: null, lyrics: { out: 'synced', in: 'waiting' } },
  };
  expect(describeLoopStatus(s)).toBe('Lyrics: Out Synced / In Waiting • Checking Synced Lyrics');
  s.loopStatus = {
    phase: 'unavailable',
    reason: 'Incoming: 7 loops: 0 quiet, 0 sung (lyrics), 0 sung (mask), 7 unmeasured',
    lyrics: { out: 'synced', in: 'unavailable' },
  };
  expect(describeLoopStatus(s)).toContain('In Unavailable • No Loop: Incoming: 7 loops');
  expect(describeLoopStatus(s)).toContain('7 unmeasured');
  expect(describeLoopStatus({ ...snapshot, loopStatus: null })).toBeNull();
});
