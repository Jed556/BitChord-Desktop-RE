// Adapted from AutoMix's src/lib/engine/autodj.ts (https://github.com/heydavidf/automix),
// Copyright (C) 2026 David Finnegan. AGPL-3.0-only: see ../LICENSE and ../NOTICE.md.
//
// BitChord: AutoMix picks every next track from a local library. Here the
// queue decides what comes next, as on the phone, and only the playing and
// the next song are analysed, so AutoMix's selector isn't used. Tracks
// are analyzed from YouTube on the way (analysis/analyzer.ts); a track whose
// analysis isn't ready in time mixes through AutoMix's own fallback, a plain
// 12-second equal-power crossfade. The handoff to the incoming track happens
// at the blend's midpoint, where the phone's CrossfadeController hands over.
import type { TrackAnalysis } from '../analysis/types';
import { analyzer } from '../analysis/analyzer';
import { useAutomixSettings } from '../settings';
import {
  matchContentGuard,
  planMobileTransition,
  type ContentGuardInput,
  type ContentGuardMatch,
  type MobilePlan,
} from './mobilePlanner';
import { scheduleMobileTransition } from './mobileTransition';
import { overviewEnvelope } from './overview';
import type { Deck } from './deck';
import type { Candidate } from './selector';
import {
  scheduleTransition,
  plannedBars,
  MIN_GRID_CONFIDENCE,
  type TransitionPlan,
} from './transition-scheduler';
import { asOutgoing, gridOf, phraseAtOrBefore } from './grid';
import type { LoopDeck } from './loopDeck';
import { decodeLoopRegion } from './loopAudio';
import {
  IN_REGION_SEC,
  mixBeatPhaseAt,
  mixPositionAt,
  OUT_REGION_SEC,
  OUT_SEARCH_SEC,
  planLoopMix,
  scheduleLoopMix,
  type LoopMixPlan,
  type LoopMixReport,
  type LoopMixTimes,
  type SungSpans,
} from './loopMix';

export type AutoDJState = 'idle' | 'playing' | 'scheduled';

export type AutoMixVisualHostEvent =
  | {
      kind: 'arm';
      outgoingVideoId: string;
      incomingVideoId: string;
      overlapStartSec: number;
      overlapEndSec: number;
    }
  | { kind: 'start'; audioSec: number; overlapEndSec: number }
  | { kind: 'swap'; audioSec: number; overlapEndSec: number }
  | { kind: 'advance'; audioSec: number; overlapEndSec: number }
  | { kind: 'complete' }
  | { kind: 'cancel' };

type LyricCheck = 'waiting' | 'synced' | 'unavailable' | 'not-checked';
export interface LoopMixStatus {
  phase: 'waiting' | 'lyrics' | 'preparing' | 'ready' | 'unavailable';
  reason: string | null;
  lyrics: { out: LyricCheck; in: LyricCheck };
}

export interface QueuedTrack {
  videoId: string;
  title: string;
  artist: string;
  album?: string;
  musicVideo?: boolean;
  durationSec?: number | null;
}

/** What the player gives the mix loop: its decks and its queue. */
export interface AutomixHost {
  ctx: AudioContext;
  /** The deck in front (the one the app shows and controls). */
  front(): Deck;
  back(): Deck;
  /** The track in front, if one is playing. */
  current(): QueuedTrack | null;
  /** What the queue plays next on its own (repeat and AutoPlay applied), or null at the end. */
  next(): QueuedTrack | null;
  /** Loads [videoId] onto the back deck, paused. Resolves false if it can't play. */
  loadBack(videoId: string): Promise<boolean>;
  /** The blend's midpoint: the incoming track becomes the one playing, as far as the app knows. */
  handoff(): void;
  /** The blend is over: the old deck can let go of its track. */
  finished(): void;
  /** The saved manual fade, used only when analysis cannot support a smart mix. */
  fallbackSeconds?(): number;
  /** BitChord: the two stretch decks the loop mix plays on (built on first use). */
  loopDecks(): Promise<[LoopDeck, LoopDeck]>;
  /**
   * BitChord: where [videoId] is sung, from its synced lyrics; null when it
   * has none. The loop mix never loops a sung word, and these are its truest
   * answer (the vocal mask is the fallback).
   */
  sungSpans(videoId: string): Promise<SungSpans | null>;
  /**
   * BitChord: while a loop mix runs, the elements are paused and started by
   * the mix, not the user; the player must not read that as a pause or an end.
   */
  hold(on: boolean): void;
  /** BitChord v1.10: optional artwork-dissolve lifecycle hook driven by the mix clock. */
  onVisualEvent?: (event: AutoMixVisualHostEvent) => void;
  /** Optional predicate gating 1 Hz startsInSec countdown broadcasts to when stats/overview are visible. */
  shouldPublishCountdown?: () => boolean;
}

export interface AutoDJSnapshot {
  overview?: {
    outgoing: AutomixOverviewDeck;
    incoming: AutomixOverviewDeck;
    envelope?: ReturnType<typeof overviewEnvelope>;
  } | null;
  state: AutoDJState;
  currentKey: string | null;
  nextKey: string | null;
  nextLoaded: boolean;
  candidates: Candidate[];
  /** AudioContext time of the next blend start, when scheduled. */
  transitionAt: number | null;
  /** Planned output duration, available before scheduling once both tracks are analysed. */
  transitionDuration: number | null;
  plan: TransitionPlan | null;
  /**
   * The stretch of the playing (outgoing) track the next blend covers, in its
   * own seconds: planned while it is ahead, the real one once scheduled. For
   * the seek bar's highlight, as on the phone.
   */
  window: MixWindow | null;
  /** Seconds until the blend starts (negative once it has), when scheduled. */
  startsInSec: number | null;
  /** The outgoing track's beat at the rate it plays, for a pulse in time with the blend; null without a grid. */
  beatSec: number | null;
  /** BitChord: the loop mix planned or running, for stats for nerds. */
  loop: LoopMixPlan | null;
  loopStatus?: LoopMixStatus | null;
  loopStage?: 'waiting' | 'looping' | 'letting go' | null;
  transitionDetail?: Pick<
    MobilePlan,
    'style' | 'rate' | 'reason' | 'vocalOverlap' | 'blocked' | 'guard'
  > | null;
}

