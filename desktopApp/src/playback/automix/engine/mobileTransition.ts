// Web Audio adaptation of Android v1.8.1 CrossfadeController.Render and rideStyle.
// Copyright (C) 2026 SFG545 and Kushagra Singh. AGPL-3.0-or-later.
import type { Deck } from './deck';
import type { TransitionPlan } from './transition-scheduler';
import type { MobilePlan } from './mobilePlanner';

const unit = (x: number) => Math.max(0, Math.min(1, x));
const glide = (a: number, b: number, x: number) => a * Math.pow(b / a, unit(x));
const rise = (p: number) => Math.sin((unit(p) * Math.PI) / 2);
const fall = (p: number) => Math.cos((unit(p) * Math.PI) / 2);
const mix = (a: number, b: number, p: number) => a + (b - a) * p;

/** A pure frame makes the rendered curves testable without a device clock. */
export function mobileFrame(plan: MobilePlan, p: number) {
  const beats = plan.beat > 0 ? (plan.end - plan.start) / plan.beat : 0,
    c = unit(plan.vocalOverlap);
  const onBeat = (v: number) =>
    beats >= 2 ? Math.max(1 / beats, Math.min(1 - 1 / beats, Math.round(v * beats) / beats)) : v;
  const onBar = (v: number) =>
    beats >= 8
      ? Math.max(4 / beats, Math.min(1 - 4 / beats, (Math.round((v * beats) / 4) * 4) / beats))
      : onBeat(v);
  const swap = onBeat(plan.bassSwap),
    width = beats >= 2 ? 0.5 / beats : 0.2;
  const filterSwap = onBar(plan.variant === 'bass' ? 0.43 : plan.variant === 'echo' ? 0.58 : 0.5);
  const handover = unit((p - ((plan.style === 'blend' ? swap : filterSwap) - width)) / width);
  const bass = (v: number) => glide(20, 200, v);
  const entry = (top: number, by: number, amount = 1) =>
    glide(20, top, amount * Math.pow(unit(1 - p / by), 0.35));
  const entryBy = onBar(
    mix(plan.variant === 'bass' ? 0.38 : plan.variant === 'echo' ? 0.52 : 0.6, 0.78, c),
  );
  let hpOut = 20,
    lpOut = 20000,
    hpIn = 20,
    lpIn = 20000;
  let into = rise(p),
    out = fall(p);
  if (plan.style === 'blend') {
    hpIn = Math.max(bass(1 - handover), entry(glide(520, 950, c), onBar(mix(0.45, 0.7, c))));
    hpOut = bass(handover);
    const from = onBar(mix(0.3, 0.12, c));
    lpOut = glide(20000, glide(2200, 1100, c), unit((p - from) / (1 - from)));
    into = mix(into, rise(p / swap), 1 - c);
    out = mix(out, p <= swap ? 1 : fall((p - swap) / (1 - swap)), 1 - c);
  } else if (plan.style === 'filter') {
    hpOut = bass(handover);
    if (plan.variant === 'bass') {
      lpOut = Math.min(
        glide(20000, 1600, Math.pow(unit((p - filterSwap) / (1 - filterSwap)), 0.8)),
        glide(20000, 1600, c * Math.pow(p, 0.55)),
      );
      hpIn = Math.max(entry(glide(900, 2400, c), entryBy), bass(1 - handover));
      into = rise(p / filterSwap);
      out = p <= filterSwap ? 1 : fall((p - filterSwap) / (1 - filterSwap));
    } else {
      lpOut = glide(7000, 300, Math.pow(p, 0.75));
      hpIn = Math.max(entry(glide(1200, 2400, c), entryBy), bass(1 - handover));
      into = rise(Math.pow(p, plan.variant === 'echo' ? 0.7 : 0.8));
      out = fall(Math.pow(p, plan.variant === 'echo' ? 1.35 : 1.6));
    }
  } else if (c > 0) {
    lpOut = glide(20000, glide(20000, 1600, c), Math.pow(p, 0.75));
    hpIn = entry(700, 0.6, c);
  }
  into = mix(into, rise(Math.pow(p, 1.65)), c);
  out = mix(out, fall(Math.pow(p, 0.65)), c);
  const echoAt = onBar(0.5),
    echoFrom = echoAt - (beats > 0 ? 1 / beats : 0),
    echoKill = beats > 0 ? 0.25 / beats : 0.01;
  const dry = plan.echo > 0 ? 1 - unit((p - echoAt) / echoKill) : 1;
  const send =
    plan.echo > 0 && p >= echoFrom && p < echoAt ? (p - echoFrom) / (echoAt - echoFrom) : 0;
  if (plan.echo > 0) {
    out = 1;
    lpOut = 20000;
  }
  const audibleOut =
    plan.echo > 0
      ? Math.max(
          dry,
          0.5 * Math.pow(0.4, Math.max(0, ((p - echoAt) * (plan.end - plan.start)) / plan.echo)),
        )
      : out;
  const trim = into + audibleOut <= 1 ? 1 : 1 / Math.sqrt(into + audibleOut);
  return {
    into: into * trim,
    out: out * trim,
    hpOut,
    lpOut,
    hpIn,
    lpIn,
    dry,
    send,
    handoff:
      plan.style === 'blend'
        ? swap
        : plan.style === 'filter' && plan.variant === 'bass'
          ? filterSwap
          : 0.5,
  };
}

