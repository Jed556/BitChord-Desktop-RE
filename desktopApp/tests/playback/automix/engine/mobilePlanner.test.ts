import { describe, expect, it } from 'vitest';
import type { TrackAnalysis, TrackStructure } from '@/playback/automix/analysis/types';
import {
  isContentGuarded,
  matchContentGuard,
  planMobileTransition,
} from '@/playback/automix/engine/mobilePlanner';
import { mobileFrame } from '@/playback/automix/engine/mobileTransition';

function track(id: string, bpm: number, vocal = 0.1): TrackAnalysis {
  const beat = 60 / bpm;
  const downbeats = Array.from(
    { length: Math.ceil(199 / (4 * beat)) },
    (_, i) => 0.5 + i * 4 * beat,
  ).filter((t) => t < 199);
  const structure: TrackStructure = {
    duration: 200,
    bpm,
    beatInterval: beat,
    beatConfidence: 0.9,
    firstBeat: 0.5,
    downbeats,
    phraseBoundaries: downbeats.filter((_, i) => i % 8 === 0),
    key: 'C major',
    keyConfidence: 0.9,
    audibleStartTime: 0.5,
    pickupTime: 0.5,
    introEndTime: 0,
    mixInTime: downbeats[4]!,
    contentEndTime: 198,
    outroStartTime: 0,
    mixOutTime: 0,
    mixInCandidates: [],
    mixOutCandidates: [],
    energyCurve: Array.from({ length: 400 }, (_, i) => ({ t: i / 2, e: 1 })),
    lowEnergyCurve: [],
    vocalProbability: vocal,
    vocalActivityMask: Array(400).fill(vocal),
  };
  return {
    fileKey: id,
    path: '',
    tags: { title: id, artist: '' },
    durationSec: 200,
    bpm,
    beatIntervalSec: beat,
    firstDownbeatSec: 0.5,
    gridConfidence: 0.9,
    camelot: null,
    keyName: 'C major',
    keyConfidence: 0.9,
    energy: 1,
    energyCurve: [],
    introEndSec: 0,
    outroStartSec: 198,
    analysisVersion: 10,
    beatModel: 'final0',
    structure,
  };
}