export interface AutomixOverviewDeck {
  videoId: string;
  title: string;
  artist: string;
  bpm: number | null;
  durationSec: number | null;
  cue: [number, number] | null;
  energy: number[];
  waveform?: TrackAnalysis['waveform'];
  key?: string | null;
  /** Loop repetitions within the transition window; absent for a straight blend. */
  repeats?: number;
  analyzing: boolean;
}

export interface MixWindow {
  videoId: string;
  startSec: number;
  endSec: number;
}

const PRELOAD_WINDOW_SEC = 60;
/** BitChord: the loop mix is prepared (bars chosen, decks loaded) from this far before the end. */
const LOOP_PREPARE_SEC = OUT_SEARCH_SEC + 40;
/** BitChord: the outgoing loop starts at least this far ahead of the playhead when it's planned. */
const LOOP_SETUP_SEC = 15;
const SCHEDULE_WINDOW_SEC = 12;
const EMERGENCY_REMAINING_SEC = 10;

/**
 * The auto-mix loop: preload the queue's next track into the idle deck as
 * the mix-out point approaches, schedule the blend, flip decks, repeat. All
 * timing decisions read the active deck's timeline; the tick only decides,
 * the Web Audio clock executes.
 */
export class AutoDJ {
  transitionBars = 16;

  private state: AutoDJState = 'idle';
  private history: string[] = [];
  private currentKey: string | null = null;
  private nextKey: string | null = null;
  private nextLoadedKey: string | null = null;
  private candidates: Candidate[] = [];
  private plan: TransitionPlan | null = null;
  private blend: { from: Deck; to: Deck; handedOff: boolean } | null = null;
  /** The deck a finished blend left gliding back to rate 1. */
  private settling: Deck | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private handoffTimer: ReturnType<typeof setTimeout> | null = null;
  private visualStarted = false;
  private ticking = false;
  private loadToken = 0;
  private window: MixWindow | null = null;
  /** Both songs of the coming mix are analysed (the seek bar shows nothing until they are). */
  private bothAnalyzed = false;
  /** BitChord: the loop mix for the coming pair, once its bars are chosen and loaded on the decks. */
  private loopPlan: LoopMixPlan | null = null;
  private loopPreparing: string | null = null;
  private loopTimes: LoopMixTimes | null = null;
  private loopDecks: [LoopDeck, LoopDeck] | null = null;
  private loopStatus: LoopMixStatus | null = null;
  private transitionDetail: AutoDJSnapshot['transitionDetail'] = null;
  private mobilePreview: MobilePlan | null = null;
  private beatSec: number | null = null;
  private lastPushKey = '';

  constructor(
    private host: AutomixHost,
    private onUpdate: (snap: AutoDJSnapshot) => void = () => {},
    private onTransition?: (
      from: TrackAnalysis,
      to: TrackAnalysis,
      plan: TransitionPlan,
      bars: number,
    ) => void,
  ) {}

  get snapshot(): AutoDJSnapshot {
    const startsAt =
      this.plan?.t0 ??
      (this.window
        ? this.host.front().timeline.ctxTimeAt(this.window.startSec, this.host.ctx.currentTime)
        : null);
    const deckOverview = (key: string, incoming: boolean): AutomixOverviewDeck => {
      const analysis = analyzer.get(key);
      const queued = incoming ? this.host.next() : this.host.current();
      const loop = incoming ? this.loopPlan?.in : this.loopPlan?.out;
      const cueStart = incoming ? this.plan?.mixInTrackTime : this.plan?.mixOutTrackTime;
      const preview = this.mobilePreview;
      const cue: [number, number] | null =
        loop?.loop ??
        (cueStart !== undefined && this.plan
          ? [
              cueStart,
              this.plan.mobile
                ? incoming
                  ? this.plan.mobile.cue +
                    (this.plan.mobile.end - this.plan.mobile.start) * this.plan.mobile.rate
                  : this.plan.mobile.end
                : cueStart +
                  this.plan.durationSec *
                    (incoming
                      ? this.plan.rate
                      : (this.blend?.from ?? this.host.front()).timeline.rateAt(
                          this.host.ctx.currentTime,
                        ) || 1),
            ]
          : preview && incoming
            ? [preview.cue, preview.cue + (preview.end - preview.start) * preview.rate]
            : !incoming && this.window
              ? [this.window.startSec, this.window.endSec]
              : null);
      return {
        videoId: key,
        title: analysis?.tags.title || (queued?.videoId === key ? queued.title : ''),
        artist: analysis?.tags.artist || (queued?.videoId === key ? queued.artist : ''),
        bpm: loop?.bpm ?? (analysis ? (incoming ? analysis.bpm : asOutgoing(analysis).bpm) : null),
        durationSec: analysis?.durationSec ?? null,
        cue,
        energy: analysis?.energyCurve ?? [],
        waveform: analysis?.waveform,
        key: analysis?.camelot ? `${analysis.camelot.num}${analysis.camelot.letter}` : null,
        repeats:
          loop && this.loopPlan
            ? (this.loopPlan.totalBars / loop.bars) * (incoming ? this.loopPlan.fold : 1)
            : undefined,
        analyzing: !analysis && !this.transitionDetail?.blocked,
      };
    };
    return {
      overview:
        this.currentKey && this.nextKey && this.host.current()
          ? {
              outgoing: deckOverview(this.currentKey, false),
              incoming: deckOverview(this.nextKey, true),
              envelope: overviewEnvelope(
                this.plan,
                this.mobilePreview,
                this.loopPlan,
                this.loopTimes,
                this.plan?.durationSec ??
                  (this.window
                    ? (this.window.endSec - this.window.startSec) /
                      (this.host.front().timeline.rateAt(this.host.ctx.currentTime) || 1)
                    : null),
                this.beatSec,
              ),
            }
          : null,
      state: this.state,
      currentKey: this.currentKey,
      nextKey: this.nextKey,
      nextLoaded: this.nextKey !== null && this.nextLoadedKey === this.nextKey,
      candidates: this.candidates.slice(0, 8),
      transitionAt: this.plan?.t0 ?? null,
      transitionDuration:
        this.plan?.durationSec ??
        (this.window
          ? (this.window.endSec - this.window.startSec) /
            (this.host.front().timeline.rateAt(this.host.ctx.currentTime) || 1)
          : null),
      plan: this.plan,
      window: this.window,
      startsInSec: startsAt === null ? null : startsAt - this.host.ctx.currentTime,
      beatSec: this.beatSec,
      loop: this.loopPlan,
      loopStatus:
        useAutomixSettings.getState().mixingStyle !== 'loops' || !this.nextKey
          ? null
          : this.loopStatus
            ? { ...this.loopStatus, lyrics: { ...this.loopStatus.lyrics } }
            : {
                phase: 'waiting',
                reason: this.bothAnalyzed ? 'Waiting for loop search' : 'Waiting on analysis',
                lyrics: { out: 'waiting', in: 'waiting' },
              },
      loopStage: this.loopTimes
        ? this.host.ctx.currentTime < this.loopTimes.t0
          ? 'waiting'
          : this.host.ctx.currentTime < this.loopTimes.releaseAt
            ? 'looping'
            : 'letting go'
        : null,
      transitionDetail: this.transitionDetail,
    };
  }