export function scheduleMobileTransition(
  from: Deck,
  to: Deck,
  plan: MobilePlan,
  forceNow = false,
): TransitionPlan {
  const ctx = from.ctx,
    now = ctx.currentTime,
    baseRate = from.timeline.rateAt(now) || 1;
  const ahead = Math.max(from.scheduleAhead, to.scheduleAhead) + 0.1;
  const position = from.expectedTrackTime ?? 0;
  // If loading missed the planned start, consume the missed overlap on both timelines.
  const start = Math.min(
    from.durationSec - 0.01,
    Math.max(plan.start, position + ahead * baseRate),
  );
  const end = Math.min(from.durationSec, plan.end);
  const span = Math.max(0.05, (end - start) / baseRate);
  const t0 = forceNow
    ? now + ahead
    : Math.max(now + ahead, from.timeline.ctxTimeAt(start, now) ?? now + ahead);
  const missed = Math.max(0, start - plan.start),
    cue = plan.cue + missed * plan.rate;
  const remaining = plan.end - plan.start;
  const progress0 = remaining > 0 ? unit(missed / remaining) : 0;
  const played = { ...plan, start, end, cue };
  to.release();
  to.eq.reset();
  to.resetSweep();
  from.eq.reset();
  from.resetSweep();
  from.engageFilters?.();
  to.engageFilters?.();
  to.playAt({ ctxTime: t0, trackTime: cue, rate: baseRate * plan.rate });
  const echo = plan.echo > 0 ? from.prepareEcho(plan.echo / baseRate) : null;
  const N = 257;
  const frames = Array.from({ length: N }, (_, i) =>
    mobileFrame(plan, progress0 + ((1 - progress0) * i) / (N - 1)),
  );
  const curve = (param: AudioParam, value: (frame: ReturnType<typeof mobileFrame>) => number) => {
    param.cancelScheduledValues(now);
    param.setValueAtTime(value(frames[0]!), t0);
    param.setValueCurveAtTime(Float32Array.from(frames, value), t0, span);
  };
  curve(from.gain.gain, (f) => f.out);
  curve(to.gain.gain, (f) => f.into);
  // Preserve silence during the media element's early start lead-in.
  to.gain.gain.setValueAtTime(0, now);
  for (const [deck, side] of [
    [from, 'out'],
    [to, 'in'],
  ] as const) {
    for (const stage of deck.sweepStages) {
      // Android bypasses filters at its open/off sentinels. Web Audio's
      // 0 Hz high-pass / Nyquist low-pass preserve that neutral response.
      curve(stage.highpass.frequency, (f) => {
        const hz = side === 'out' ? f.hpOut : f.hpIn;
        return hz <= 20 ? 0 : hz;
      });
      curve(stage.lowpass.frequency, (f) => {
        const hz = side === 'out' ? f.lpOut : f.lpIn;
        return hz >= 20000 ? ctx.sampleRate / 2 : Math.min(ctx.sampleRate * 0.45, hz);
      });
    }
  }
  if (echo) {
    curve(echo.send, (f) => f.send);
    curve(echo.dry, (f) => f.dry);
  }
  const echoTail = plan.echo > 0 ? (plan.echo * 5) / baseRate : 0;
  from.pauseAt(t0 + span + echoTail + 0.05);
  // Finish filter and headroom automation on the incoming deck at unity.
  for (const stage of to.sweepStages) {
    stage.highpass.frequency.setValueAtTime(0, t0 + span + 0.01);
    stage.lowpass.frequency.setValueAtTime(ctx.sampleRate / 2, t0 + span + 0.01);
  }
  to.gain.gain.setTargetAtTime(1, t0 + span + echoTail + 0.01, 0.04);
  const steps = Math.ceil(Math.abs(plan.rate - 1) / 0.0075);
  const stepSeconds = ((plan.beat || 0.5) * plan.rate) / baseRate;
  for (let i = 1; i <= steps; i++)
    to.setRate(baseRate * (plan.rate + ((1 - plan.rate) * i) / steps), t0 + span + i * stepSeconds);
  const handoff = frames[0]!.handoff;
  return {
    t0,
    durationSec: span + echoTail,
    mixInTrackTime: cue,
    mixOutTrackTime: start,
    rate: baseRate * plan.rate,
    fallback: plan.style === 'crossfade',
    style: plan.style,
    reason: plan.reason,
    handoffAt: t0 + span * unit((handoff - progress0) / (1 - progress0 || 1)),
    mobile: played,
    gainCurves: { out: frames.map((f) => f.out), into: frames.map((f) => f.into) },
  };
}
