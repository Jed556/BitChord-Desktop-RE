import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Track } from '@/data/music/types';
vi.mock('@/desktop/api', () => ({
  invoke: vi.fn(),
  nativeJson: vi.fn(),
  nativeRequest: vi.fn(),
  readStore: vi.fn(async () => null),
  writeStore: vi.fn(async () => {}),
}));
import { invoke, nativeJson, readStore, writeStore } from '@/desktop/api';
import { bestJioSaavnStream, searchJioSaavn, streamJioSaavn } from '@/desktop/jiosaavn';
import { sourceDetails, sourceDownloadDetail } from '@/desktop/sourceDetails';
import { qualityBadge } from '@/desktop/playerLabels';
import {
  clearSourceCaches,
  initSources,
  jioSaavnSource,
  playbackStreams,
  resolveExternal,
  resolveSourceTrack,
  searchSources,
  sourceTracks,
  useSources,
  withBuiltInSources,
  type Source,
} from '@/desktop/sources';

const song = {
  id: 'saavn-song',
  title: 'Test &amp; Song',
  image: 'http://cdn.example.com/150x150.jpg',
  explicit_content: '1',
  more_info: {
    album: 'Album &amp; Name',
    duration: '180',
    '320kbps': 'true',
    encrypted_media_url: 'encrypted',
    artistMap: { primary_artists: [{ name: 'Test Artist' }] },
  },
};
const addon: Source = {
  id: 'addon',
  name: 'My add-on',
  kind: 'addon',
  url: 'https://addon.example.com',
  enabled: true,
  settings: {},
  manifest: { id: 'addon', name: 'Studio Hi-Fi', version: '1.0.3', allowDownloads: false },
};
const target = {
  videoId: 'youtube',
  title: 'Test & Song',
  artists: [{ name: 'Test Artist', id: null }],
  album: { name: 'Album & Name', id: null },
  explicit: true,
  durationSec: 180,
} as Track;
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(readStore).mockResolvedValue(null);
  vi.mocked(writeStore).mockResolvedValue(undefined);
  vi.mocked(invoke).mockResolvedValue('https://cdn.example.com/song_96.mp4?token=keep');
  clearSourceCaches();
  playbackStreams.clear();
  sourceTracks.clear();
  useSources.setState({
    ready: true,
    sources: [{ ...jioSaavnSource, enabled: true }],
    quality: 'LOSSLESS',
    preferSources: true,
  });
});

describe('JioSaavn opt-in and fixed priority', () => {
  it('seeds the new built-in for an existing installation without enabling it', async () => {
    vi.mocked(readStore).mockImplementation(async (key) => (key === 'sources' ? [addon] : null));
    useSources.setState({ ready: false });
    await initSources();
    expect(useSources.getState().sources).toEqual([addon, jioSaavnSource]);
  });
  it('keeps add-on order, preserves opt-in, and repairs a duplicate built-in', () => {
    const second = { ...addon, id: 'second' };
    const result = withBuiltInSources([
      { ...jioSaavnSource, enabled: true },
      second,
      addon,
      jioSaavnSource,
    ]);
    expect(result.map((source) => source.id)).toEqual(['second', 'addon', 'jiosaavn']);
    expect(result[2]?.enabled).toBe(true);
  });
  it('persists an explicit opt-in when source order is saved', async () => {
    await useSources.getState().setSources([{ ...jioSaavnSource, enabled: true }, addon]);
    expect(vi.mocked(writeStore).mock.calls.at(-1)).toEqual([
      'sources',
      [addon, { ...jioSaavnSource, enabled: true }],
    ]);
  });
  it('does not contact JioSaavn while disabled', async () => {
    useSources.setState({ sources: [jioSaavnSource] });
    expect(await searchSources('test')).toEqual([]);
    await expect(resolveExternal(target)).resolves.toBeNull();
    expect(nativeJson).not.toHaveBeenCalled();
  });
});

