import { createStore as create } from 'zustand/vanilla';
import { getAudio, usePlayer } from '@/state/player';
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
export const useScrobbling = create<{ config: ScrobbleState | null; problem: string | null }>(() => ({
  config: null,
  problem: null,
}));
export async function refreshScrobbling() {
  useScrobbling.setState({ config: await invoke<ScrobbleState>('desktop_scrobbling') });
}
export async function configureScrobbling(change: Record<string, unknown>) {
  useScrobbling.setState({
    config: await invoke<ScrobbleState>('desktop_scrobble_configure', { change }),
    problem: null,
  });
}
export async function loginLastfm(usernameOrFinish: string | boolean, password?: string) {
  const args =
    typeof usernameOrFinish === 'string'
      ? { username: usernameOrFinish, password: password ?? '' }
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
  if (
    !track ||
    !config?.lastfmConnected ||
    !config.lastfmEnabled ||
    !config.lastfmLove
  ) {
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
  let current: Track | null = null,
    lastTime = 0,
    lastWall = performance.now(),
    heard = 0,
    started = 0,
    sent = false,
    announced = false;
  const report = (track: Track, nowPlaying: boolean) =>
    void invoke('desktop_scrobble', { track, startedAt: started, nowPlaying }).catch((error) =>
      useScrobbling.setState({ problem: String(error) }),
    );
  const sample = () => {
    const state = usePlayer.getState(),
      audio = getAudio(),
      track = state.queue[state.index]?.track,
      wall = performance.now(),
      config = useScrobbling.getState().config;
    if (!config || !audio || !track || state.status !== 'playing') {
      lastWall = wall;
      if (audio) lastTime = audio.currentTime;
      return;
    }
    if (
      current?.videoId !== track.videoId ||
      (sent && audio.currentTime < 2 && lastTime > (track.durationSec ?? Infinity) - 3)
    ) {
      current = track;
      lastTime = audio.currentTime;
      lastWall = wall;
      heard = 0;
      started = Math.floor(Date.now() / 1000);
      sent = false;
      announced = false;
    }
    const advance = audio.currentTime - lastTime;
    if (advance > 0)
      heard += Math.max(0, Math.min((wall - lastWall) / 1000, advance / (audio.playbackRate || 1), 8));
    lastWall = wall;
    lastTime = audio.currentTime;
    const enabled =
      (config.lastfmEnabled && config.lastfmConnected) ||
      (config.listenBrainzEnabled && config.listenBrainzConnected);
    if (!enabled) return;
    if (!announced) {
      announced = true;
      report(track, true);
    }
    if (!sent && heard >= scrobbleThreshold(track.durationSec ?? audio.duration, config)) {
      sent = true;
      report(track, false);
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
