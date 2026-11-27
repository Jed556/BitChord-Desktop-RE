import { preferences, useDesktopPreferences } from './preferences';
import { EQ_FILTERS, manualCurve, toneCurve } from './equalizer';
export { EQ_FREQUENCIES, EQ_PRESETS, dynamicCurve } from './equalizer';
export function normalizationGain(
  loudnessDb: number | null | undefined,
  enabled: boolean,
  speaker: boolean,
  offOnSpeaker: boolean,
) {
  return enabled && !(speaker && offOnSpeaker) && Number.isFinite(loudnessDb)
    ? Math.pow(10, -Math.max(0, loudnessDb ?? 0) / 20)
    : 1;
}
let codec = '';
const refreshers = new Set<() => void>();
export function setEffectsCodec(value: string | null | undefined) {
  codec = value ?? '';
  for (const update of refreshers) update();
}
/** One shared output chain after the DJ mixer. It also handles ordinary playback. */
export function createOutputEffects(ctx: AudioContext, destination: AudioNode) {
  const input = new GainNode(ctx);
  const preamp = new GainNode(ctx);
  input.connect(preamp);
  // Both modes keep their own fixed slots so switching only glides the gains.
  const filters = EQ_FILTERS.map(
    ({ frequency, type }) =>
      new BiquadFilterNode(ctx, {
        type,
        frequency,
        Q: 1,
      }),
  );
  let previous: AudioNode = preamp;
  for (const filter of filters) {
    previous.connect(filter);
    previous = filter;
  }
  const split = new ChannelSplitterNode(ctx, {
    numberOfOutputs: 2,
    channelCount: 2,
    channelCountMode: 'explicit',
  });
  previous.connect(split);
  const merge = new ChannelMergerNode(ctx, { numberOfInputs: 2 });
  const ll = new GainNode(ctx),
    lr = new GainNode(ctx),
    rl = new GainNode(ctx),
    rr = new GainNode(ctx);
  split.connect(ll, 0);
  ll.connect(merge, 0, 0);
  split.connect(lr, 0);
  lr.connect(merge, 0, 1);
  split.connect(rl, 1);
  rl.connect(merge, 0, 0);
  split.connect(rr, 1);
  rr.connect(merge, 0, 1);
  const limiter = new DynamicsCompressorNode(ctx, {
    threshold: -0.5,
    knee: 6,
    ratio: 12,
    attack: 0.003,
    release: 0.1,
  });
  merge.connect(limiter).connect(destination);
  let bypassed = false;
  const update = () => {
    const p = preferences(),
      now = ctx.currentTime;
    const curve = !p.equalizerEnabled
      ? manualCurve([], ctx.sampleRate)
      : p.equalizerMode === 'manual'
        ? manualCurve(p.equalizerBands, ctx.sampleRate)
        : toneCurve(p.eqTilt, p.eqContour, p.eqWidth, ctx.sampleRate);
    for (let i = 0; i < filters.length; i++) {
      filters[i]!.gain.setTargetAtTime(curve.gains[i] ?? 0, now, 0.025);
      filters[i]!.Q.setTargetAtTime(curve.qs[i] ?? 1, now, 0.025);
    }
    const spatial = p.spatialAudio && !/ec-?3|eac3|atmos/i.test(codec);
    preamp.gain.setTargetAtTime(10 ** (curve.preampDb / 20) / (spatial ? 1.3 : 1), now, 0.025);
    const balance = p.equalizerEnabled ? p.equalizerBalance : 0;
    const left = 1 - Math.max(0, balance),
      right = 1 + Math.min(0, balance);
    ll.gain.setTargetAtTime((spatial ? 1.15 : 1) * left, now, 0.025);
    rl.gain.setTargetAtTime((spatial ? -0.15 : 0) * left, now, 0.025);
    rr.gain.setTargetAtTime((spatial ? 1.15 : 1) * right, now, 0.025);
    lr.gain.setTargetAtTime((spatial ? -0.15 : 0) * right, now, 0.025);
    const shouldBypass = !p.equalizerEnabled && !spatial;
    if (shouldBypass && !bypassed) {
      input.disconnect();
      limiter.disconnect();
      input.connect(destination);
      bypassed = true;
    } else if (!shouldBypass && bypassed) {
      input.disconnect();
      input.connect(preamp);
      limiter.connect(destination);
      bypassed = false;
    }
  };
  update();
  refreshers.add(update);
  const unsubscribe = useDesktopPreferences.subscribe(update);
  return {
    input,
    dispose() {
      unsubscribe();
      refreshers.delete(update);
      input.disconnect();
      limiter.disconnect();
    },
  };
}
