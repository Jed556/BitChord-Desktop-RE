import { useDocumentVisible } from '@/lib/documentVisibility.svelte';
import { effect, observe, state } from '@/lib/reactivity.svelte';
import { useDesktopPreferences } from '@/desktop/preferences';
import { useReducedMotion } from '@/data/spotify/canvas';
import { getAudio, getMixBeat, getPlayhead, usePlayer } from '@/state/player';

export function clock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const s = Math.floor(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// ---- The Automix pulse (the phone's MixPulse, ThinSlider.kt) -------------------------------

/** How long the fill takes to glide out to full width, and back, around a blend. */
const COVER_SEC = 0.7;
/** How long the beat pulse takes to swell in as a blend starts and settle as it ends. */
const PULSE_FADE_SEC = 0.9;
/** Opacity between beats, as a share of the fill's own: low enough to read, never gone. */
const PULSE_REST = 0.1;
/** Share of the remaining phase error corrected each frame; small enough to be invisible. */
const PHASE_PULL = 0.06;
/** Breathing period when the mix's tempo isn't known. */
const BREATH_SEC = 1.8;

/** The FastOutSlowIn-like ease the phone's tweens use, over a linear 0..1. */
const ease = (x: number) => x * x * (3 - 2 * x);
/** A breath on each beat: a raised cosine squared, peaking on the beat. */
const beatShape = (phase: number) => {
  const c = 0.5 + 0.5 * Math.cos(2 * Math.PI * phase);
  return c * c;
};

interface Pulse {
  cover: number;
  depth: number;
  phase: number;
  locked: boolean;
  last: number;
}

/**
 * One frame of the pulse: the fill claims the whole bar while a blend runs
 * (through the outgoing song and the incoming one) and its brightness
 * breathes on the blend's beat. The phase runs free at the beat and only
 * leans toward the mix's clock, so the clock's wobble never shows as a lurch.
 */
function stepPulse(
  p: Pulse,
  now: number,
  beat: { phase: number | null } | null,
  paused: boolean,
  isMixing: boolean = beat !== null,
) {
  const dt = Math.min(0.1, Math.max(0, (now - p.last) / 1000));
  p.last = now;
  p.cover = Math.min(1, Math.max(0, p.cover + (isMixing ? dt : -dt) / COVER_SEC));
  p.depth = Math.min(1, Math.max(0, p.depth + (isMixing && !paused ? dt : -dt) / PULSE_FADE_SEC));
  if (beat?.phase != null) {
    const error = ((((beat.phase - p.phase) % 1) + 1.5) % 1) - 0.5;
    p.phase += p.locked ? error * PHASE_PULL : error;
    p.locked = true;
  } else {
    p.phase += dt / BREATH_SEC;
    if (isMixing) p.locked = false;
  }
  p.phase -= Math.floor(p.phase);
  const cover = ease(p.cover);
  const depth = ease(p.depth);
  const pulsed = PULSE_REST + (1 - PULSE_REST) * beatShape(p.phase);
  return { cover, alpha: 1 + (pulsed - 1) * depth, active: p.cover > 0 || p.depth > 0 };
}

/**
 * A seek line drawn from the media clock every frame while playing, by writing
 * `--progress` on the bar and the times into their spans: no React state, so
 * nothing re-renders. Pressing or dragging on the scrubber seeks on release.
 * Shared by the LCD and the full-screen player.
 */
export function useScrubber(options?: { active?: () => boolean }) {
  const bar = state<HTMLDivElement | null>(null);
  const elapsed = state<HTMLSpanElement | null>(null);
  const remaining = state<HTMLSpanElement | null>(null);
  /** "Mixing", in the quality badge's place while an Automix blend runs (matching mobile). */
  const mixLabel = state<HTMLSpanElement | null>(null);
  /** Quality badge ("Lossless", etc.) that cross-fades out while an Automix blend runs (matching mobile). */
  const qualityLabel = state<HTMLSpanElement | null>(null);
  const pulse = {
    current: { cover: 0, depth: 0, phase: 0, locked: false, last: performance.now() },
  };
  const player = observe(usePlayer),
    prefs = observe(useDesktopPreferences),
    visible = useDocumentVisible();
  const draggingState = state<number | null>(null),
    hovered = state(false);
  const osReducedMotion = useReducedMotion();
  const setDragging = (value: number | null) => (draggingState.current = value);
  const setHovered = (value: boolean) => (hovered.current = value);
  // ThinSlider.kt: stiffness 400, damping ratio 0.5.
  // For mass 1, damping = 2 * ratio * sqrt(stiffness) = 20.
  const trackTransition = () =>
    prefs.current.values.reduceAnimation || osReducedMotion.current
      ? { duration: 0 }
      : { type: 'spring' as const, stiffness: 400, damping: 20, mass: 1 };

  effect(() => {
    const { status, deck, mixing } = player.current;
    const docVisible = visible.current;
    const isActive = options?.active ? options.active() : true;
    const dragging = draggingState.current;
    void status;
    void deck;
    const audio = getAudio();
    const element = bar.current;
    if (!audio || !element) return;
    let frame = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let lastProgress = -1;
    let lastOpacity = '';
    let lastElapsed = '';
    let lastRemaining = '';
    let lastQualityOpacity = '';
    let lastQualityPointer = '';
    let lastMixOpacity = '';

    const clearScheduled = () => {
      if (frame) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };

    const draw = () => {
      const duration = audio.duration;
      // during a loop mix the element is paused under the decks: the mix's own playhead
      const head = getPlayhead();
      const paused = head?.paused ?? audio.paused;
      const time =
        dragging !== null && Number.isFinite(duration)
          ? dragging * duration
          : (head?.sec ?? audio.currentTime);
      const base = Math.min(1, Math.max(0, duration > 0 ? time / duration : 0));
      const beat = dragging === null ? getMixBeat() : null;
      const isMixing = (dragging === null && beat !== null) || mixing;
      const mix = stepPulse(pulse.current, performance.now(), beat, paused, isMixing);
      const progress = base + (1 - base) * mix.cover;
      if (lastProgress < 0 || Math.abs(progress - lastProgress) >= 0.0004 || progress === 0 || progress === 1) {
        lastProgress = progress;
        element.style.setProperty('--progress', String(progress));
      }
      const nextOpacity = mix.active ? String(mix.alpha) : '';
      if (nextOpacity !== lastOpacity) {
        lastOpacity = nextOpacity;
        element.style.opacity = nextOpacity;
      }
      if (elapsed.current) {
        const nextElapsed = clock(time);
        if (nextElapsed !== lastElapsed) {
          lastElapsed = nextElapsed;
          elapsed.current.textContent = nextElapsed;
        }
      }
      if (remaining.current) {
        const nextRemaining = `-${clock((duration || 0) - time)}`;
        if (nextRemaining !== lastRemaining) {
          lastRemaining = nextRemaining;
          remaining.current.textContent = nextRemaining;
        }
      }
      if (qualityLabel.current) {
        const nextQOpacity = mix.active ? String(1 - mix.cover) : '';
        const nextQPointer = mix.active && mix.cover > 0.5 ? 'none' : '';
        if (nextQOpacity !== lastQualityOpacity) {
          lastQualityOpacity = nextQOpacity;
          qualityLabel.current.style.opacity = nextQOpacity;
        }
        if (nextQPointer !== lastQualityPointer) {
          lastQualityPointer = nextQPointer;
          qualityLabel.current.style.pointerEvents = nextQPointer;
        }
      }
      if (mixLabel.current) {
        const nextMixOpacity = mix.active
          ? String(mix.cover * (0.35 + 0.65 * mix.alpha))
          : '0';
        if (nextMixOpacity !== lastMixOpacity) {
          lastMixOpacity = nextMixOpacity;
          mixLabel.current.style.opacity = nextMixOpacity;
        }
      }
      const continuous = dragging !== null || mix.active || Boolean(beat) || mixing;
      const animateNow = !paused || continuous;
      return { animateNow, continuous };
    };

    const scheduleNext = (continuous: boolean, immediateRaf: boolean) => {
      if (continuous || immediateRaf) {
        frame = requestAnimationFrame(onFrame);
      } else {
        timer = setTimeout(() => {
          timer = null;
          frame = requestAnimationFrame(onFrame);
        }, 200);
      }
    };

    const onFrame = () => {
      frame = 0;
      const next = draw();
      if (docVisible && isActive && next.animateNow) {
        scheduleNext(next.continuous, false);
      }
    };

    const initial = draw();
    if (docVisible && isActive && initial.animateNow) {
      scheduleNext(initial.continuous, true);
    }

    const onSeeked = () => {
      clearScheduled();
      const next = draw();
      if (docVisible && isActive && next.animateNow) {
        scheduleNext(next.continuous, true);
      }
    };
    audio.addEventListener('seeked', onSeeked);
    return () => {
      clearScheduled();
      audio.removeEventListener('seeked', onSeeked);
    };
  });

  const fractionAt = (event: PointerEvent) => {
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    return Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
  };

  const handlers = {
    onpointerenter: (e: PointerEvent) => {
      if (e.pointerType !== 'touch') setHovered(true);
    },
    onpointerleave: () => setHovered(false),
    onpointerdown: (e: PointerEvent) => {
      if (!getAudio()) return;
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      setDragging(fractionAt(e));
    },
    onpointermove: (e: PointerEvent) => {
      if (draggingState.current !== null) setDragging(fractionAt(e));
    },
    onpointerup: (e: PointerEvent) => {
      if (draggingState.current === null) return;
      const audio = getAudio();
      if (audio && Number.isFinite(audio.duration))
        usePlayer.getState().seek(fractionAt(e) * audio.duration);
      setDragging(null);
    },
    onpointercancel: () => {
      setDragging(null);
      setHovered(false);
    },
    onlostpointercapture: () => setDragging(null),
  };

  return {
    bar,
    elapsed,
    remaining,
    mixLabel,
    qualityLabel,
    get dragging() {
      return draggingState.current !== null;
    },
    get active() {
      return hovered.current || draggingState.current !== null;
    },
    get trackTransition() {
      return trackTransition();
    },
    handlers,
  };
}
