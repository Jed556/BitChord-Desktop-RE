import type { AutoDJSnapshot } from '@/playback/automix/engine/autodj';
import type { TrackAnalysis } from '@/playback/automix/analysis/types';
import type { MixingStyle } from '@/playback/automix/settings';
import { automixDuration } from './automixDuration';

export function capitalize(s: string): string {
  return s.length ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

function extractGuardType(reason: string): string | null {
  const match = /^content guard \((.+)\)$/i.exec(reason.trim());
  return match ? match[1]! : null;
}

/**
 * Formats why an unanalyzed active track was skipped in Nerd Stats so the
 * user sees whether this track itself or its partner triggered the content guard.
 */
export function describeSkippedAnalysis(
  detail: NonNullable<AutoDJSnapshot['transitionDetail']>,
  outgoing: boolean,
): string {
  if (detail.guard) {
    const own = outgoing ? detail.guard.out : detail.guard.in;
    if (own) return `Skipped (${own})`;
    const partner = outgoing ? detail.guard.in : detail.guard.out;
    if (partner) {
      return `Skipped (${outgoing ? 'Next' : 'Current'} Track is ${partner})`;
    }
  }
  const type = extractGuardType(detail.reason);
  return `Skipped (${type ?? capitalize(detail.reason)})`;
}

export function describeAnalysis(
  a: TrackAnalysis,
  outgoing: boolean,
  style: MixingStyle = 'loops',
): string {
  if (a.skipped) return 'Skipped (Music Video)';
  const side = outgoing ? (a.tailBeats ?? (style === 'mobile' ? a.headBeats : null)) : a.headBeats;
  const grid = outgoing && a.tailGrid !== undefined ? a.tailGrid : a;
  const native = style === 'mobile' ? a.structure : null;
  const bpm = side?.bpm ?? native?.bpm ?? grid?.bpm;
  const confidence = side?.confidence ?? native?.beatConfidence ?? grid?.gridConfidence ?? 0;
  const key =
    native?.key ?? a.keyName ?? (a.camelot ? `${a.camelot.num}${a.camelot.letter}` : null);
  const model = a.beatModel === 'final0' ? 'final0' : null;
  const parts = [
    bpm ? `${Math.round(bpm)} BPM` : 'No Beat',
    key,
    bpm ? `${side ? 'Model' : 'DSP'} Grid ${confidence.toFixed(2)}` : null,
    model,
    a.musicVideo ? 'Music Video' : null,
  ].filter(Boolean);
  const windows = a.vocals?.filter((w) => w.fps > 0 && w.curve.length > 0).length ?? 0;
  return `Analyzed (${parts.join(', ')}) • Vocals: ${windows ? `Mask Ready (${windows} ${windows === 1 ? 'Window' : 'Windows'})` : 'Mask Unavailable'}`;
}

export function describeLoop(state: AutoDJSnapshot): string {
  const l = state.loop!;
  const from = Math.round(l.out.bpm);
  const to = Math.round(l.in.bpm / l.fold);
  const tempo = from === to ? `${from} BPM` : `${from} → ${to} BPM over ${l.rampBars} Bars`;
  const fold = l.fold === 1 ? '' : l.fold > 1 ? ' (Next in double time)' : ' (Next in half time)';
  const side = (p: typeof l.out) => `${p.bars}-Bar, Clear by ${p.checkedBy}`;
  return `Out ${side(l.out)} • In ${side(l.in)} • ${tempo}${fold}`;
}

export function describeAutomix(state: AutoDJSnapshot | null, style: MixingStyle): string {
  const styleLabel = style === 'loops' ? 'DJ Loops' : 'Adaptive';
  if (!state?.nextKey && !state?.plan) return 'Automix • Waiting for Next Song';
  const when =
    state.startsInSec !== null && state.startsInSec > 0
      ? `in ${Math.ceil(state.startsInSec)}s`
      : 'Now';
  if (state.loop) {
    const stage =
      state.loopStage === 'letting go'
        ? 'Letting Go'
        : state.loopStage === 'looping'
          ? 'Looping'
          : state.startsInSec === null
            ? 'Loop Mix Ready'
            : `Loop Mix ${when}`;
    return `Automix • ${stage} • ${describeLoop(state)}`;
  }
  const detail = state.plan ?? state.transitionDetail;
  if (!state.plan && state.transitionDetail?.blocked)
    return `Automix • No Mix: ${capitalize(state.transitionDetail.reason)}`;
  const length = automixDuration(state);
  if (!length) return `Automix • Planning • ${styleLabel}`;
  if (!detail) return `Automix • Planned • ${length} • ${styleLabel}`;
  const type =
    detail.style === 'crossfade' ? 'Crossfade' : detail.style === 'filter' ? 'Filter Mix' : 'Mix';
  const rate =
    detail.style === 'blend'
      ? Math.abs(detail.rate - 1) < 0.0005
        ? 'Same Tempo'
        : `Next at ${detail.rate.toFixed(3)}×`
      : null;
  return [
    'Automix',
    `${type} ${when}`,
    length,
    rate,
    detail.reason ? capitalize(detail.reason) : styleLabel,
  ]
    .filter(Boolean)
    .join(' • ');
}

export function describeLoopStatus(state: AutoDJSnapshot | null): string | null {
  const s = state?.loopStatus;
  if (!s) return null;
  const lyric = (side: 'out' | 'in') =>
    s.lyrics[side] === 'synced'
      ? 'Synced'
      : s.lyrics[side] === 'unavailable'
        ? 'Unavailable'
        : s.lyrics[side] === 'not-checked'
          ? 'Not Checked'
          : 'Waiting';
  const stage =
    s.phase === 'unavailable'
      ? `No Loop: ${s.reason ?? 'No instrumental loops'}`
      : s.phase === 'lyrics'
        ? 'Checking Synced Lyrics'
        : s.phase === 'preparing'
          ? 'Checking Instrumental Loops'
          : s.phase === 'waiting'
            ? s.reason
            : null;
  return [`Lyrics: Out ${lyric('out')} / In ${lyric('in')}`, stage].filter(Boolean).join(' • ');
}
