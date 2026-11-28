import { preferences } from './preferences';
import { createStore as create } from 'zustand/vanilla';
import type { Track } from '@/data/music/types';
import { usePlayer } from '@/state/player';
import { desktop, invoke, readStore, writeStore } from './api';
import { resolveExternal, sourceTracks, type ExternalStream, type SourceTrack } from './sources';

export interface StoredFile {
  id: string;
  track: Track;
  codec: string;
  sampleRateHz: number | null;
  bitDepth: number | null;
  channels: number | null;
  size: number;
  addedAt: number;
  modifiedAt: number;
  lyrics?: string | null;
  sourceName?: string | null;
  sourceId?: string | null;
}
export interface DownloadJob {
  id: string;
  cache?: boolean;
  track: Track;
  status: 'queued' | 'downloading' | 'pausing' | 'paused' | 'completed' | 'error';
  downloaded: number;
  total: number | null;
  error: string | null;
  file: StoredFile | null;
  createdAt: number;
}
export interface Catalog {
  cached?: StoredFile[];
  local: StoredFile[];
  jobs: DownloadJob[];
  folders: string[];
}
export interface PlayedTrack {
  track: Track;
  playedAt: number;
}
interface Preferences {
  views: Record<string, { tab: string; sort: string; grid: boolean; pinned?: string[] }>;
}
interface DeviceState extends Catalog, Preferences {
  ready: boolean;
  history: PlayedTrack[];
  error: string | null;
}
export const useDeviceLibrary = create<DeviceState>(() => ({
  cached: [],
  local: [],
  jobs: [],
  folders: [],
  ready: false,
  history: [],
  views: {},
  error: null,
}));
let init: Promise<void> | null = null;
let saving = Promise.resolve();
function save(key: string, value: unknown) {
  const task = saving.catch(() => {}).then(() => writeStore(key, value));
  saving = task;
  return task;
}
function savePreferences() {
  const { views } = useDeviceLibrary.getState();
  return save('local_library', { views });
}
export function initDeviceLibrary() {
  if (!desktop || useDeviceLibrary.getState().ready) return Promise.resolve();
  return (init ??= Promise.all([
    invoke<Catalog>('desktop_library'),
    readStore<Preferences>('local_library'),
    readStore<PlayedTrack[]>('history'),
  ])
    .then(([catalog, prefs, history]) => {
      useDeviceLibrary.setState({
        ...catalog,
        views: prefs?.views ?? {},
        history: Array.isArray(history) ? history : [],
        ready: true,
        error: null,
      });
    })
    .catch((error) => {
      init = null;
      useDeviceLibrary.setState({ error: String(error) });
      throw error;
    }));
}
export async function refreshDeviceLibrary() {
  const catalog = await invoke<Catalog>('desktop_library');
  useDeviceLibrary.setState({ ...catalog, error: null });
}
export async function scanLocal(choose?: 'folder' | 'files') {
  await initDeviceLibrary();
  const catalog = await invoke<Catalog>('desktop_scan_local', { choose });
  useDeviceLibrary.setState({ ...catalog, error: null });
}
export function mergeHistory(
  history: PlayedTrack[],
  track: Track,
  playedAt = Date.now(),
): PlayedTrack[] {
  return [
    { track, playedAt },
    ...history.filter((row) => row.track.videoId !== track.videoId),
  ].slice(0, 500);
}
export function startDeviceHistory() {
  let stopped = false;
  let last: string | undefined;
  const record = () => {
    const s = usePlayer.getState();
    const track = s.queue[s.index]?.track;
    if (s.status !== 'playing' || !track || last === track.videoId) return;
    last = track.videoId;
    const history = mergeHistory(useDeviceLibrary.getState().history, track);
    useDeviceLibrary.setState({ history });
    void save('history', history).catch(reportDeviceError);
    setTimeout(() => {
      if (
        usePlayer.getState().status === 'playing' &&
        usePlayer.getState().nowPlaying?.videoId === track.videoId
      )
        void cachePlayedTrack(track).catch(() => {});
    }, 1000);
  };
  let unsubscribe = () => {};
  void initDeviceLibrary()
    .then(() => {
      if (!stopped) {
        unsubscribe = usePlayer.subscribe(record);
        record();
      }
    })
    .catch(reportDeviceError);
  let polling = false;
  let timer: ReturnType<typeof setInterval> | undefined;
  const hasActiveJobs = () =>
    useDeviceLibrary
      .getState()
      .jobs.some((j) => ['queued', 'downloading', 'pausing'].includes(j.status));
  const pollDownloads = () => {
    if (polling || !hasActiveJobs()) return;
    polling = true;
    void refreshDeviceLibrary()
      .catch(reportDeviceError)
      .finally(() => {
        polling = false;
      });
  };
  const syncDownloadTimer = () => {
    if (stopped) return;
    if (hasActiveJobs() && !timer) {
      timer = setInterval(pollDownloads, 1000);
    } else if (!hasActiveJobs() && timer) {
      clearInterval(timer);
      timer = undefined;
    }
  };
  const offJobs = useDeviceLibrary.subscribe(syncDownloadTimer);
  syncDownloadTimer();
  return () => {
    stopped = true;
    unsubscribe();
    offJobs();
    clearInterval(timer);
  };
}
export function reportDeviceError(error: unknown) {
  useDeviceLibrary.setState({ error: error instanceof Error ? error.message : String(error) });
}
export function setDeviceView(key: string, value: Preferences['views'][string]) {
  useDeviceLibrary.setState((s) => ({ views: { ...s.views, [key]: value } }));
  void savePreferences().catch(reportDeviceError);
}
export function findDeviceTrack(videoId: string) {
  const s = useDeviceLibrary.getState();
  return (
    usePlayer.getState().queue.find((e) => e.track.videoId === videoId)?.track ??
    s.local.find((f) => f.track.videoId === videoId)?.track ??
    s.jobs.find((j) => j.track.videoId === videoId)?.track ??
    sourceTracks.get(videoId)
  );
}
export function embeddedLyricsForTrack(videoId: string): string | null {
  const s = useDeviceLibrary.getState();
  const file =
    s.local.find((f) => f.track.videoId === videoId) ??
    s.jobs.find((j) => j.status === 'completed' && j.track.videoId === videoId)?.file ??
    s.cached?.find((f) => f.track.videoId === videoId);
  const raw = file?.lyrics?.trim();
  return raw || null;
}
export async function resolveStoredAudio(videoId: string): Promise<ExternalStream | null> {
  await initDeviceLibrary();
  const s = useDeviceLibrary.getState();
  const file =
    s.local.find((f) => f.track.videoId === videoId) ??
    s.jobs.find((j) => !j.cache && j.status === 'completed' && j.track.videoId === videoId)?.file ??
    s.cached?.find((f) => f.track.videoId === videoId);
  if (!file) {
    if (videoId.startsWith('bclocal:'))
      throw new Error('This local file is no longer in the library. Refresh Local Music.');
    return null;
  }
  const local = videoId.startsWith('bclocal:');
  const collection = s.cached?.some((f) => f.id === file.id) ? 'Cached Songs' : 'Downloads';
  return {
    url: await invoke<string>('desktop_file_url', { id: file.id }),
    headers: {},
    codec: file.codec,
    container: file.codec,
    sampleRateHz: file.sampleRateHz,
    bitDepth: file.bitDepth,
    bitrateKbps: null,
    quality: '',
    sourceName: local
      ? 'Local Music'
      : `${collection} · ${file.sourceName?.trim() || 'Unknown source'}`,
    sourceId: local ? undefined : (file.sourceId ?? undefined),
    manifest: null,
    mimeType: null,
    loudnessDb: file.track.loudnessDb,
    mode: local ? 'local' : 'cache',
  };
}
export async function downloadTrack(track: Track) {
  await initDeviceLibrary();
  if (track.videoId.startsWith('bclocal:')) throw new Error('This song is already on your device');
  const chosen =
    sourceTracks.get(track.videoId) ?? ('sourceId' in track ? (track as SourceTrack) : null);
  if (chosen?.allowDownloads === false) throw new Error('This source does not allow downloads');
  const quality = preferences().downloadQuality;
  const stream = await resolveExternal(track, {
    forDownload: true,
    quality: quality === 'STANDARD' ? 'MEDIUM' : quality,
  });
  let source: Record<string, unknown>;
  if (stream) source = { ...stream };
  else {
    if (track.videoId.startsWith('bcsrc:')) throw new Error('This source does not allow downloads');
    const { resolveAudioUrl } = await import('@/playback/automix/fetchAudio');
    const direct = await resolveAudioUrl(
      track.videoId,
      undefined,
      quality === 'STANDARD' ? 128 : Infinity,
    );
    if (!direct.total) throw new Error('The source did not provide the audio file size');
    source = {
      url: direct.url.toString(),
      headers: {},
      totalBytes: direct.total,
      rangeQuery: true,
      mimeType: direct.mimeType,
      codec: direct.mimeType.includes('webm') ? 'opus' : 'aac',
      sourceName: 'YouTube',
    };
  }
  const catalog = await invoke<Catalog>('desktop_start_download', { track, source });
  useDeviceLibrary.setState({ ...catalog, error: null });
}
export async function pauseDownload(id: string) {
  await invoke('desktop_pause_download', { id });
  await refreshDeviceLibrary();
}
export async function removeDownload(id: string) {
  await invoke('desktop_remove_download', { id });
  await refreshDeviceLibrary();
}