  /**
   * Where [videoId] is right now in its own seconds while a loop mix plays it
   * from a deck (looping, at the ramped tempo); null when its element is
   * what's playing it. The lyrics, the seek bar and a cancelled mix read this.
   */
  mixPlayhead(videoId: string): number | null {
    const plan = this.loopPlan;
    const times = this.loopTimes;
    if (!plan || !times) return null;
    const side = videoId === plan.out.key ? 'out' : videoId === plan.in.key ? 'in' : null;
    return side ? mixPositionAt(plan, times, side, this.host.ctx.currentTime) : null;
  }

  /**
   * The running mix's beat, for the seek bar's pulse: [phase] 0 on the beat,
   * rising to 1; null phase when the tempo isn't known. Null between mixes.
   */
  mixBeat(): { phase: number | null } | null {
    if (this.state !== 'scheduled' || !this.plan) return null;
    const now = this.host.ctx.currentTime;
    if (this.loopTimes) {
      const phase = mixBeatPhaseAt(this.loopTimes, now);
      return phase === null ? null : { phase };
    }
    const { t0, durationSec } = this.plan;
    if (now < t0 || now > t0 + durationSec) return null;
    const beat = this.beatSec;
    if (!beat) return { phase: null };
    const x = (now - t0) / beat;
    return { phase: x - Math.floor(x) };
  }

  /** True while a loop mix runs: both elements are held paused and the decks carry the sound. */
  get loopMixing(): boolean {
    return this.state === 'scheduled' && this.loopTimes !== null;
  }

  /** True between scheduling a blend and its handoff: the back deck carries the next track. */
  get mixing(): boolean {
    return this.state === 'scheduled';
  }

  start(): void {
    if (this.state === 'idle') this.state = 'playing';
    this.timer ??= setInterval(() => void this.tick(), 1000);
    void this.tick();
  }

