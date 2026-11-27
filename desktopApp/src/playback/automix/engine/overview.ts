import { mobileFrame } from './mobileTransition';
import type { MobilePlan } from './mobilePlanner';
import type { TransitionPlan } from './transition-scheduler';
import { loopBeatClock, type LoopMixPlan, type LoopMixTimes } from './loopMix';

/** Read the playback planner's envelopes and clock; opening the popup never replans a mix. */
export function overviewEnvelope(
  plan: TransitionPlan | null,
  preview: MobilePlan | null,
  loop: LoopMixPlan | null,
  times: LoopMixTimes | null,
  duration: number | null,
  beat: number | null,
) {
  const mobile = plan?.mobile ?? preview;
  let out: number[], into: number[], beatMarks: number[];
  let bars: number | null = null;
  let durationSec = plan?.mobile
    ? (plan.mobile.end - plan.mobile.start) / (plan.rate / plan.mobile.rate)
    : duration;
  if (loop) {
    const bt = times?.beatTimes ?? loopBeatClock(loop, 0).beatTimes;
    const count = loop.totalBars * 4;
    const t0 = bt[0]!,
      span = bt[count]! - t0;
    durationSec = span;
    beatMarks = bt.slice(0, count + 1).map((t) => (t - t0) / span);
    const enter = (bt[loop.enterBars * 4]! - t0) / span;
    const ramp = (bt[(loop.enterBars + loop.rampBars) * 4]! - t0) / span;
    const lerp = (a: number, b: number, p: number) => a + (b - a) * Math.max(0, Math.min(1, p));
    out = Array.from({ length: 129 }, (_, i) => {
      const p = i / 128;
      return p <= enter
        ? 1
        : p <= ramp
          ? lerp(1, 0.6, (p - enter) / (ramp - enter))
          : lerp(0.6, 0, (p - ramp) / (1 - ramp));
    });
    into = Array.from({ length: 129 }, (_, i) => {
      const p = i / 128;
      return p <= enter ? lerp(0, 0.55, p / enter) : lerp(0.55, 1, (p - enter) / (ramp - enter));
    });
    bars = loop.totalBars;
  } else {
    const frames = mobile
      ? Array.from({ length: 129 }, (_, i) => mobileFrame(mobile, i / 128))
      : null;
    out =
      plan?.gainCurves?.out ??
      frames?.map((f) => f.out) ??
      Array.from({ length: 65 }, (_, i) => Math.cos(((i / 64) * Math.PI) / 2));
    into =
      plan?.gainCurves?.into ??
      frames?.map((f) => f.into) ??
      Array.from({ length: 65 }, (_, i) => Math.sin(((i / 64) * Math.PI) / 2));
    const beats = mobile?.beat
      ? (mobile.end - mobile.start) / mobile.beat
      : duration && beat
        ? duration / beat
        : 0;
    beatMarks =
      beats > 0
        ? Array.from({ length: Math.min(513, Math.floor(beats) + 1) }, (_, i) => i / beats)
        : [];
    if (beats > 0) bars = Math.max(1, Math.round(beats / 4));
  }
  return { fadeOut: out, fadeIn: into, beatMarks, bars, durationSec };
}