const caching = new Set<string>();
export async function cachePlayedTrack(track: Track) {
  if (track.videoId.startsWith('bclocal:') || caching.has(track.videoId)) return;
  await initDeviceLibrary();
  if (
    useDeviceLibrary
      .getState()
      .jobs.some(
        (j) =>
          j.track.videoId === track.videoId &&
          ['queued', 'downloading', 'completed'].includes(j.status),
      )
  )
    return;
  caching.add(track.videoId);
  try {
    const { playbackStreams } = await import('./sources');
    const stream = playbackStreams.get(track.videoId);
    if (stream?.mode === 'cache' || stream?.mode === 'local') return;
    let source: Record<string, unknown>;
    if (stream) source = { ...stream };
    else {
      if (track.videoId.startsWith('bcsrc:')) return;
      const { resolveAudioUrl } = await import('@/playback/automix/fetchAudio');
      const itag = Number(usePlayer.getState().nowPlaying?.stream?.itag) || undefined;
      const direct = await resolveAudioUrl(track.videoId, itag);
      if (!direct.total) return;
      source = {
        url: direct.url.toString(),
        headers: {},
        totalBytes: direct.total,
        rangeQuery: true,
        mimeType: direct.mimeType,
        codec: direct.mimeType.includes('webm') ? 'opus' : 'aac',
        sourceName: 'YouTube',
      };
    }
    useDeviceLibrary.setState(
      await invoke<Catalog>('desktop_start_download', { track, source, cache: true }),
    );
  } finally {
    caching.delete(track.videoId);
  }
}
export async function storageAction(action: string) {
  await invoke('desktop_storage_action', { action });
  await refreshDeviceLibrary();
}