  /** Pauses or resumes periodic mix polling without dropping active mix state. */
  setPolling(active: boolean): void {
    if (active) {
      if (this.state === 'idle') this.state = 'playing';
      if (!this.timer) {
        this.timer = setInterval(() => void this.tick(), 1000);
        void this.tick();
      }
    } else if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  stop(): void {
    this.clearHandoffTimer();
    this.visualStarted = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.cancel();
    this.state = 'idle';
    this.lastPushKey = '';
    this.syncProtectedKeys();
    this.push(true);
  }

  private syncProtectedKeys(): void {
    analyzer.setProtectedKeys?.(
      this.state === 'idle' ? [] : [this.currentKey, this.nextKey],
    );
  }

  private clearHandoffTimer(): void {
    if (this.handoffTimer) {
      clearTimeout(this.handoffTimer);
      this.handoffTimer = null;
    }
  }

  private scheduleHandoffWake(handoffAt: number): void {
    this.clearHandoffTimer();
    const delayMs = (handoffAt - this.host.ctx.currentTime) * 1000 + 15;
    if (!Number.isFinite(delayMs) || delayMs <= 0) return;
    this.handoffTimer = setTimeout(() => {
      this.handoffTimer = null;
      if (this.state === 'scheduled') void this.tick();
    }, delayMs);
  }

  private unloadLoopDecks(): void {
    if (!this.loopDecks) return;
    for (const deck of this.loopDecks) {
      if (typeof deck?.unload === 'function') deck.unload();
      else deck?.stop?.();
    }
  }

  /**
   * The user took over (pause, seek, another track): drop the blend and the
   * preloaded deck. The deck in front plays on, at full volume and rate 1
   * once the glide is gone.
   */
  cancel(): void {
    this.clearHandoffTimer();
    this.visualStarted = false;
    this.loadToken++;
    if (this.loopTimes && this.blend && this.loopDecks) {
      // Settle onto the song that's ahead in the mix, where its deck is now.
      const onIncoming = this.blend.handedOff;
      const keep = onIncoming ? this.blend.to : this.blend.from;
      const drop = onIncoming ? this.blend.from : this.blend.to;
      // where the song really is in the mix (the deck's own report lags and starts stale)
      const at =
        this.mixPlayhead((onIncoming ? this.loopPlan?.in.key : this.loopPlan?.out.key) ?? '') ??
        (onIncoming ? this.loopTimes.elementTrackTime : this.loopPlan?.out.loop[0]) ??
        keep.audio.currentTime;
      this.unloadLoopDecks();
      drop.cancel();
      keep.cancel();
      keep.audio.currentTime = at;
      void keep.audio.play().catch(() => {});
      this.loopTimes = null;
      this.blend = null;
      this.host.hold(false);
    } else {
      // Also drop any preloaded loop buffers prepared before the blend started.
      this.unloadLoopDecks();
    }
    this.loopPlan = null;
    this.loopPreparing = null;
    this.loopStatus = null;
    this.transitionDetail = null;
    this.mobilePreview = null;
    if (this.blend) {
      const drop = this.blend.handedOff ? this.blend.from : this.blend.to;
      this.blend.from.cancel();
      this.blend.to.cancel();
      // Cancelling automation must not leave the discarded element audible.
      drop.audio.pause();
    }
    this.settling?.cancel();
    this.settling = null;
    this.window = null;
    this.blend = null;
    this.plan = null;
    this.nextKey = null;
    this.nextLoadedKey = null;
    this.candidates = [];
    this.syncProtectedKeys();

    if (this.state === 'scheduled') this.state = 'playing';
    this.host.onVisualEvent?.({ kind: 'cancel' });
    this.push();
  }

  /** The outgoing track ran out before the midpoint (a stalled stream): hand over now. */
  forceHandoff(): boolean {
    if (!this.blend || this.blend.handedOff) return false;
    if (this.plan) {
      const now = this.host.ctx.currentTime;
      const endSec = this.plan.t0 + this.plan.durationSec;
      if (!this.visualStarted) {
        this.visualStarted = true;
        this.host.onVisualEvent?.({ kind: 'start', audioSec: now, overlapEndSec: endSec });
      }
      this.host.onVisualEvent?.({ kind: 'swap', audioSec: now, overlapEndSec: endSec });
    }
    this.blend.handedOff = true;
    this.host.handoff();
    return true;
  }

  private currentAnalysis(): TrackAnalysis | null {
    return this.currentKey ? analyzer.get(this.currentKey) : null;
  }

  private async tick(): Promise<void> {
    if (this.ticking || this.state === 'idle') return;
    this.ticking = true;
    try {
      const now = this.host.ctx.currentTime;

      if (this.state === 'scheduled' && this.plan && this.blend) {
        const handoffAt =
          this.loopTimes?.handoffAt ??
          this.plan.handoffAt ??
          this.plan.t0 + this.plan.durationSec / 2;
        const endSec = this.plan.t0 + this.plan.durationSec;
        if (this.loopTimes && this.loopDecks) {
          this.loopDecks[0].normalization.gain.setTargetAtTime(
            this.blend.from.normalization.gain.value,
            now,
            0.03,
          );
          this.loopDecks[1].normalization.gain.setTargetAtTime(
            this.blend.to.normalization.gain.value,
            now,
            0.03,
          );
        }
        if (!this.visualStarted && now >= this.plan.t0) {
          this.visualStarted = true;
          this.host.onVisualEvent?.({ kind: 'start', audioSec: now, overlapEndSec: endSec });
        }
        if (!this.blend.handedOff && now >= handoffAt) {
          if (!this.visualStarted) {
            this.visualStarted = true;
            this.host.onVisualEvent?.({ kind: 'start', audioSec: now, overlapEndSec: endSec });
          }
          this.blend.handedOff = true;
          this.host.onVisualEvent?.({ kind: 'swap', audioSec: now, overlapEndSec: endSec });
          this.host.handoff();
        } else if (this.visualStarted) {
          this.host.onVisualEvent?.({ kind: 'advance', audioSec: now, overlapEndSec: endSec });
        }
        if (now > endSec + 0.3) this.completeTransition();
        this.push();
        return;
      }

      const playing = this.host.current();
      const front = this.host.front();
      if (!playing || !front.isPlaying) return;
      if (playing.videoId !== this.currentKey) {
        // A new track in front that this loop didn't mix in (a tap, a skip).
        this.currentKey = playing.videoId;
        this.nextKey = null;
        this.nextLoadedKey = null;

        this.candidates = [];
        this.window = null;
        this.beatSec = null;
        this.loopPlan = null;
        this.loopStatus = null;
        this.loopPreparing = null;
        this.transitionDetail = null;
        this.mobilePreview = null;
        this.syncProtectedKeys();
      }
      front.anchor();

      const mobileStyle = useAutomixSettings.getState().mixingStyle === 'mobile';
      const playingGuard = guardInput(playing, front.durationSec, analyzer.get(playing.videoId));

      const queued = this.host.next();
      if (!queued) {
        this.nextKey = null;
        this.window = null;
        this.beatSec = null;
        this.loopPlan = null;
        this.loopPreparing = null;
        this.loopStatus = null;
        this.mobilePreview = null;
        this.syncProtectedKeys();
        const guard = mobileStyle ? matchContentGuard(playingGuard) : null;
        if (guard) {
          this.bothAnalyzed = false;
          this.transitionDetail = contentGuardDetail(guard);
        } else {
          this.transitionDetail = null;
          analyzer.request(playing.videoId, tags(playing), true);
        }
        this.push();
        return;
      }
      if (queued.videoId !== this.nextKey) {
        this.nextKey = queued.videoId;
        this.nextLoadedKey = null;
        this.loopPlan = null;
        this.loopPreparing = null;
        this.loopStatus = null;
        this.transitionDetail = null;
        this.mobilePreview = null;
        this.loadToken++;
        this.syncProtectedKeys();
      }
      const pairGuard = mobileStyle
        ? matchContentGuard(playingGuard, guardInput(queued, 0, analyzer.get(queued.videoId)))
        : null;
      if (pairGuard) {
        this.bothAnalyzed = false;
        this.window = null;
        this.beatSec = null;
        this.loopPlan = null;
        this.loopPreparing = null;
        this.loopStatus = null;
        this.mobilePreview = null;
        this.transitionDetail = contentGuardDetail(pairGuard);
        this.push();
        return;
      }
      analyzer.request(queued.videoId, tags(queued), true);
      // and the playing track ahead of it, if it's still waiting: its mix-out comes first
      analyzer.request(playing.videoId, tags(playing), true);

      // BitChord, as the phone: only with both songs analysed is there a mix
      // to plan. Until then nothing is drawn on the seek bar, and if they
      // aren't ready in time the song plays to its end and crossfades there
      // (a stub has no grid and no outro, so AutoMix's fallback lands at the
      // last 12 s) rather than cutting away mid-song.
      this.bothAnalyzed = this.currentAnalysis() !== null && analyzer.get(queued.videoId) !== null;
      const cur = asOutgoing(
        this.bothAnalyzed ? this.currentAnalysis()! : stubAnalysis(playing, front.durationSec),
      );
      if (
        useAutomixSettings.getState().mixingStyle === 'loops' &&
        this.bothAnalyzed &&
        !this.loopPlan &&
        this.trackRemaining() < LOOP_PREPARE_SEC
      ) {
        void this.prepareLoopMix(cur, analyzer.get(queued.videoId)!);
      }
      const remaining = this.timeToMixOut(cur);
      if (!this.bothAnalyzed) this.window = null;

      if (this.nextKey && this.nextLoadedKey !== this.nextKey && remaining < PRELOAD_WINDOW_SEC) {
        await this.loadNext(this.nextKey);
      }

      const ready = this.nextKey !== null && this.nextLoadedKey === this.nextKey;
      if (ready && remaining < SCHEDULE_WINDOW_SEC && this.loopPlan) {
        await this.scheduleLoop(cur);
      } else if (ready && remaining < SCHEDULE_WINDOW_SEC) {
        this.scheduleBlend(cur, false);
      } else if (ready && this.trackRemaining() < EMERGENCY_REMAINING_SEC) {
        this.scheduleBlend(cur, true);
      }
      this.push();
    } finally {
      this.ticking = false;
    }
  }

  /** Output seconds until the natural blend start on the active deck. */
  private timeToMixOut(cur: TrackAnalysis): number {
    const front = this.host.front();
    const now = this.host.ctx.currentTime;
    const pos = front.expectedTrackTime ?? 0;
    if (useAutomixSettings.getState().mixingStyle === 'mobile') {
      if (this.loopPlan) {
        this.unloadLoopDecks();
      }
      this.loopPlan = null;
      this.loopPreparing = null;
      this.loopStatus = null;
      const queued = this.host.next();
      if (!queued) return Infinity;
      const next =
        analyzer.get(queued.videoId) ?? stubAnalysis(queued, this.host.back().durationSec || 300);
      const plan = planMobileTransition(cur, next, pos, this.host.fallbackSeconds?.() ?? 6);
      this.mobilePreview = this.bothAnalyzed && !plan.blocked ? plan : null;
      this.transitionDetail = this.bothAnalyzed ? plan : null;
      if (plan.blocked) {
        this.window = null;
        this.beatSec = null;
        return Infinity;
      }
      this.window = this.bothAnalyzed
        ? { videoId: cur.fileKey, startSec: plan.start, endSec: plan.end }
        : null;
      const rate = front.timeline.rateAt(now) || 1;
      this.beatSec = plan.beat ? plan.beat / rate : null;
      return Math.max(0, (plan.start - pos) / rate);
    }
    this.transitionDetail = null;
    this.mobilePreview = null;
    if (this.loopPlan && this.loopPlan.out.loop[0] > pos + 1) {
      // the loop mix starts where the outgoing loop does; that's the stretch the seek bar shows
      const [start, end] = this.loopPlan.out.loop;
      this.window = { videoId: cur.fileKey, startSec: start, endSec: end };
      this.beatSec = this.loopPlan.out.beatSec;
      const t0 = front.timeline.ctxTimeAt(start, now);
      return t0 === null ? 0 : Math.max(0, t0 - now);
    }
    if (this.loopPlan) {
      this.unloadLoopDecks();
      this.loopPlan = null; // the playhead went past it
      this.loopStatus = null;
    }
    const grid = gridOf(cur);
    if (!grid || cur.gridConfidence < MIN_GRID_CONFIDENCE) {
      const target = (cur.outroStartSec ?? cur.durationSec) - 12;
      this.window = {
        videoId: cur.fileKey,
        startSec: Math.max(0, target),
        endSec: Math.max(0, target) + 12,
      };
      this.beatSec = null;
      return Math.max(0, target - pos);
    }
    this.mobilePreview = null;
    const outRate = front.timeline.rateAt(now) || 1;
    const effBpm = grid.bpm * outRate;
    const next = this.nextKey ? analyzer.get(this.nextKey) : null;
    // the same length the scheduler will choose for this pair (a filter mix runs longer than a weak-grid blend)
    const bars = plannedBars(this.transitionBars, cur, next ?? null, outRate);
    const blendOutputSec = bars * 4 * (60 / effBpm);
    const blendInputSec = blendOutputSec * outRate;
    let mixOut = phraseAtOrBefore(grid, (cur.outroStartSec ?? cur.durationSec) - blendInputSec);
    mixOut = Math.min(
      mixOut,
      phraseAtOrBefore(grid, cur.durationSec - blendInputSec - grid.barSec),
    );
    this.window = { videoId: cur.fileKey, startSec: mixOut, endSec: mixOut + blendInputSec };
    this.beatSec = grid.beatSec / outRate;
    const t0 = front.timeline.ctxTimeAt(mixOut, now);
    return t0 === null ? 0 : Math.max(0, t0 - now);
  }

  private trackRemaining(): number {
    const front = this.host.front();
    const pos = front.expectedTrackTime ?? 0;
    return front.durationSec - pos;
  }

  private async loadNext(videoId: string): Promise<void> {
    const token = ++this.loadToken;
    const ok = await this.host.loadBack(videoId);
    if (token !== this.loadToken) return; // superseded by cancel() or a newer load
    if (ok) this.nextLoadedKey = videoId;
    else this.nextKey = null;
  }

  private scheduleBlend(cur: TrackAnalysis, forceNow: boolean): void {
    const queued = this.host.next();
    if (!this.nextKey || queued?.videoId !== this.nextKey) return;
    const from = this.host.front();
    const to = this.host.back();
    const next =
      (this.bothAnalyzed ? analyzer.get(this.nextKey) : null) ??
      stubAnalysis(queued, to.durationSec);
    // The outgoing deck runs free (only its scheduled stop applies); the incoming one follows it.
    if (useAutomixSettings.getState().mixingStyle === 'loops') to.lock(from);
    to.setVolume(1);
    to.eq.reset();
    if (useAutomixSettings.getState().mixingStyle === 'mobile') {
      const mobile = planMobileTransition(
        cur,
        next,
        from.expectedTrackTime ?? 0,
        this.host.fallbackSeconds?.() ?? 6,
      );
      if (mobile.blocked) return;
      this.plan = scheduleMobileTransition(from, to, mobile, forceNow);
    } else
      this.plan = scheduleTransition({
        from,
        to,
        fromAnalysis: cur,
        toAnalysis: next,
        bars: this.transitionBars,
        forceNow,
      });
    this.blend = { from, to, handedOff: false };
    // A late lyric/decode result must not turn an already scheduled fallback into a loop in the stats.
    if (this.loopStatus && this.loopStatus.phase !== 'unavailable' && !this.loopPlan) {
      this.loopStatus.phase = 'unavailable';
      this.loopStatus.reason = 'Loop search was not ready before the transition';
      for (const side of ['out', 'in'] as const)
        if (this.loopStatus.lyrics[side] === 'waiting')
          this.loopStatus.lyrics[side] = 'not-checked';
    }
    this.loopPreparing = null;
    const outRate = from.timeline.rateAt(this.host.ctx.currentTime) || 1;
    this.window = {
      videoId: cur.fileKey,
      startSec: this.plan.mixOutTrackTime,
      endSec: this.plan.mobile?.end ?? this.plan.mixOutTrackTime + this.plan.durationSec * outRate,
    };
    if (!this.bothAnalyzed) this.window = null;
    const grid = this.plan.style === 'crossfade' ? null : gridOf(cur);
    this.beatSec = this.plan.mobile
      ? this.plan.mobile.beat / outRate || null
      : grid
        ? grid.beatSec / outRate
        : null;
    this.visualStarted = false;
    this.state = 'scheduled';
    this.host.onVisualEvent?.({
      kind: 'arm',
      outgoingVideoId: cur.fileKey,
      incomingVideoId: this.nextKey,
      overlapStartSec: this.plan.t0,
      overlapEndSec: this.plan.t0 + this.plan.durationSec,
    });
    this.scheduleHandoffWake(
      this.plan.handoffAt ?? this.plan.t0 + this.plan.durationSec / 2,
    );
    this.onTransition?.(cur, next, this.plan, this.transitionBars);
  }

  /**
   * BitChord: picks the bars to loop and loads both decks, in the background
   * while the song plays. Decodes each song once (from the bytes the analysis
   * kept) and holds only the stretch each deck plays.
   */
  private async prepareLoopMix(cur: TrackAnalysis, next: TrackAnalysis): Promise<void> {
    const key = `${cur.fileKey}>${next.fileKey}`;
    if (this.loopPreparing === key) return;
    this.loopPreparing = key;
    const status: LoopMixStatus = {
      phase: 'preparing',
      reason: null,
      lyrics: { out: 'waiting', in: 'waiting' },
    };
    this.loopStatus = status;
    let loadedDecks = false;
    const stillWanted = () =>
      this.state === 'playing' &&
      useAutomixSettings.getState().mixingStyle === 'loops' &&
      this.loopStatus === status &&
      this.loopPreparing === key &&
      this.currentKey === cur.fileKey &&
      this.nextKey === next.fileKey;
    const refuse = (reason: string) => {
      if (!stillWanted()) return;
      status.phase = 'unavailable';
      status.reason = reason;
      for (const side of ['out', 'in'] as const)
        if (status.lyrics[side] === 'waiting') status.lyrics[side] = 'not-checked';
      this.push();
    };
    this.push();
    try {
      const outGrid = asOutgoing(cur);
      if (
        outGrid.gridConfidence < MIN_GRID_CONFIDENCE ||
        next.gridConfidence < MIN_GRID_CONFIDENCE
      ) {
        refuse('Weak beat grid');
        return;
      }
      if (cur.musicVideo || next.musicVideo) {
        refuse('A music video');
        return;
      }
      this.loopDecks ??= await this.host.loopDecks();
      if (!stillWanted()) return;
      const ctx = this.host.ctx;
      status.phase = 'lyrics';
      this.push();
      const lyrics = async (id: string, side: 'out' | 'in') => {
        const spans = await this.host.sungSpans(id).catch(() => null);
        if (stillWanted()) {
          status.lyrics[side] = spans === null ? 'unavailable' : 'synced';
          if (status.lyrics.out !== 'waiting' && status.lyrics.in !== 'waiting')
            status.phase = 'preparing';
          this.push();
        }
        return spans;
      };
      const [outBytes, inBytes, outSung, inSung] = await Promise.all([
        analyzer.audioBytes(cur.fileKey),
        analyzer.audioBytes(next.fileKey),
        lyrics(cur.fileKey, 'out'),
        lyrics(next.fileKey, 'in'),
      ]);
      if (!stillWanted()) return;
      // Retain only the deck regions, releasing each full decode before starting the next.
      const outBuffer = await decodeLoopRegion(
        ctx,
        outBytes,
        Math.max(0, cur.durationSec - OUT_REGION_SEC),
        cur.durationSec,
        stillWanted,
      );
      if (!outBuffer || !stillWanted()) return;
      const inBuffer = await decodeLoopRegion(
        ctx,
        inBytes,
        0,
        Math.min(next.durationSec, IN_REGION_SEC),
        stillWanted,
      );
      if (!inBuffer || !stillWanted()) return;
      const pos = this.host.front().expectedTrackTime ?? 0;
      const report: LoopMixReport = { reason: null };
      const plan = planLoopMix(
        outGrid,
        outBuffer,
        next,
        inBuffer,
        pos + LOOP_SETUP_SEC,
        {
          out: outSung,
          in: inSung,
        },
        report,
      );
      if (!plan) {
        refuse(report.reason ?? 'No instrumental loops');
        return;
      }
      const [outDeck, inDeck] = this.loopDecks;
      loadedDecks = true;
      await outDeck.loadRegion(cur.fileKey, outBuffer);
      if (!stillWanted()) return;
      await inDeck.loadRegion(next.fileKey, inBuffer);
      if (!stillWanted()) return;
      this.loopPlan = plan;
      status.phase = 'ready';
      this.push();
    } catch (error) {
      refuse('Loop audio or renderer could not be prepared');
      console.warn('automix: loop mix not prepared', error);
    } finally {
      if (loadedDecks && !this.loopPlan) this.unloadLoopDecks();
      if (this.loopStatus === status && !this.loopPlan) this.loopPreparing = null;
    }
  }

  /** BitChord: puts the loop mix on the clock: the outgoing element hands over at its loop start. */
  private async scheduleLoop(cur: TrackAnalysis): Promise<void> {
    const plan = this.loopPlan!;
    const queued = this.host.next();
    if (!this.loopDecks || queued?.videoId !== plan.in.key || cur.fileKey !== plan.out.key) {
      this.unloadLoopDecks();
      this.loopPlan = null;
      return;
    }
    const from = this.host.front();
    const to = this.host.back();
    await from.anchorPrecise();
    const now = this.host.ctx.currentTime;
    const t0 = from.timeline.ctxTimeAt(plan.out.loop[0], now);
    if (t0 === null || t0 - now < 1) {
      this.unloadLoopDecks();
      this.loopPlan = null;
      return;
    }
    const [outDeck, inDeck] = this.loopDecks;
    outDeck.normalization.gain.setValueAtTime(from.normalization.gain.value, now);
    inDeck.normalization.gain.setValueAtTime(to.normalization.gain.value, now);
    const times = scheduleLoopMix(plan, outDeck, inDeck, t0);
    this.host.hold(true);

    // the outgoing element hands its sound to the deck at the loop start, then pauses
    const og = from.gain.gain;
    og.cancelScheduledValues(now);
    og.setValueAtTime(1, t0 - 0.025);
    og.linearRampToValueAtTime(0, t0);
    from.pauseAt(t0 + 0.06);
    // the incoming element starts unheard 1.5 s early, held to the deck's clock, and takes over
    const ig = to.gain.gain;
    ig.cancelScheduledValues(now);
    ig.setValueAtTime(0, now);
    ig.setValueAtTime(0, times.elementAt);
    ig.linearRampToValueAtTime(1, times.elementAt + 0.025);
    to.eq.reset();
    to.playAt({ ctxTime: times.elementAt - 1.5, trackTime: times.elementTrackTime - 1.5, rate: 1 });
    to.lock(null);

    this.loopTimes = times;
    this.plan = {
      t0,
      durationSec: times.elementAt - t0,
      mixInTrackTime: plan.in.loop[0],
      mixOutTrackTime: plan.out.loop[0],
      rate: plan.fold,
      fallback: false,
      style: 'loop',
      reason: null,
    };
    this.blend = { from, to, handedOff: false };
    this.window = { videoId: cur.fileKey, startSec: plan.out.loop[0], endSec: plan.out.loop[1] };
    this.beatSec = plan.out.beatSec;
    this.visualStarted = false;
    this.state = 'scheduled';
    this.host.onVisualEvent?.({
      kind: 'arm',
      outgoingVideoId: cur.fileKey,
      incomingVideoId: plan.in.key,
      overlapStartSec: t0,
      overlapEndSec: times.elementAt,
    });
    this.scheduleHandoffWake(times.handoffAt);
  }

  private completeTransition(): void {
    this.clearHandoffTimer();
    this.visualStarted = false;
    const outgoingKey = this.currentKey;
    const blend = this.blend;
    if (this.loopDecks) {
      this.unloadLoopDecks();
    }
    if (blend && this.loopTimes && this.loopDecks) {
      this.loopTimes = null;
      this.host.hold(false);
    }
    this.loopPlan = null;
    this.loopPreparing = null;
    this.loopStatus = null;
    this.transitionDetail = null;
    this.mobilePreview = null;
    if (blend) {
      if (!blend.handedOff) {
        if (this.plan) {
          const now = this.host.ctx.currentTime;
          this.host.onVisualEvent?.({
            kind: 'swap',
            audioSec: now,
            overlapEndSec: this.plan.t0 + this.plan.durationSec,
          });
        }
        this.host.handoff();
      }
      blend.from.cancel();
      blend.to.unfollow();
      blend.to.bypassFilters?.();
      // the incoming deck keeps its rate glide (posted up to ~24 s ahead); it
      // releases itself once that is played out
      this.settling = blend.to;
      releaseWhenSettled(blend.to, () => this.settling === blend.to);
      this.host.finished();
    }
    this.host.onVisualEvent?.({ kind: 'complete' });
    if (this.currentKey) this.history.unshift(this.currentKey);
    if (this.nextKey) this.history.unshift(this.nextKey);
    this.history.length = Math.min(this.history.length, 50);
    this.currentKey = this.nextKey;
    if (outgoingKey && outgoingKey !== this.currentKey) {
      analyzer.dropAudioBytes?.(outgoingKey);
    }
    this.nextKey = null;
    this.nextLoadedKey = null;
    this.plan = null;
    this.blend = null;
    this.window = null;
    this.candidates = [];

    this.state = 'playing';
    this.syncProtectedKeys();
  }

  /** Forces an immediate snapshot push (e.g. when NerdStats or Overview opens). */
  pushNow(): void {
    this.push(true);
  }

  private snapshotKey(snap: AutoDJSnapshot): string {
    const publishCountdown = this.host.shouldPublishCountdown?.() === true;
    const countdown = publishCountdown
      ? snap.startsInSec === null
        ? null
        : Math.round(snap.startsInSec)
      : null;
    const blending = snap.startsInSec !== null && snap.startsInSec <= 0;
    return [
      snap.state,
      snap.currentKey ?? '',
      snap.nextKey ?? '',
      snap.nextLoaded ? '1' : '0',
      snap.window ? `${snap.window.videoId}:${snap.window.startSec}:${snap.window.endSec}` : '',
      snap.plan ? `${snap.plan.t0}:${snap.plan.durationSec}:${snap.plan.style}:${snap.plan.reason ?? ''}` : '',
      snap.transitionDuration ?? '',
      snap.beatSec ?? '',
      snap.loopStage ?? '',
      blending ? '1' : '0',
      countdown ?? '',
      snap.loopStatus
        ? `${snap.loopStatus.phase}:${snap.loopStatus.reason ?? ''}:${snap.loopStatus.lyrics.out}:${snap.loopStatus.lyrics.in}`
        : '',
      snap.transitionDetail
        ? `${snap.transitionDetail.style}:${snap.transitionDetail.blocked ? '1' : '0'}:${snap.transitionDetail.reason ?? ''}`
        : '',
      snap.overview
        ? `${snap.overview.outgoing.analyzing ? '1' : '0'}:${snap.overview.incoming.analyzing ? '1' : '0'}:${snap.overview.outgoing.bpm ?? ''}:${snap.overview.incoming.bpm ?? ''}`
        : '',
      snap.loop ? `${snap.loop.totalBars}:${snap.loop.fold}` : '',
    ].join('|');
  }

  private push(force = false): void {
    const snap = this.snapshot;
    const key = this.snapshotKey(snap);
    if (!force && key === this.lastPushKey) return;
    this.lastPushKey = key;
    this.onUpdate(snap);
  }
}

function contentGuardDetail(
  guard: ContentGuardMatch,
): NonNullable<AutoDJSnapshot['transitionDetail']> {
  return {
    style: 'crossfade',
    rate: 1,
    reason: guard.reason,
    vocalOverlap: 0,
    blocked: true,
    guard: { out: guard.outgoingType, in: guard.incomingType },
  };
}

function guardInput(
  t: QueuedTrack,
  knownDurationSec: number,
  analysis: TrackAnalysis | null,
): ContentGuardInput {
  return {
    title: t.title || analysis?.tags.title,
    artist: t.artist || analysis?.tags.artist,
    album: t.album ?? analysis?.tags.album,
    musicVideo: t.musicVideo ?? analysis?.musicVideo,
    durationSec:
      knownDurationSec > 0 ? knownDurationSec : (t.durationSec ?? analysis?.durationSec ?? 0),
  };
}

function tags(t: QueuedTrack) {
  return t.album
    ? { title: t.title, artist: t.artist, album: t.album }
    : { title: t.title, artist: t.artist };
}

/** A track with no analysis yet: no grid, so the scheduler takes AutoMix's plain-crossfade fallback. */
function stubAnalysis(t: QueuedTrack, durationSec: number): TrackAnalysis {
  return {
    fileKey: t.videoId,
    path: `youtube:${t.videoId}`,
    tags: tags(t),
    durationSec,
    bpm: null,
    beatIntervalSec: null,
    firstDownbeatSec: null,
    gridConfidence: 0,
    camelot: null,
    keyName: null,
    keyConfidence: 0,
    energy: 0.5,
    energyCurve: [],
    introEndSec: null,
    outroStartSec: null,
    ...(t.musicVideo ? { musicVideo: true } : {}),
    analysisVersion: 0,
  };
}

/** The glide's last step lands at blend end + 24 s; hold the servo until no rate change is left ahead. */
function releaseWhenSettled(deck: Deck, isCurrent: () => boolean) {
  const check = () => {
    if (!isCurrent()) return;
    const now = deck.ctx.currentTime;
    if (Math.abs(deck.timeline.rateAt(now + 60) - deck.timeline.rateAt(now)) < 1e-6) deck.release();
    else setTimeout(check, 1000);
  };
  setTimeout(check, 1000);
}
