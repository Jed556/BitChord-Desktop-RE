import { createStore as create } from 'zustand/vanilla';
import type { Track } from '@/data/music/types';
import { getAudio, usePlayer } from '@/state/player';
import { readStore, writeStore } from './api';
export interface ListeningEvent {
  id: string;
  track: Track;
  startedAt: number;
  listenedMs: number;
  counted: boolean;
}
interface Statistics {
  events: ListeningEvent[];
  genres: Record<string, string[]>;
}
export const useListeningStats = create<Statistics & { ready: boolean }>(() => ({
  events: [],
  genres: {},
  ready: false,
}));
let startup: Promise<void> | null = null,
  saving = Promise.resolve();
export function initListeningStats() {
  return (startup ??= readStore<Statistics>('statistics')
    .then((data) => {
      useListeningStats.setState({
        events: Array.isArray(data?.events) ? data.events : [],
        genres: data?.genres ?? {},
        ready: true,
      });
    })
    .catch((error) => {
      startup = null;
      throw error;
    }));
}
function persist() {
  const { events, genres } = useListeningStats.getState();
  const task = saving.catch(() => {}).then(() => writeStore('statistics', { events, genres }));
  saving = task;
  return task;
}
export async function saveArtistGenres(artist: string, genres: string[]) {
  useListeningStats.setState((s) => ({ genres: { ...s.genres, [artist]: genres } }));
  await persist();
}
export function aggregateListening(events: ListeningEvent[]) {
  const songs = new Map<string, { track: Track; ms: number; plays: number }>(),
    artists = new Map<string, number>(),
    albums = new Map<string, number>();
  let ms = 0,
    plays = 0;
  for (const event of events) {
    ms += event.listenedMs;
    plays += Number(event.counted);
    const prior = songs.get(event.track.videoId) ?? { track: event.track, ms: 0, plays: 0 };
    prior.ms += event.listenedMs;
    prior.plays += Number(event.counted);
    songs.set(event.track.videoId, prior);
    for (const artist of event.track.artists)
      artists.set(
        artist.name,
        (artists.get(artist.name) ?? 0) + event.listenedMs / Math.max(1, event.track.artists.length),
      );
    const album = event.track.album?.name;
    if (album) albums.set(album, (albums.get(album) ?? 0) + event.listenedMs);
  }
  return {
    ms,
    plays,
    songs: [...songs.values()].sort((a, b) => b.ms - a.ms),
    artists: [...artists].sort((a, b) => b[1] - a[1]),
    albums: [...albums].sort((a, b) => b[1] - a[1]),
  };
}
export function startListeningStatistics() {
  let disposed = false,
    off = () => {},
    eventId: string | null = null,
    lastId: string | null = null,
    lastTime = 0,
    lastClock = performance.now(),
    changed = false,
    ticks = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  const flush = () => {
    if (changed) {
      changed = false;
      void persist().catch(() => {});
    }
  };
  const sample = () => {
    const state = usePlayer.getState(),
      audio = getAudio(),
      track = state.queue[state.index]?.track;
    const now = performance.now();
    if (state.status !== 'playing' || !track || !audio) {
      lastId = null;
      eventId = null;
      lastClock = now;
      flush();
      return;
    }
    if (track.videoId !== lastId) {
      lastId = track.videoId;
      eventId = crypto.randomUUID();
      lastTime = audio.currentTime;
      lastClock = now;
      return;
    }
    const advance = audio.currentTime - lastTime;
    const heard =
      advance > 0 ? Math.min(now - lastClock, (advance / (audio.playbackRate || 1)) * 1000, 8000) : 0;
    lastTime = audio.currentTime;
    lastClock = now;
    if (heard <= 0 || !eventId) return;
    const id = eventId;
    useListeningStats.setState((s) => {
      let event = s.events.find((e) => e.id === id);
      const events = event
        ? [...s.events]
        : [...s.events, { id, track, startedAt: Date.now(), listenedMs: 0, counted: false }];
      const at = event ? events.findIndex((e) => e.id === id) : events.length - 1;
      event = { ...events[at]!, listenedMs: events[at]!.listenedMs + heard };
      event.counted = event.counted || event.listenedMs >= Math.min(30000, (track.durationSec ?? 60) * 500);
      events[at] = event;
      return { events: events.slice(-10000) };
    });
    changed = true;
    if (++ticks % 5 === 0) flush();
  };
  const syncTimer = () => {
    const playing = usePlayer.getState().status === 'playing';
    if (playing && !timer) {
      timer = setInterval(sample, 1000);
    } else if (!playing && timer) {
      clearInterval(timer);
      timer = undefined;
    }
  };
  void initListeningStats()
    .then(() => {
      if (disposed) return;
      off = usePlayer.subscribe((state, before) => {
        if (state.status !== before.status || state.nowPlaying?.videoId !== before.nowPlaying?.videoId) {
          sample();
          syncTimer();
        }
      });
      sample();
      syncTimer();
    })
    .catch(() => {});
  window.addEventListener('pagehide', flush);
  return () => {
    disposed = true;
    off();
    clearInterval(timer);
    flush();
    window.removeEventListener('pagehide', flush);
  };
}
