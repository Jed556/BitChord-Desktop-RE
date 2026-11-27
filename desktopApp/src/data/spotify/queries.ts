import { effect, read, state, type Value } from '@/lib/reactivity.svelte';
import { useQuery } from '@/lib/query';
import type { SpotifyTrack } from '@bitchord/shared/bridge';
import type { Track } from '@/data/music/types';
import { useSpotifyAuth, useSpotifySignedIn } from '@/extension/useSpotifyAuth';
import {
  fetchSpotifyPlaylistInfo,
  fetchSpotifyPlaylists,
  fetchSpotifyTracks,
  matchToYouTube,
  pendingTrack,
} from './api';

export function useSpotifyPlaylists() {
  const signedIn = useSpotifySignedIn();
  return useQuery(() => ({
    queryKey: ['spotify', 'data', 'playlists'],
    queryFn: fetchSpotifyPlaylists,
    enabled: signedIn.current,
    staleTime: 5 * 60_000,
  }));
}

export function useSpotifyPlaylistInfo(input: Value<string>) {
  const signedIn = useSpotifySignedIn();
  return useQuery(() => ({
    queryKey: ['spotify', 'data', 'playlist', read(input)],
    queryFn: () => fetchSpotifyPlaylistInfo(read(input)),
    enabled: signedIn.current && !!read(input),
    staleTime: 5 * 60_000,
  }));
}

/** How many tracks are looked up on YouTube Music at once (MainViewModel.SPOTIFY_MATCH_PARALLELISM). */
const MATCH_PARALLELISM = 6;

export interface SpotifyRows {
  status: 'loading' | 'ready' | 'error';
  error: unknown;
  /** Spotify's rows, each replaced by its YouTube Music song as the matches arrive. */
  rows: Track[];
  total: number;
  /** How many rows still wait on a match. */
  matching: number;
}

/**
 * One playlist's rows and their matches (MainViewModel.openSpotifyPage). The
 * rows go up as soon as they are read, marked as still matching, and are
 * swapped in place as their YouTube Music songs are found. Kept per playlist
 * for the session, like the phone's hoisted page state, so going back to a
 * playlist doesn't look everything up again; matching pauses while nobody is
 * looking and resumes where it stopped.
 */
class PlaylistJob {
  state: SpotifyRows = { status: 'loading', error: null, rows: [], total: 0, matching: 0 };
  private source: SpotifyTrack[] = [];
  private readonly listeners = new Set<() => void>();
  private fetching = false;
  private readonly inFlight = new Set<number>();

  constructor(private readonly playlistId: string) {}

  get isActive(): boolean {
    return this.listeners.size > 0;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    this.start();
    return () => void this.listeners.delete(listener);
  };

  private emit(change: Partial<SpotifyRows>) {
    const rows = change.rows ?? this.state.rows;
    this.state = {
      ...this.state,
      ...change,
      matching: rows.filter((r) => r.unavailable === 'matching').length,
    };
    this.listeners.forEach((l) => l());
  }

  retry() {
    if (this.state.status !== 'error') return;
    this.emit({ status: 'loading', error: null });
    this.start();
  }

  private start() {
    if (this.state.status === 'loading' && !this.fetching && !this.source.length) {
      this.fetching = true;
      fetchSpotifyTracks(this.playlistId, (soFar, total) => {
        this.source = soFar;
        // Rows already matched keep their match; new ones join as pending.
        const rows = soFar.map((t, i) => this.state.rows[i] ?? pendingTrack(t));
        this.emit({ rows, total });
        this.pump();
      })
        .then(() => this.emit({ status: 'ready' }))
        .catch((error: unknown) =>
          this.emit({ status: this.source.length ? 'ready' : 'error', error }),
        )
        .finally(() => (this.fetching = false));
      return;
    }
    this.pump();
  }

  /** Keeps up to MATCH_PARALLELISM lookups going, in order, while someone is looking. */
  private pump() {
    while (this.inFlight.size < MATCH_PARALLELISM && this.listeners.size > 0) {
      const index = this.state.rows.findIndex(
        (r, i) => r.unavailable === 'matching' && !this.inFlight.has(i),
      );
      if (index < 0) return;
      this.inFlight.add(index);
      const track = this.source[index]!;
      void matchToYouTube(track)
        .catch(() => null)
        .then((found) => {
          const rows = [...this.state.rows];
          rows[index] = found ?? pendingTrack(track, 'missing');
          this.emit({ rows });
        })
        .finally(() => {
          this.inFlight.delete(index);
          this.pump();
        });
    }
  }
}

const jobs = new Map<string, PlaylistJob>();

export function pruneInactiveSpotifyJobs(): void {
  for (const [key, job] of jobs.entries()) {
    if (!job.isActive) jobs.delete(key);
  }
}

/** Per account and playlist: another account's rows are never shown. */
export function useSpotifyRows(playlistId: Value<string>) {
  const auth = useSpotifyAuth();
  const rows = state<SpotifyRows>({
    status: 'loading',
    error: null,
    rows: [],
    total: 0,
    matching: 0,
  });
  let current: PlaylistJob | null = null;
  effect(() => {
    const status = auth.current;
    const account =
      status.state === 'ready' && status.auth.signedIn ? (status.auth.user?.name ?? '?') : null;
    const id = read(playlistId);
    if (!account) {
      current = null;
      rows.current = { status: 'ready', error: null, rows: [], total: 0, matching: 0 };
      return;
    }
    const key = JSON.stringify([account, id]);
    let job = jobs.get(key);
    if (!job) {
      job = new PlaylistJob(id);
      jobs.set(key, job);
    }
    current = job;
    const active = job;
    rows.current = active.state;
    return active.subscribe(() => (rows.current = active.state));
  });
  return {
    get current() {
      return rows.current;
    },
    retry: () => current?.retry(),
  };
}
