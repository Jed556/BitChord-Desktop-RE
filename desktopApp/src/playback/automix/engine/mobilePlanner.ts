// Adapted from BitChord v1.8.1 TransitionPlanner.kt / TransitionPolicy.kt.
// Copyright (C) 2026 SFG545 and Kushagra Singh. AGPL-3.0-or-later.
// See ../NOTICE.md. Pure planning; Web Audio execution lives in mobileTransition.ts.
import type { TrackAnalysis, TrackStructure } from '../analysis/types';

type Point = { t: number; e: number };
type Cue = { t: number; s: number; y: string };
export type FilterVariant = 'sweep' | 'bass' | 'echo';
export interface MobilePlan {
  start: number;
  end: number;
  cue: number;
  rate: number;
  style: 'blend' | 'filter' | 'crossfade';
  blocked: boolean;
  reason: string;
  beat: number;
  bassSwap: number;
  vocalOverlap: number;
  variant: FilterVariant;
  echo: number;
  guard?: { out: string | null; in: string | null };
}
type Track = TrackStructure & { id: string; ready: boolean; video: boolean; text: string };
const CONTENT_GUARD_RE = /\b(podcast|episode|audiobook|live|concert|performance)\b/i;

const GUARD_MEDIA_LABELS: Record<string, string> = {
  podcast: 'Podcast',
  episode: 'Episode',
  audiobook: 'Audiobook',
  live: 'Live',
  concert: 'Concert',
  performance: 'Performance',
};

export interface ContentGuardInput {
  durationSec?: number | null;
  musicVideo?: boolean;
  title?: string;
  artist?: string;
  album?: string;
}

export interface ContentGuardMatch {
  reason: string;
  outgoingType: string | null;
  incomingType: string | null;
}

function guardText(item: ContentGuardInput): string {
  return `${item.title ?? ''} ${item.artist ?? ''} ${item.album ?? ''}`;
}

/**
 * Identifies the media type triggering the adaptive content guard for a single
 * track (e.g. "Music Video", "Under 45s", "Podcast", "Live"), or null if clean.
 */
export function trackGuardType(
  item: ContentGuardInput,
  requireKnownDuration = false,
): string | null {
  if (item.musicVideo) return 'Music Video';
  const duration = item.durationSec ?? 0;
  if (requireKnownDuration ? duration < 45 : duration > 0 && duration < 45) return 'Under 45s';
  const match = CONTENT_GUARD_RE.exec(guardText(item));
  if (!match) return null;
  const keyword = match[1]!.toLowerCase();
  return GUARD_MEDIA_LABELS[keyword] ?? keyword;
}

/**
 * Resolves the content-guard reason and per-side media types for a pair.
 * Incoming duration is ignored to match transition planning.
 */
export function matchContentGuard(
  outgoing: ContentGuardInput,
  incoming?: ContentGuardInput | null,
  requireKnownDuration = false,
): ContentGuardMatch | null {
  const outgoingType = trackGuardType(outgoing, requireKnownDuration);
  const incomingType = incoming ? trackGuardType({ ...incoming, durationSec: null }, false) : null;
  const mediaType =
    outgoingType && incomingType && outgoingType !== incomingType
      ? `${outgoingType} / ${incomingType}`
      : (outgoingType ?? incomingType);
  if (!mediaType) return null;
  return {
    reason: `content guard (${mediaType})`,
    outgoingType,
    incomingType,
  };
}

/**
 * Adaptive Automix content guard: blocks non-song material and ultra-short
 * outgoing tracks. When checking metadata before audio finishes loading, a
 * zero/missing duration is treated as unknown rather than under 45 seconds.
 */
