import { expect, it } from 'vitest';
import { overviewEnvelope } from '@/playback/automix/engine/overview';
import { mobileFrame } from '@/playback/automix/engine/mobileTransition';
import { loopBeatClock, type LoopMixPlan } from '@/playback/automix/engine/loopMix';
import type { MobilePlan } from '@/playback/automix/engine/mobilePlanner';
import type { TransitionPlan } from '@/playback/automix/engine/transition-scheduler';

it('uses the renderer frames for preview and exact scheduled gains after late loading', () => {
  const mobile: MobilePlan = {
    start: 160,
    end: 176,
    cue: 2,
    rate: 1,
    style: 'blend',
    blocked: false,
    reason: '',
    beat: 0.5,
    bassSwap: 0.5,
    vocalOverlap: 0.3,
    variant: 'sweep',
    echo: 0,
  };
  const preview = overviewEnvelope(null, mobile, null, null, 16, 0.5);
  expect(preview.bars).toBe(8);
  expect(preview.beatMarks).toHaveLength(33);
  expect(preview.fadeIn[64]).toBe(mobileFrame(mobile, 0.5).into);
  const gainCurves = { out: [0.8, 0.4, 0], into: [0.2, 0.7, 1] };
  const scheduled = overviewEnvelope(
    { mobile: { ...mobile, start: 164 }, gainCurves, rate: 1.02 } as TransitionPlan,
    mobile,
    null,
    null,
    12,
    0.5,
  );
  expect(scheduled.fadeOut).toBe(gainCurves.out);
  expect(scheduled.fadeIn).toBe(gainCurves.into);
  expect(scheduled.durationSec).toBeCloseTo(12 / 1.02);
});

it('draws the same variable-tempo loop clock and entry/ramp envelope as playback', () => {
  const loop = {
    out: { bpm: 120 },
    in: { bpm: 140 },
    fold: 1,
    totalBars: 8,
    enterBars: 2,
    rampBars: 4,
    exitBars: 2,
  } as LoopMixPlan;
  const { beatTimes } = loopBeatClock(loop, 10);
  const result = overviewEnvelope(null, null, loop, null, null, null);
  const span = beatTimes[32]! - 10;
  expect(result.bars).toBe(8);
  expect(result.durationSec).toBeCloseTo(span);
  expect(result.beatMarks[8]).toBeCloseTo((beatTimes[8]! - 10) / span);
  expect(result.fadeOut[0]).toBe(1);
  expect(result.fadeOut.at(-1)).toBeCloseTo(0);
  expect(result.fadeIn[0]).toBe(0);
  expect(result.fadeIn.at(-1)).toBe(1);
  expect(result.beatMarks[2]! - result.beatMarks[1]!).toBeGreaterThan(
    result.beatMarks[31]! - result.beatMarks[30]!,
  );
});

it('shows seconds rather than invented bars when there is no beat grid', () => {
  const result = overviewEnvelope(null, null, null, null, 12, null);
  expect(result.bars).toBeNull();
  expect(result.beatMarks).toEqual([]);
  expect(result.fadeOut[32]! ** 2 + result.fadeIn[32]! ** 2).toBeCloseTo(1);
});