describe('mobile Automix release decision fixtures', () => {
  it.each([130, 100, 134])('filters 120 → %i without slowing or retiming either track', (bpm) => {
    const p = planMobileTransition(track('a', 120), track('b', bpm), 10);
    expect(p.style).toBe('filter');
    expect(p.rate).toBe(1);
    expect(p.end - p.start).toBe(8);
  });
  it('matches Android’s safe incoming speed-up and eight-second phrase switch', () => {
    const p = planMobileTransition(track('a', 120), track('b', 111), 10);
    expect(p.style).toBe('blend');
    expect(p.rate).toBeCloseTo(1.0811, 4);
    expect(p.start).toBe(184.5);
    expect(p.end - p.start).toBe(8);
  });
  it('reduces dense simultaneous vocals to a one-bar overlap', () => {
    const p = planMobileTransition(track('a', 120, 0.9), track('b', 120, 0.9), 10);
    expect(p.end - p.start).toBe(2);
    expect(p.vocalOverlap).toBe(1);
  });
  it('does not apply a 20% stretch when confidence is weak', () => {
    const a = track('a', 120),
      b = track('b', 110);
    a.structure!.beatConfidence = b.structure!.beatConfidence = 0.5;
    expect(planMobileTransition(a, b, 10).rate).toBe(1);
  });
  it('uses adaptive planning for a key clash', () => {
    const b = track('b', 120);
    b.structure!.key = 'F# major';
    const p = planMobileTransition(track('a', 120), b, 10);
    expect(p.reason).toBe('adaptive');
    expect(p.end - p.start).toBe(12);
  });
  it('refuses smart mixing for short, spoken, live and video material with specific guard reasons', () => {
    for (const [change, expectedReason] of [
      [{ durationSec: 30 }, 'content guard (Under 45s)'],
      [{ tags: { title: 'Live concert', artist: '' } }, 'content guard (Live)'],
      [{ tags: { title: 'Podcast episode', artist: '' } }, 'content guard (Podcast)'],
      [{ musicVideo: true }, 'content guard (Music Video)'],
    ] as const) {
      const plan = planMobileTransition({ ...track('a', 120), ...change }, track('b', 120), 10);
      expect(plan.blocked).toBe(true);
      expect(plan.reason).toBe(expectedReason);
    }
  });
  it('falls back at the last six seconds when analysis is unavailable', () => {
    const p = planMobileTransition({ ...track('a', 120), analysisVersion: 0 }, track('b', 120), 10);
    expect(p.start).toBe(194);
    expect(p.end).toBe(200);
    expect(p.style).toBe('crossfade');
  });
  it('rejects an early exit that would discard more than twelve seconds of music', () => {
    const a = track('a', 120);
    a.structure!.mixOutCandidates = [{ t: 80, s: 1, y: 'energy_cliff' }];
    const p = planMobileTransition(a, track('b', 120), 10);
    expect(p.end).toBeGreaterThanOrEqual(186);
  });
  it('never cues past one quarter of the incoming song', () => {
    const b = track('b', 120);
    b.structure!.mixInCandidates = [{ t: 150, s: 1, y: 'main_drop' }];
    b.structure!.mixInTime = 150;
    expect(planMobileTransition(track('a', 120), b, 10).cue).toBeLessThanOrEqual(50);
  });
  it('checks metadata guard rules before audio finishes loading without blocking unknown zero duration', () => {
    expect(isContentGuarded({ title: 'Song', artist: 'Artist', durationSec: 0 })).toBe(false);
    expect(matchContentGuard({ title: 'Song', artist: 'Artist', durationSec: 30 })).toEqual({
      reason: 'content guard (Under 45s)',
      outgoingType: 'Under 45s',
      incomingType: null,
    });
    expect(
      matchContentGuard(
        { title: 'Song A', artist: 'Artist', durationSec: 200 },
        { title: 'Video B', artist: 'Artist', musicVideo: true },
      ),
    ).toEqual({
      reason: 'content guard (Music Video)',
      outgoingType: null,
      incomingType: 'Music Video',
    });
    expect(
      matchContentGuard(
        { title: 'Song A', artist: 'Artist', album: 'Live in Tokyo' },
        { title: 'Video B', artist: 'Artist', musicVideo: true },
      ),
    ).toEqual({
      reason: 'content guard (Live / Music Video)',
      outgoingType: 'Live',
      incomingType: 'Music Video',
    });
  });
});

describe('mobile rendering curves', () => {
  it('keeps curves finite, clears the incoming spectrum and separates colliding vocals', () => {
    for (const style of ['blend', 'filter', 'crossfade'] as const)
      for (const variant of ['sweep', 'bass', 'echo'] as const) {
        const p = {
          ...planMobileTransition(track('a', 120), track('b', 120), 10),
          style,
          variant,
          vocalOverlap: 1,
        };
        for (let i = 0; i <= 100; i++) {
          const f = mobileFrame(p, i / 100);
          expect(Object.values(f).every(Number.isFinite)).toBe(true);
          expect(f.hpOut).toBeGreaterThanOrEqual(20);
          expect(f.into).toBeGreaterThanOrEqual(0);
        }
        expect(mobileFrame(p, 1).hpIn).toBeCloseTo(20);
        expect(mobileFrame(p, 0.5).lpOut).toBeLessThan(20000);
      }
  });
  it('uses the mobile filter direction, with a darker outgoing and high-passed incoming', () => {
    const p = planMobileTransition(track('a', 120, 0.9), track('b', 130, 0.9), 10);
    const f = mobileFrame({ ...p, variant: 'sweep' }, 0.1);
    expect(f.lpOut).toBeLessThan(7000);
    expect(f.hpIn).toBeGreaterThan(700);
    expect(f.lpIn).toBe(20000);
  });
});