describe('JioSaavn search and media resolution', () => {
  it('keeps album, explicitness, duration and artist for recording matching', async () => {
    vi.mocked(nativeJson).mockResolvedValue({
      results: [{ ...song, id: 'clean', explicit_content: '0' }, song],
    });
    const results = await searchJioSaavn('Test & Song');
    expect(results[0]).toMatchObject({
      id: 'saavn-song',
      title: 'Test & Song',
      album: 'Album & Name',
      artist: 'Test Artist',
      duration: 180,
      explicit: true,
      artworkURL: 'https://cdn.example.com/500x500.jpg',
    });
    const url = new URL(vi.mocked(nativeJson).mock.calls[0]![0]);
    expect(url.searchParams.get('__call')).toBe('search.getResults');
    expect(url.searchParams.get('q')).toBe('Test & Song');
    expect(vi.mocked(nativeJson).mock.calls[0]?.[1]?.headers).toMatchObject({
      'X-Forwarded-For': '49.36.0.1',
      'X-Real-IP': '49.36.0.1',
    });
  });
  it.each(['keyed', 'songs'])(
    'reads the %s detail envelope and uses native URL decoding',
    async (shape) => {
      vi.mocked(nativeJson).mockResolvedValue(
        shape === 'keyed' ? { [song.id]: song } : { songs: [song] },
      );
      expect(await streamJioSaavn(song.id)).toMatchObject({
        url: 'https://cdn.example.com/song_320.mp4?token=keep',
        bitrate: 320,
        codec: 'aac',
        container: 'mp4',
      });
      expect(invoke).toHaveBeenCalledWith('desktop_jiosaavn_decrypt', { encrypted: 'encrypted' });
      expect(vi.mocked(nativeJson).mock.calls[0]?.[1]?.headers).toMatchObject({
        'X-Forwarded-For': '49.36.0.1',
        'X-Real-IP': '49.36.0.1',
      });
    },
  );
  it('does not invent a 320 kbps rendition or bitrate', () => {
    expect(bestJioSaavnStream('https://cdn.example.com/a_160.mp4?q=1#part', false)).toMatchObject({
      bitrate: 160,
      url: 'https://cdn.example.com/a_160.mp4?q=1#part',
    });
    expect(bestJioSaavnStream('https://cdn.example.com/a.mp4', true).bitrate).toBeNull();
    expect(() => bestJioSaavnStream('https://cdn.example.com/a_96.mp4', false)).toThrow(
      /low bitrate/,
    );
  });
  it('resolves a source search result directly with its source identity', async () => {
    vi.mocked(nativeJson)
      .mockResolvedValueOnce({ results: [song] })
      .mockResolvedValueOnce({ [song.id]: song });
    const [result] = await searchSources('test');
    const track = result!.tracks[0]!;
    expect(track.videoId).toBe('bcsrc:jiosaavn:saavn-song');
    expect(track.allowDownloads).toBe(true);
    expect(await resolveSourceTrack(track)).toMatchObject({
      sourceId: 'jiosaavn',
      sourceName: 'JioSaavn',
      codec: 'aac',
      bitrateKbps: 320,
      quality: 'HIGH',
    });
  });
  it.each([false, true])(
    'uses 320 AAC as a fallback with Lossless selected (download=%s)',
    async (forDownload) => {
      vi.mocked(nativeJson)
        .mockResolvedValueOnce({ results: [song] })
        .mockResolvedValueOnce({ [song.id]: song });
      expect(await resolveExternal(target, { forDownload })).toMatchObject({
        sourceId: 'jiosaavn',
        bitrateKbps: 320,
        quality: 'HIGH',
      });
    },
  );
  it('does not replace a cached lossless stream with JioSaavn', async () => {
    await expect(
      resolveExternal(target, { above: { mode: 'cache', codec: 'flac', bitrateKbps: 1411 } }),
    ).resolves.toBeNull();
    expect(nativeJson).not.toHaveBeenCalled();
  });
  it('can upgrade 160 kbps YouTube playback to 320 kbps AAC', async () => {
    vi.mocked(nativeJson)
      .mockResolvedValueOnce({ results: [song] })
      .mockResolvedValueOnce({ [song.id]: song });
    const stream = await resolveExternal(target, {
      above: { mode: 'direct', codec: 'opus', bitrateKbps: 160 },
    });
    expect(stream).toMatchObject({ sourceId: 'jiosaavn', bitrateKbps: 320 });
    expect(qualityBadge(stream!)?.text).toBe('High quality');
  });
  it('avoids a mid-song swap when the bitrate gain is too small or unknown', async () => {
    for (const bitrateKbps of [256, null]) {
      await expect(
        resolveExternal(target, { above: { mode: 'direct', codec: 'aac', bitrateKbps } }),
      ).resolves.toBeNull();
    }
    expect(nativeJson).not.toHaveBeenCalled();
  });
  it('falls back to YouTube when JioSaavn is unavailable', async () => {
    vi.mocked(nativeJson).mockRejectedValue(new Error('Unavailable'));
    await expect(resolveExternal(target)).resolves.toBeNull();
  });
});

it('shows Android source details and both download-policy states from saved metadata', () => {
  expect(sourceDetails(addon)).toBe('Studio Hi-Fi v1.0.3 · FLAC · Lossless · Hi-Res');
  expect(sourceDownloadDetail(addon)).toBe('Streaming only');
  expect(sourceDownloadDetail({ ...addon, manifest: { id: 'addon', allowDownloads: '0' } })).toBe(
    'Streaming only',
  );
  expect(sourceDownloadDetail({ ...addon, manifest: { id: 'addon' } })).toBe('Downloads allowed');
});
