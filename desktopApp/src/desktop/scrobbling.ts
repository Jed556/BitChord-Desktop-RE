import { createStore as create } from 'zustand/vanilla';
import { getAudio, getPlayhead, usePlayer } from '@/state/player';
import type { Track } from '@/data/music/types';
import { invoke } from './api';
export interface ScrobbleState {
  lastfmEnabled: boolean;
  lastfmConnected: boolean;
  lastfmName: string | null;
  lastfmConfigured: boolean;
  lastfmScrobble: boolean;
  nowPlaying: boolean;
  lastfmPrimary: boolean;
  lastfmLove: boolean;
  listenBrainzEnabled: boolean;
  listenBrainzConnected: boolean;
  listenBrainzScrobble: boolean;
  listenBrainzNowPlaying: boolean;
  listenBrainzPrimary: boolean;
  minDuration: number;
  delayPercent: number;
  maxDelay: number;
}
export const useScrobbling = create<{ config: ScrobbleState | null; problem: string | null }>(
  () => ({
    config: null,
    problem: null,
  }),
);
export async function refreshScrobbling() {
  useScrobbling.setState({ config: await invoke<ScrobbleState>('desktop_scrobbling') });
}
export async function configureScrobbling(change: Record<string, unknown>) {
  useScrobbling.setState({
    config: await invoke<ScrobbleState>('desktop_scrobble_configure', { change }),
    problem: null,
  });
}
export async function loginLastfm(
  usernameOrFinish: string | boolean,
  password?: string,
  credentials?: { apiKey: string; apiSecret: string },
) {
  const args =
    typeof usernameOrFinish === 'string'
      ? { username: usernameOrFinish, password: password ?? '', ...credentials }
      : { finish: usernameOrFinish };
  useScrobbling.setState({
    config: await invoke<ScrobbleState>('desktop_scrobble_login', args),
    problem: null,
  });
}
export function syncLastfmLove(
  track: Pick<Track, 'title' | 'artists'> | null | undefined,
  loved: boolean,
) {
  const config = useScrobbling.getState().config;
  if (!track || !config?.lastfmConnected || !config.lastfmEnabled || !config.lastfmLove) {
    return;
  }
  void invoke('desktop_scrobble_love', { track, loved }).catch((error) =>
    useScrobbling.setState({ problem: String(error) }),
  );
}
export function scrobbleThreshold(
  duration: number,
  config: Pick<ScrobbleState, 'minDuration' | 'delayPercent' | 'maxDelay'>,
) {
  return duration > config.minDuration
    ? Math.min((duration * config.delayPercent) / 100, config.maxDelay)
    : Infinity;
}
export function startScrobbling() {
  let disposed = false;
  let entryId: string | null = null,
    transition = -1,
    sampling = false,
    lastTime = 0,
    lastWall = performance.now(),
    heard = 0,
    started = 0,
    sent = false,
    announced = false;
  const report = (track: Track, nowPlaying: boolean) =>
    void invoke('desktop_scrobble', { track, startedAt: started, nowPlaying }).then(
      () => {
        if (!disposed && !nowPlaying && useScrobbling.getState().problem)
          useScrobbling.setState({ problem: null });
      },
      (error) => {
        if (!disposed) useScrobbling.setState({ problem: String(error) });
      },
    );
  const sample = () => {
    const state = usePlayer.getState(),
      audio = getAudio(),
      entry = state.queue[state.index],
      track = entry?.track,
      playhead = getPlayhead(),
      wall = performance.now(),
      config = useScrobbling.getState().config;
    if (!config || !entry || !track || !playhead || playhead.paused || state.status !== 'playing') {
      sampling = false;
      return;
    }
    const position = playhead.sec;
    const loaded = state.nowPlaying?.videoId === track.videoId ? state.nowPlaying : null;
    const duration = track.durationSec || loaded?.durationSec || audio?.duration || 0;
    if (entryId !== entry.entryId || transition !== state.lastTransition.seq) {
      entryId = entry.entryId;
      transition = state.lastTransition.seq;
      sampling = false;
      heard = 0;
      started = Math.floor(Date.now() / 1000);
      sent = false;
      announced = false;
    }
    const advance = position - lastTime;
    if (sampling && advance > 0)
      heard += Math.min((wall - lastWall) / 1000, advance / (audio?.playbackRate || 1));
    sampling = true;
    lastWall = wall;
    lastTime = position;
    const enabled =
      (config.lastfmEnabled && config.lastfmConnected) ||
      (config.listenBrainzEnabled && config.listenBrainzConnected);
    if (!enabled) return;
    const due = !sent && heard >= scrobbleThreshold(duration, config);
    if (announced && !due) return;
    const artists = track.artists.filter((artist) => artist.name.trim());
    if (!artists.length && loaded?.artist.trim()) artists.push({ name: loaded.artist, id: null });
    const title = track.title.trim() || loaded?.title.trim();
    if (!title || !artists.length) return;
    const metadata = {
      ...track,
      title,
      artists,
      durationSec: Number.isFinite(duration) ? duration : null,
    };
    if (!announced) {
      announced = true;
      report(metadata, true);
    }
    if (due) {
      sent = true;
      report(metadata, false);
    }
  };
  let timer: ReturnType<typeof setInterval> | undefined;
  const syncTimer = () => {
    const config = useScrobbling.getState().config;
    const playing = usePlayer.getState().status === 'playing';
    const enabled = Boolean(
      config &&
      ((config.lastfmEnabled && config.lastfmConnected) ||
        (config.listenBrainzEnabled && config.listenBrainzConnected)),
    );
    if (playing && enabled && !timer) {
      timer = setInterval(sample, 1000);
    } else if ((!playing || !enabled) && timer) {
      clearInterval(timer);
      timer = undefined;
    }
  };
  void refreshScrobbling().catch((error) => {
    if (!disposed) useScrobbling.setState({ problem: String(error) });
  });
  const onChange = () => {
    sample();
    syncTimer();
  };
  const off = usePlayer.subscribe(onChange);
  const offConfig = useScrobbling.subscribe(onChange);
  syncTimer();
  return () => {
    disposed = true;
    clearInterval(timer);
    off();
    offConfig();
  };
}