export function isContentGuarded(
  outgoing: ContentGuardInput,
  incoming?: ContentGuardInput | null,
  requireKnownDuration = false,
): boolean {
  return matchContentGuard(outgoing, incoming, requireKnownDuration) !== null;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const finite = (v: number) => Number.isFinite(v);
const before = (values: number[], t: number, tolerance = Infinity) =>
  values.filter((v) => finite(v) && v >= 0 && v <= t && t - v <= tolerance).at(-1);
const nearest = (values: number[], t: number, tolerance: number) =>
  values
    .filter((v) => finite(v) && Math.abs(v - t) <= tolerance)
    .sort((a, b) => Math.abs(a - t) - Math.abs(b - t))[0];
const average = (curve: Point[], from: number, to: number) => {
  const points = curve.filter((v) => v.t >= from && v.t < to && finite(v.e));
  return points.length ? points.reduce((s, v) => s + v.e, 0) / points.length : null;
};
const mean = (curve: Point[]) => average(curve, -Infinity, Infinity) ?? 0;
function track(a: TrackAnalysis, outgoing: boolean): Track {
  const s = a.structure;
  const side = outgoing ? (a.tailBeats ?? a.headBeats) : a.headBeats;
  const curve =
    s?.energyCurve ?? a.energyCurve.map((e, i) => ({ t: i * (a.beatIntervalSec ?? 0.25) * 16, e }));
  const mask = curve.map((p, i) => {
    const window = a.vocals?.find(
      (w) => p.t >= w.startSec && p.t < w.startSec + w.curve.length / w.fps,
    );
    return window
      ? window.curve[Math.floor((p.t - window.startSec) * window.fps)]!
      : (s?.vocalActivityMask[i] ?? 0.5);
  });
  return {
    id: a.fileKey,
    ready: a.analysisVersion > 0,
    video: !!a.musicVideo,
    text: `${a.tags.title} ${a.tags.artist} ${a.tags.album ?? ''}`,
    duration: a.durationSec,
    bpm: side?.bpm ?? s?.bpm ?? a.bpm ?? 0,
    beatInterval: side ? 60 / side.bpm : (s?.beatInterval ?? a.beatIntervalSec ?? 0),
    firstBeat: a.headBeats?.beats[0] ?? s?.firstBeat ?? a.firstDownbeatSec ?? 0,
    beatConfidence: side?.confidence ?? s?.beatConfidence ?? a.gridConfidence,
    downbeats: [
      ...new Set([...(a.headBeats?.downbeats ?? []), ...(a.tailBeats?.downbeats ?? [])]),
    ].sort((a, b) => a - b),
    phraseBoundaries: s?.phraseBoundaries ?? [],
    key: s?.key ?? a.keyName ?? '',
    keyConfidence: s?.keyConfidence ?? a.keyConfidence,
    audibleStartTime: s?.audibleStartTime ?? 0,
    pickupTime: s?.pickupTime ?? 0,
    introEndTime: s?.introEndTime ?? a.introEndSec ?? 0,
    outroStartTime: s?.outroStartTime ?? a.outroStartSec ?? a.durationSec,
    contentEndTime: s?.contentEndTime || a.durationSec,
    mixInTime: s?.mixInTime ?? a.introEndSec ?? 0,
    mixOutTime: s?.mixOutTime ?? a.outroStartSec ?? a.durationSec,
    energyCurve: curve,
    lowEnergyCurve: s?.lowEnergyCurve ?? [],
    vocalActivityMask: mask,
    vocalProbability: s?.vocalProbability ?? mean(mask.map((e, i) => ({ t: i, e }))),
    mixInCandidates: s?.mixInCandidates ?? [],
    mixOutCandidates: s?.mixOutCandidates ?? [],
  };
}
function withDownbeats(t: Track, a: TrackAnalysis): Track {
  if (!t.downbeats.length) {
    t.downbeats = [...(a.structure?.downbeats ?? [])];
    if (!t.downbeats.length && a.beatIntervalSec && a.firstDownbeatSec !== null)
      for (let p = a.firstDownbeatSec; p < t.duration; p += 4 * a.beatIntervalSec)
        t.downbeats.push(p);
  }
  return t;
}
function vocal(t: Track, from: number, to: number): number | null {
  return average(
    t.energyCurve.map((p, i) => ({ t: p.t, e: t.vocalActivityMask[i] ?? 0.5 })),
    from,
    to,
  );
}
function clash(a: Track, b: Track, start: number, end: number, cue: number, rate: number) {
  let both = 0,
    total = 0,
    index = 0;
  for (let i = 0; i < a.energyCurve.length; i++) {
    const time = a.energyCurve[i]!.t;
    if (time < start || time > end) continue;
    const target = cue + (time - start) * rate;
    if (!b.energyCurve.length || target < b.energyCurve[0]!.t || target > b.energyCurve.at(-1)!.t)
      continue;
    total++;
    while (index + 1 < b.energyCurve.length && b.energyCurve[index + 1]!.t <= target) index++;
    if (a.vocalActivityMask[i]! >= 0.6 && b.vocalActivityMask[index]! >= 0.6) both++;
  }
  return total ? both / total : 0;
}
function compatible(a: Track, b: Track) {
  if (a.keyConfidence < 0.25 || b.keyConfidence < 0.25) return false;
  const pitches: Record<string, number> = {
    C: 0,
    'C#': 1,
    Db: 1,
    D: 2,
    'D#': 3,
    Eb: 3,
    E: 4,
    F: 5,
    'F#': 6,
    Gb: 6,
    G: 7,
    'G#': 8,
    Ab: 8,
    A: 9,
    'A#': 10,
    Bb: 10,
    B: 11,
  };
  const split = (key: string) => key.replaceAll('♯', '#').replaceAll('♭', 'b').split(' ');
  const [ak, am] = split(a.key),
    [bk, bm] = split(b.key);
  const x = pitches[ak ?? ''],
    y = pitches[bk ?? ''];
  if (x === undefined || y === undefined) return false;
  const d = Math.min((x - y + 12) % 12, (y - x + 12) % 12);
  return am !== bm ? d <= 1 : d <= 2 || d === 5;
}
function folded(out: number, inn: number) {
  while (inn / out > 1.5) inn /= 2;
  while (inn / out < 0.67) inn *= 2;
  return inn;
}
function audibleSeconds(t: Track, from: number, to: number) {
  const values = t.energyCurve
    .map((p) => p.e)
    .filter(finite)
    .sort((a, b) => a - b);
  if (values.length < 2) return to - from;
  const reference = values[Math.floor((values.length - 1) * 0.85)]!;
  if (reference <= 0) return 0;
  const step = (t.energyCurve.at(-1)!.t - t.energyCurve[0]!.t) / (t.energyCurve.length - 1);
  return (
    t.energyCurve.filter((p) => p.t >= from && p.t <= to && p.e >= reference * 0.1).length * step
  );
}
function exits(t: Track): Cue[] {
  const end = t.contentEndTime;
  let cues = t.mixOutCandidates.filter((c) => finite(c.t) && c.t > 0).map((c) => ({ ...c }));
  if (!cues.length) {
    if (t.mixOutTime > 0 && t.mixOutTime < end)
      cues.push({ t: t.mixOutTime, s: 0.9, y: 'outro_start' });
    else if (t.outroStartTime > 0 && t.outroStartTime < end)
      cues.push({ t: t.outroStartTime, s: 0.9, y: 'outro_start' });
  }
  if (!cues.some((c) => Math.abs(c.t - end) < 0.05))
    cues.push({ t: end, s: 0.75, y: 'content_end' });
  const weights: Record<string, number> = {
    energy_cliff: 0.95,
    interior_mix_out: 0.95,
    outro_start: 0.9,
    content_end: 0.75,
  };
  return cues
    .filter((c) => c.t <= t.duration && audibleSeconds(t, c.t, end) <= 12)
    .sort((a, b) => b.s + (weights[b.y] ?? 0) - (a.s + (weights[a.y] ?? 0)) || b.t - a.t);
}
function entry(t: Track) {
  const beat = t.beatInterval || 60 / t.bpm;
  const latest = t.duration * 0.25;
  const weights: Record<string, number> = {
    main_drop: 0.5,
    intro_drop: 0.4,
    pickup: 0.15,
    phrase: 0.1,
  };
  const cues = t.mixInCandidates
    .filter((c) => finite(c.t) && c.t >= 0 && c.t <= latest)
    .map((c) => {
      const v = vocal(t, Math.max(t.audibleStartTime, c.t - beat * 16), c.t);
      return {
        ...c,
        score:
          c.s +
          (weights[c.y] ?? 0) +
          (nearest(t.downbeats, c.t, beat / 2) !== undefined ? 0.1 : 0) -
          (c.t - t.audibleStartTime < beat * 4 ? 0.2 : 0) +
          (v === null ? 0 : (0.5 - v) * 0.4),
      };
    })
    .sort((a, b) => b.score - a.score);
  const target = cues[0]?.t ?? (t.mixInTime > 0 ? t.mixInTime : t.introEndTime || t.firstBeat);
  return Math.min(latest, nearest(t.downbeats, target, Math.max(0.5, beat * 2)) ?? target);
}
function swap(a: Track, b: Track, start: number, cue: number, seconds: number, rate: number) {
  const beat = 60 / a.bpm,
    beats = Math.round(seconds / beat);
  const latest = Math.min(0.85, 1 - Math.min(6, seconds * 0.15) / seconds);
  const lo = Math.ceil(Math.min(0.5, latest) * beats),
    hi = Math.floor(latest * beats);
  const reference = (curve: Point[]) => {
    const v = curve.map((p) => p.e).sort((a, b) => a - b);
    return Math.max(v[Math.floor((v.length - 1) * 0.9)] ?? 0, (v.at(-1) ?? 0) * 0.25);
  };
  const change = (curve: Point[], at: number, span: number) => {
    const ref = reference(curve),
      x = average(curve, at - span, at),
      y = average(curve, at, at + span);
    return ref > 0 && x !== null && y !== null
      ? clamp(y / ref, 0, 1.5) - clamp(x / ref, 0, 1.5)
      : 0;
  };
  let best = clamp(Math.round(0.7 * beats), lo, hi),
    score = 0.25;
  for (let k = lo; k <= hi; k++) {
    const s =
      change(b.lowEnergyCurve, cue + k * beat * rate, beat * rate) -
      change(a.lowEnergyCurve, start + k * beat, beat);
    if (s > score) {
      best = k;
      score = s;
    }
  }
  return beats > 1 ? best / beats : 0.5;
}
function variantFor(a: string, b: string): FilterVariant {
  let hash = 0xcbf29ce484222325n;
  for (const char of `${a}\0${b}`)
    hash = BigInt.asUintN(64, (hash ^ BigInt(char.charCodeAt(0))) * 0x100000001b3n);
  return (['sweep', 'bass', 'echo'] as const)[Number(hash % 3n)]!;
}
const basePlan = (end: number, seconds: number, reason: string): MobilePlan => ({
  start: Math.max(0, end - seconds),
  end,
  cue: 0,
  rate: 1,
  style: 'crossfade',
  blocked: false,
  reason,
  beat: 0,
  bassSwap: 0.5,
  vocalOverlap: 0,
  variant: 'sweep',
  echo: 0,
});

export function planMobileTransition(
  out: TrackAnalysis,
  inn: TrackAnalysis,
  position: number,
  fallbackSeconds = 6,
): MobilePlan {
  const a = withDownbeats(track(out, true), out),
    b = withDownbeats(track(inn, false), inn);
  const guard = matchContentGuard(
    { ...out.tags, durationSec: a.duration, musicVideo: a.video },
    { ...inn.tags, durationSec: b.duration, musicVideo: b.video },
    true,
  );
  if (guard) {
    return {
      ...basePlan(a.duration, 0, guard.reason),
      blocked: true,
      guard: { out: guard.outgoingType, in: guard.incomingType },
    };
  }
  if (!a.ready || !b.ready)
    return basePlan(a.duration, clamp(fallbackSeconds, 1, 12), 'analysis unavailable');
  const ranked = exits(a);
  let anchor = ranked[0] ?? { t: a.contentEndTime, s: 0.75, y: 'content_end' };
  if (position >= anchor.t - 0.05 && anchor.t < a.contentEndTime - 1)
    anchor = { t: a.contentEndTime, s: 0.75, y: 'content_end' };
  if (
    a.bpm < 40 ||
    a.bpm > 220 ||
    b.bpm < 40 ||
    b.bpm > 220 ||
    (a.beatConfidence < 0.2 && b.beatConfidence < 0.2)
  )
    return {
      ...basePlan(anchor.t, clamp(fallbackSeconds, 1, 12), 'insufficient beat evidence'),
      cue: b.audibleStartTime,
    };
  const beat = 60 / a.bpm,
    inBpm = folded(a.bpm, b.bpm),
    ratio = a.bpm / inBpm;
  const beatmatch =
    Math.max(ratio, 1 / ratio) - 1 <= 0.1 && Math.min(a.beatConfidence, b.beatConfidence) >= 0.55;
  const rate = ratio >= 1 && beatmatch ? Math.round(ratio * 10000) / 10000 : 1;
  const sameKey = compatible(a, b),
    drop = entry(b),
    audible = Math.min(b.audibleStartTime, b.pickupTime, ...(b.firstBeat > 0 ? [b.firstBeat] : []));
  // Phrase switch: instrumental runway under the outgoing arrangement, four-bar ceiling.
  if (beatmatch && ratio >= 1 && sameKey && drop > 0 && b.duration >= drop + 5) {
    const inBeat = 60 / inBpm;
    let beats = Math.min(
      16,
      Math.floor(Math.floor(16 / inBeat) / 4) * 4,
      Math.floor((drop - audible) / inBeat / 4) * 4,
    );
    beats = Math.max(4, beats);
    const endTarget = anchor.t - (anchor.y === 'content_end' ? Math.min(8 * beat, 12) : 0);
    const collides = (n: number) => {
      const start = endTarget - n * beat,
        cue = Math.max(audible, drop - n * inBeat);
      const av = vocal(a, start, endTarget),
        bv = vocal(b, cue, drop);
      return (
        clash(a, b, start, endTarget, cue, inBeat / beat) > 0.05 ||
        (av !== null && bv !== null && av >= 0.6 && bv >= 0.6) ||
        (n > 8 && (vocal(a, start, endTarget - 8 * beat) ?? 0) >= 0.6)
      );
    };
    while (beats > 4 && collides(beats)) beats -= 4;
    beats = Math.min(beats, Math.floor(Math.max(0, drop - audible) / inBeat));
    const handoff = Math.min(drop + 8 * inBeat, b.duration - 5),
      cue = handoff - beats * inBeat;
    const start = before(a.downbeats, endTarget - beats * beat) ?? endTarget - beats * beat;
    const end = start + beats * beat;
    if (
      beats >= 1 &&
      start >= 5 &&
      cue >= audible - 0.05 &&
      end <= a.duration + 0.05 &&
      cue <= b.duration * 0.25 &&
      position < end
    ) {
      return {
        ...basePlan(end, end - start, 'phrase switch'),
        start,
        cue,
        rate,
        style: 'blend',
        beat,
        bassSwap: swap(a, b, start, cue, end - start, rate),
        vocalOverlap: clash(a, b, start, end, cue, rate),
      };
    }
  }
  const adaptive = (exit: Cue): MobilePlan => {
    const far = Math.max(ratio, 1 / ratio) - 1 > 0.1;
    const sameBeat = ratio >= 1 && (Math.abs(1 - inBpm / a.bpm) <= 0.05 || beatmatch);
    const grid = a.beatConfidence >= 0.2;
    const endTarget = exit.t - (sameBeat && exit.y === 'content_end' ? Math.min(8 * beat, 12) : 0);
    const end = grid ? (before(a.downbeats, endTarget, 4 * beat) ?? endTarget) : endTarget;
    const variant = variantFor(a.id, b.id);
    const quiet =
      (average(a.energyCurve, exit.t - 8 * beat, exit.t) ?? Infinity) < mean(a.energyCurve) * 0.7 &&
      (average(b.energyCurve, b.audibleStartTime, b.audibleStartTime + 8 * beat) ?? Infinity) <
        mean(b.energyCurve) * 0.7;
    const energy = quiet ? 2 : 1;
    const maxSeconds = !sameBeat ? (variant === 'sweep' ? 8 : 7) : quiet ? 16 : 12;
    const maxOverlap = Math.min(32 * beat, maxSeconds, end * 0.4, b.duration * 0.4);
    const handoffSeconds = clamp((sameBeat ? 8 : 4) * beat, 2, sameBeat ? 6 : 5);
    const inHandoff = sameBeat ? Math.min(drop + (8 * 60) / inBpm, b.duration - 5) : drop;
    const hasRunway = b.mixInTime > b.audibleStartTime + 0.5;
    const preroll = hasRunway
      ? Math.max(0, inHandoff - b.audibleStartTime) / Math.max(0.8, ratio)
      : 0;
    const conflict = a.vocalProbability >= 0.62 && b.vocalProbability >= 0.62;
    const nominalBeats =
      (far ? (variant === 'sweep' ? 12 : 8) : !sameKey || conflict ? 8 : 16) * energy;
    const nominal = clamp(nominalBeats * beat, a.bpm >= 140 ? 6 : 4, quiet ? 16 : 12);
    const seconds = sameBeat
      ? clamp(inHandoff / Math.max(0.8, ratio), Math.min(12, maxOverlap), maxOverlap)
      : clamp(
          Math.max(nominal, preroll + handoffSeconds * 0.42),
          Math.min(handoffSeconds, maxOverlap),
          maxOverlap,
        );
    let bars = Math.round(seconds / (4 * beat));
    if (bars * 4 * beat > maxOverlap + 1e-6) bars = Math.floor(maxOverlap / (4 * beat) + 1e-6);
    const span = bars >= 1 ? bars * 4 * beat : seconds;
    const target = Math.max(0, end - span),
      minimum = Math.max(0, end - maxOverlap);
    const phrases = a.phraseBoundaries.filter(
      (t) => t >= minimum && Math.abs(t - target) <= Math.max(1, beat * 4),
    );
    const downs = a.downbeats.filter(
      (t) => t >= minimum && Math.abs(t - target) <= Math.max(0.75, beat * 2),
    );
    const preferEarlier =
      sameBeat || Math.max(nominal, preroll + handoffSeconds * 0.42) > nominal + 0.5;
    const align = (v: number[]) =>
      preferEarlier ? before(v, target) : nearest(v, target, Infinity);
    const start = clamp(align(phrases) ?? align(downs) ?? target, minimum, end - 0.05);
    let cue =
      sameBeat || hasRunway
        ? Math.max(0, inHandoff - (end - start) * (beatmatch ? ratio : 1))
        : inHandoff;
    if (cue > b.duration * 0.25)
      cue = Math.max(
        0,
        cue - Math.ceil((cue - b.duration * 0.25) / ((4 * 60) / inBpm)) * ((4 * 60) / inBpm),
      );
    const overlap = clash(a, b, start, end, cue, rate);
    const safe = !sameBeat && overlap >= 0.18;
    const echo =
      grid &&
      !sameBeat &&
      !safe &&
      variant === 'echo' &&
      start + 0.5 * (end - start) + 2 * beat + Math.min(beat, 1) * 5 + 0.5 <= a.duration
        ? Math.min(beat, 1)
        : 0;
    return {
      ...basePlan(end, end - start, 'adaptive'),
      start,
      cue,
      rate: sameBeat ? rate : 1,
      style: sameBeat ? 'blend' : 'filter',
      beat: grid ? beat : 0,
      bassSwap: sameBeat ? swap(a, b, start, cue, end - start, rate) : 0.5,
      vocalOverlap: overlap,
      variant: safe ? 'sweep' : variant === 'echo' && !echo ? 'bass' : variant,
      echo,
    };
  };
  const primary = adaptive(anchor);
  if (primary.vocalOverlap > 0.3 && position < primary.start) {
    const alternative = ranked
      .filter((c) => Math.abs(c.t - anchor.t) > 1)
      .slice(0, 3)
      .map(adaptive)
      .filter((p) => position < p.start)
      .sort((a, b) => a.vocalOverlap - b.vocalOverlap)[0];
    if (alternative && alternative.vocalOverlap <= primary.vocalOverlap * 0.5) return alternative;
  }
  return primary;
}
