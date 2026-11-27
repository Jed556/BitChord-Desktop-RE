import { preferences, useDesktopPreferences } from './preferences';
import { getAudio, usePlayer } from '@/state/player';
export interface QuietRange {
  start: number;
  end: number;
}
export function quietRanges(channels: Float32Array[], sampleRate: number): QuietRange[] {
  const length = channels[0]?.length ?? 0;
  const size = Math.max(1, Math.floor(sampleRate * 0.02));
  const ranges: QuietRange[] = [];
  let start: number | null = null;
  for (let pos = 0; pos < length; pos += size) {
    let peak = 0;
    for (const channel of channels)
      for (let i = pos; i < Math.min(length, pos + size); i++) peak = Math.max(peak, Math.abs(channel[i]!));
    const time = pos / sampleRate;
    if (peak < 0.0007) {
      start ??= time;
    } else if (start !== null) {
      if (time - start >= 0.5) ranges.push({ start: start + 0.08, end: Math.max(start, time - 0.08) });
      start = null;
    }
  }
  if (start !== null && length / sampleRate - start >= 0.5)
    ranges.push({ start: start + 0.08, end: Math.max(start, length / sampleRate - 0.08) });
  return ranges;
}
export function startSilenceSkipping() {
  let id: string | null = null,
    controller: AbortController | null = null,
    ranges: QuietRange[] = [],
    interval: ReturnType<typeof setInterval> | null = null;
  const known = new Map<string, QuietRange[]>();

  const checkSilence = () => {
    const state = usePlayer.getState();
    const audio = getAudio();
    if (!preferences().skipSilence || !audio || audio.paused || state.mixing) return;
    const range = ranges.find((r) => audio.currentTime >= r.start && audio.currentTime < r.end - 0.1);
    if (range) state.seek(range.end);
  };

  const syncTimer = () => {
    const state = usePlayer.getState();
    const audio = getAudio();
    const active =
      preferences().skipSilence &&
      ranges.length > 0 &&
      !state.mixing &&
      Boolean(audio && !audio.paused);
    if (active) {
      if (interval === null) interval = setInterval(checkSilence, 80);
    } else if (interval !== null) {
      clearInterval(interval);
      interval = null;
    }
  };

  const update = () => {
    const state = usePlayer.getState();
    const next = state.nowPlaying?.videoId ?? null;
    if (!preferences().skipSilence || !next) {
      controller?.abort();
      id = null;
      ranges = [];
      syncTimer();
      return;
    }
    if (next === id) {
      syncTimer();
      return;
    }
    id = next;
    controller?.abort();
    controller = new AbortController();
    ranges = known.get(next) ?? [];
    syncTimer();
    if (known.has(next)) return;
    const signal = controller.signal;
    void import('@/playback/automix/fetchAudio')
      .then((m) => m.fetchTrackAudio(next, signal))
      .then(async (result) => {
        if (signal.aborted) return;
        const ctx = new OfflineAudioContext(1, 1, 8000);
        const audio = await ctx.decodeAudioData(result.bytes);
        if (signal.aborted) return;
        const answer = quietRanges(
          Array.from({ length: audio.numberOfChannels }, (_, i) => audio.getChannelData(i)),
          audio.sampleRate,
        );
        known.set(next, answer);
        if (known.size > 8) known.delete(known.keys().next().value!);
        if (id === next) {
          ranges = answer;
          syncTimer();
        }
      })
      .catch(() => {});
  };
  const offPlayer = usePlayer.subscribe(update);
  const offPrefs = useDesktopPreferences.subscribe(update);
  update();
  return () => {
    offPlayer();
    offPrefs();
    if (interval !== null) {
      clearInterval(interval);
      interval = null;
    }
    controller?.abort();
  };
}
