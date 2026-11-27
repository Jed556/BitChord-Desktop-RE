import { preferences } from './preferences';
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
    ranges: QuietRange[] = [];
  const known = new Map<string, QuietRange[]>();
  const update = () => {
    const state = usePlayer.getState();
    const next = state.nowPlaying?.videoId ?? null;
    if (!preferences().skipSilence || !next) {
      controller?.abort();
      id = null;
      ranges = [];
      return;
    }
    if (next === id) return;
    id = next;
    controller?.abort();
    controller = new AbortController();
    ranges = known.get(next) ?? [];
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
        if (id === next) ranges = answer;
      })
      .catch(() => {});
  };
  const off = usePlayer.subscribe(update);
  let lastSetting = preferences().skipSilence;
  const interval = setInterval(() => {
    if (lastSetting !== preferences().skipSilence) {
      lastSetting = preferences().skipSilence;
      update();
    }
    const state = usePlayer.getState();
    const audio = getAudio();
    if (!preferences().skipSilence || !audio || audio.paused || state.mixing) return;
    const range = ranges.find((r) => audio.currentTime >= r.start && audio.currentTime < r.end - 0.1);
    if (range) state.seek(range.end);
  }, 80);
  update();
  return () => {
    off();
    clearInterval(interval);
    controller?.abort();
  };
}
