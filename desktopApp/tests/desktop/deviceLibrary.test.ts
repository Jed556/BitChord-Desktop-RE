import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('@/desktop/api', () => ({
  desktop: true,
  invoke: vi.fn(),
  readStore: vi.fn(async () => null),
  writeStore: vi.fn(async () => {}),
}));
vi.mock('@/state/player', () => ({
  usePlayer: { getState: () => ({ queue: [], index: 0 }), subscribe: vi.fn() },
}));
vi.mock('@/desktop/sources', () => ({
  sourceTracks: new Map(),
  playbackStreams: new Map(),
  resolveExternal: vi.fn(async () => null),
}));
vi.mock('@/desktop/preferences', () => ({ preferences: () => ({ downloadQuality: 'LOSSLESS' }) }));
vi.mock('@/playback/automix/fetchAudio', () => ({ resolveAudioUrl: vi.fn() }));
import { invoke } from '@/desktop/api';
import { playbackStreams, resolveExternal, type ExternalStream } from '@/desktop/sources';
import { resolveAudioUrl } from '@/playback/automix/fetchAudio';
import {
  cachePlayedTrack,
  downloadTrack,
  mergeHistory,
  resolveStoredAudio,
  useDeviceLibrary,
} from '@/desktop/deviceLibrary';
import type { Track } from '@/data/music/types';
const track: Track = {
  videoId: 'bclocal:1',
  title: 'Local song',
  artists: [{ name: 'Artist', id: null }],
  album: null,
  thumbnail: null,
  durationSec: 3,
  explicit: false,
  index: null,
  plays: null,
};
beforeEach(() => {
  vi.clearAllMocks();
  useDeviceLibrary.setState({
    ready: true,
    local: [],
    cached: [],
    jobs: [],
    history: [],
    views: {},
  });
  playbackStreams.clear();
});
describe('device collections', () => {
  it('keeps a song once in history, moves replay to the top, and caps persisted entries', () => {
    const old = Array.from({ length: 600 }, (_, i) => ({
      track: { ...track, videoId: String(i) },
      playedAt: i,
    }));
    const next = mergeHistory(old, { ...track, videoId: '8' }, 1000);
    expect(next).toHaveLength(500);
    expect(next[0]?.playedAt).toBe(1000);
    expect(next.filter((r) => r.track.videoId === '8')).toHaveLength(1);
  });
  it('resolves local files through the native catalog and keeps measured format metadata', async () => {
    useDeviceLibrary.setState({
      local: [
        {
          id: 'file1',
          track,
          codec: 'flac',
          sampleRateHz: 48000,
          bitDepth: 24,
          channels: 2,
          size: 1000,
          addedAt: 1,
          modifiedAt: 1,
        },
      ],
    });
    vi.mocked(invoke).mockResolvedValue('http://127.0.0.1:123/media/token');
    const stream = await resolveStoredAudio(track.videoId);
    expect(invoke).toHaveBeenCalledWith('desktop_file_url', { id: 'file1' });
    expect(stream).toMatchObject({
      mode: 'local',
      codec: 'flac',
      bitDepth: 24,
      sampleRateHz: 48000,
    });
  });
  it('uses completed downloads for the original video id and refuses missing local files', async () => {
    const cached = { ...track, videoId: 'youtube-id' };
    useDeviceLibrary.setState({
      jobs: [
        {
          id: 'job1',
          track: cached,
          status: 'completed',
          downloaded: 1,
          total: 1,
          error: null,
          createdAt: 1,
          file: {
            id: 'file1',
            track: cached,
            codec: 'flac',
            sampleRateHz: 48000,
            bitDepth: 16,
            channels: 2,
            size: 1000,
            addedAt: 1,
            modifiedAt: 1,
          },
        },
      ],
    });
    expect(await resolveStoredAudio(cached.videoId)).toMatchObject({
      mode: 'cache',
      sourceName: 'Downloads · Unknown source',
    });
    await expect(resolveStoredAudio('bclocal:missing')).rejects.toThrow('no longer');
    expect(await resolveStoredAudio('youtube-missing')).toBeNull();
  });

  it.each([true, false])(
    'restores the file provider for cached=%s independently of track metadata',
    async (cache) => {
      const original = { ...track, videoId: 'youtube-id' };
      const file = {
        id: 'provider-file',
        track: original,
        codec: 'flac',
        sampleRateHz: 48000,
        bitDepth: 24,
        channels: 2,
        size: 1000,
        addedAt: 1,
        modifiedAt: 1,
        sourceName: 'Provider · Hi-Fi',
        sourceId: 'provider-id',
      };
      useDeviceLibrary.setState({
        cached: cache ? [file] : [],
        jobs: [
          {
            id: 'job',
            cache,
            track: original,
            status: 'completed',
            downloaded: 1000,
            total: 1000,
            error: null,
            file,
            createdAt: 1,
          },
        ],
      });
      expect(await resolveStoredAudio(original.videoId)).toMatchObject({
        mode: 'cache',
        sourceId: 'provider-id',
        sourceName: `${cache ? 'Cached Songs' : 'Downloads'} · Provider · Hi-Fi`,
      });
      if (cache) {
        useDeviceLibrary.setState({
          cached: [{ ...file, sourceName: undefined, sourceId: undefined }],
        });
        expect(await resolveStoredAudio(original.videoId)).toMatchObject({
          sourceName: 'Cached Songs · Unknown source',
        });
      }
    },
  );

  it.each([true, false])(
    'passes the resolved provider to native storage for cached=%s',
    async (cache) => {
      const original = { ...track, videoId: 'youtube-id' };
      const stream: ExternalStream = {
        url: 'https://audio.example/song.flac',
        headers: {},
        codec: 'flac',
        container: 'flac',
        sampleRateHz: 48000,
        bitDepth: 24,
        bitrateKbps: null,
        quality: 'LOSSLESS',
        sourceName: 'Provider · Hi-Fi',
        sourceId: 'provider-id',
        manifest: null,
        mimeType: 'audio/flac',
      };
      vi.mocked(invoke).mockResolvedValue({ local: [], jobs: [], cached: [], folders: [] });
      if (cache) playbackStreams.set(original.videoId, stream);
      else vi.mocked(resolveExternal).mockResolvedValueOnce(stream);
      await (cache ? cachePlayedTrack(original) : downloadTrack(original));
      expect(invoke).toHaveBeenCalledWith('desktop_start_download', {
        track: original,
        source: expect.objectContaining({
          sourceName: 'Provider · Hi-Fi',
          sourceId: 'provider-id',
        }),
        ...(cache ? { cache: true } : {}),
      });
    },
  );

  it.each([true, false])('identifies direct YouTube transfers for cached=%s', async (cache) => {
    const original = { ...track, videoId: 'youtube-id' };
    vi.mocked(invoke).mockResolvedValue({ local: [], jobs: [], cached: [], folders: [] });
    vi.mocked(resolveAudioUrl).mockResolvedValueOnce({
      url: new URL('https://audio.example/song.webm'),
      total: 1000,
      itag: 251,
      musicVideo: false,
      mimeType: 'audio/webm',
    });
    await (cache ? cachePlayedTrack(original) : downloadTrack(original));
    expect(invoke).toHaveBeenCalledWith('desktop_start_download', {
      track: original,
      source: expect.objectContaining({ sourceName: 'YouTube' }),
      ...(cache ? { cache: true } : {}),
    });
  });
});
