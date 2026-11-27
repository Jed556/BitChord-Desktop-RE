import { createStore as create } from 'zustand/vanilla';
import { getAudio, usePlayer } from '@/state/player';

export const SLEEP_TIMER_PRESETS = [15, 30, 45, 60] as const;

interface SleepTimerState {
  deadlineMs: number | null;
  minutes: number | null;
  afterTrack: boolean;
  remainingMs: number | null;
  start: (minutes: number) => void;
  startAfterTrack: () => void;
  cancel: () => void;
}

let intervalId: ReturnType<typeof setInterval> | null = null;

function clearTicker() {
  if (intervalId !== null) {
    clearInterval(intervalId);
    intervalId = null;
  }
}

function pausePlaybackForSleep() {
  const audio = getAudio();
  if (audio && !audio.paused) {
    usePlayer.getState().togglePlay();
  } else if (usePlayer.getState().status === 'playing') {
    usePlayer.getState().togglePlay();
  }
}

export const useSleepTimer = create<SleepTimerState>((set, get) => ({
  deadlineMs: null,
  minutes: null,
  afterTrack: false,
  remainingMs: null,

  start(minutes: number) {
    clearTicker();
    const durationMs = Math.max(1, minutes) * 60_000;
    const deadlineMs = Date.now() + durationMs;
    set({
      deadlineMs,
      minutes,
      afterTrack: false,
      remainingMs: durationMs,
    });
    intervalId = setInterval(() => {
      const { deadlineMs: currentDeadline } = get();
      if (!currentDeadline) {
        clearTicker();
        return;
      }
      const left = currentDeadline - Date.now();
      if (left <= 0) {
        clearTicker();
        set({ deadlineMs: null, minutes: null, afterTrack: false, remainingMs: null });
        pausePlaybackForSleep();
      } else {
        set({ remainingMs: left });
      }
    }, 1000);
  },

  startAfterTrack() {
    clearTicker();
    set({
      deadlineMs: null,
      minutes: null,
      afterTrack: true,
      remainingMs: null,
    });
  },

  cancel() {
    clearTicker();
    set({
      deadlineMs: null,
      minutes: null,
      afterTrack: false,
      remainingMs: null,
    });
  },
}));

/** Called when a track finishes naturally; returns true if sleep timer intercepted and paused playback. */
export function consumeSleepAfterTrack(): boolean {
  const state = useSleepTimer.getState();
  if (!state.afterTrack) return false;
  state.cancel();
  pausePlaybackForSleep();
  return true;
}

export function formatSleepRemaining(remainingMs: number | null, afterTrack: boolean): string | null {
  if (afterTrack) return 'End of track';
  if (remainingMs === null || remainingMs <= 0) return null;
  const totalSec = Math.ceil(remainingMs / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}
