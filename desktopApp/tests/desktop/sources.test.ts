import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Track } from '@/data/music/types';
vi.mock('@/desktop/api', () => ({
  nativeJson: vi.fn(),
  nativeRequest: vi.fn(),
  invoke: vi.fn(async () => null),
  readStore: vi.fn(async () => null),
  writeStore: vi.fn(async () => {}),
}));
vi.mock('@/desktop/deviceLibrary', () => ({ resolveStoredAudio: vi.fn(async () => null) }));
import { resolveStoredAudio } from '@/desktop/deviceLibrary';
import { nativeJson, invoke } from '@/desktop/api';
import {
  clearSourceCaches,
  beginLosslessRace,
  racingLossless,
  identifySource,
  normalizeSourceUrl,
  parseIndex,
  parseStream,
  isOriginalBypassed,
  playbackStreams,
  qualityUpgradeSources,
  rememberPlaybackStream,
  requestQualityUpgrade,
  setOriginalBypassed,
  qualityValue,
  resolveSourceTrack,
  resolveExternal,
  resolvePlaybackAudio,
  sourceParams,
  addonQualityOptions,
  sourceVerificationIssue,
  sourceNeedsUpdate,
  sourceOutputIssue,
  inspectSource,
  downloadsAllowed,
  pruneSourceCaches,
  streamTooShort,
  searchSource,
  searchSources,
  sourceTracks,
  useSources,
  type Source,
  type SourceTrack,
} from '@/desktop/sources';
import {
  usePlatformStatus,
  useDesktopPreferences,
  validatePreferences,
} from '@/desktop/preferences';
import { useAudioOutput } from '@/desktop/audioOutput';

const bluebit: Source = {
  id: 'source',
  name: 'BluBit Station Hi-Fi',
  url: 'https://bluebit.jucepe0929.workers.dev',
  kind: 'addon',
  enabled: true,
  settings: {},
  manifest: {
    id: 'com.8spine.tidal-deezer',
    resources: ['search', 'stream'],
    settings: [
      {
        key: 'quality',
        type: 'select',
        default: 'lossless',
        options: [
          { label: 'Lossless / Hi-Res', value: 'lossless' },
          { label: 'High', value: 'high' },
          { label: 'Low', value: 'low' },
        ],
      },
    ],
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(invoke).mockReset().mockResolvedValue(null);
  clearSourceCaches();
  playbackStreams.clear();
  useDesktopPreferences.setState({ values: validatePreferences(null) });
  usePlatformStatus.setState({
    status: {
      metered: false,
      outputName: 'Speakers',
      outputKind: 'speaker',
      outputTransport: 'builtin',
    },
  });
  useAudioOutput.setState({ devices: [] });
  useSources.setState({
    ready: true,
    sources: [bluebit],
    quality: 'LOSSLESS',
    preferSources: true,
    verificationErrors: {},
  });
  setOriginalBypassed('youtube-track', false);
});

describe('v1.9.1 add-on compatibility', () => {
  it('keeps policy flags through server failures and distinguishes missing manifests from rate limits', async () => {
    const source = {
      ...bluebit,
      manifest: { ...bluebit.manifest!, allowDownloads: ' OFF ', checkValidLossless: 'yes' },
    };
    expect(downloadsAllowed(source)).toBe(false);
    expect(sourceNeedsUpdate(source)).toBe(true);
    expect(
      sourceNeedsUpdate({ ...source, manifest: { ...source.manifest, bitchordAuth: ' ON ' } }),
    ).toBe(false);
    for (const status of [429, 503]) {
      vi.mocked(nativeJson).mockRejectedValueOnce(
        Object.assign(new Error(`HTTP ${status}`), { status }),
      );
      const result = await inspectSource(source);
      expect(result.source).toBe(source);
      expect(result.health).toMatchObject({ ok: false, rejected: false });
      expect(result.health.text).toContain(status === 429 ? 'rate limiting' : 'HTTP 503');
    }
    vi.mocked(nativeJson).mockRejectedValueOnce(
      Object.assign(new Error('HTTP 404'), { status: 404 }),
    );
    const missing = await inspectSource({ ...source, manifest: undefined });
    expect(missing.health).toMatchObject({ rejected: true, text: 'No manifest at that URL' });
    expect(sourceNeedsUpdate(missing.source)).toBe(true);
    expect(vi.mocked(nativeJson).mock.calls).toHaveLength(3);
    expect(vi.mocked(nativeJson).mock.calls.every(([url]) => url.endsWith('/manifest.json'))).toBe(
      true,
    );
  });
  it('accepts searchable add-ons with inline streams and rejects unusable manifests', async () => {
    vi.mocked(nativeJson).mockResolvedValueOnce({ id: 'inline', resources: ['SEARCH'] });
    expect((await identifySource(bluebit.url)).manifest?.id).toBe('inline');
    vi.mocked(nativeJson).mockResolvedValueOnce({ id: 'broken', resources: ['stream'] });
    expect((await inspectSource(bluebit)).health).toMatchObject({ ok: false, rejected: true });
  });
  it('does not mislabel an authentication refusal as an outdated manifest', async () => {
    vi.mocked(nativeJson).mockRejectedValueOnce(
      Object.assign(new Error('This add-on requires official Android app verification'), {
        status: 401,
        addonVerificationRequired: true,
      }),
    );
    const source = { ...bluebit, manifest: { ...bluebit.manifest!, bitchordAuth: true } };
    const result = await inspectSource(source);
    expect(sourceNeedsUpdate(result.source)).toBe(false);
    expect(result.health.rejected).toBe(false);
  });
  it('guards cached searches and inline streams when an output becomes unverifiable', async () => {
    const source = { ...bluebit, manifest: { ...bluebit.manifest!, checkValidLossless: 1 } };
    useSources.setState({ sources: [source] });
    vi.mocked(nativeJson).mockResolvedValueOnce({ tracks: [] });
    await searchSource(source, 'Song');
    usePlatformStatus.setState({
      status: {
        metered: false,
        outputName: 'Headphones',
        outputKind: 'headphones',
        outputTransport: 'bluetooth',
      },
    });
    await expect(searchSource(source, 'Song')).rejects.toThrow(/Bluetooth codec/);
    await expect(
      resolveSourceTrack({
        sourceId: source.id,
        videoId: 'bcsrc:1',
        streamURL: 'https://audio.example/song.flac',
      } as SourceTrack),
    ).rejects.toThrow(/Bluetooth codec/);
    expect(nativeJson).toHaveBeenCalledOnce();
    useAudioOutput.setState({ devices: [{ id: 'usb', name: 'DAC', transport: 'usb' }] });
    useDesktopPreferences.setState({
      values: { ...validatePreferences(null), outputDeviceId: 'usb' },
    });
    expect(sourceOutputIssue(source)).toBeNull();
    useAudioOutput.setState({ devices: [] });
    expect(sourceOutputIssue(source)).toContain('can’t verify');
  });
  it('uses a saved quality, then the first option, while lower tiers keep their limits', () => {
    const source = { ...bluebit, settings: { quality: 'high' } };
    expect(sourceParams(source, 'LOSSLESS').quality).toBe('high');
    expect(sourceParams({ ...source, settings: { quality: 'removed' } }, 'LOSSLESS').quality).toBe(
      'lossless',
    );
    expect(sourceParams(source, 'LOW').quality).toBe('low');
    expect(addonQualityOptions(source).map((q) => q.value)).toEqual(['lossless', 'high', 'low']);
  });
  it('skips declared official app verification and remembers a server challenge', async () => {
    const protectedSource = {
      ...bluebit,
      manifest: { ...bluebit.manifest!, bitchordAuth: 'true' },
    };
    await expect(searchSource(protectedSource, 'Song')).rejects.toThrow(/official app verification/);
    expect(nativeJson).not.toHaveBeenCalled();
    vi.mocked(nativeJson).mockRejectedValueOnce(
      Object.assign(new Error('Android verification required'), {
        addonVerificationRequired: true,
      }),
    );
    await expect(searchSource(bluebit, 'Song')).rejects.toThrow(/verification/);
    expect(sourceVerificationIssue(bluebit)).toContain('official app verification');
    await expect(searchSource(bluebit, 'Another song')).rejects.toThrow(/official app verification/);
    expect(nativeJson).toHaveBeenCalledOnce();
  });
  it('rejects preview-sized streams conservatively and accepts unknown measurements', () => {
    const lossy = parseStream(
      { url: 'https://audio.example/song', codec: 'aac', bitrate: 128 },
      'Test',
    );
    expect(streamTooShort(480000, lossy, 180)).toBe(true);
    expect(streamTooShort(2100000, lossy, 180)).toBe(false);
    expect(streamTooShort(null, lossy, 180)).toBe(false);
    expect(streamTooShort(480000, lossy, null)).toBe(false);
    expect(streamTooShort(480000, { ...lossy, bitrateKbps: 32 }, 120)).toBe(false);
    expect(streamTooShort(480000, { ...lossy, manifest: 'hls' }, 180)).toBe(false);
  });
  it('continues past a preview and ignores a same-title recording by another artist', async () => {
    const target = {
      videoId: 'youtube-track',
      title: 'Song',
      artists: [{ name: 'Artist', id: null }],
      durationSec: 180,
      explicit: false,
      album: null,
    } as Track;
    vi.mocked(nativeJson).mockImplementation(async (url) =>
      url.includes('/search')
        ? {
            tracks: [
              { id: 'wrong-artist', title: 'Song', artist: 'Someone Else', duration: 180 },
              { id: 'preview', title: 'Song', artist: 'Artist', duration: 180 },
              { id: 'full', title: 'Song', artist: 'Artist', duration: 185 },
            ],
          }
        : {
            url: `https://audio.example/${url.includes('/preview') ? 'preview' : 'full'}.flac`,
            codec: 'flac',
          },
    );
    vi.mocked(invoke).mockImplementation(async (_command, args: any) =>
      args.url.includes('preview') ? 480000 : 12000000,
    );
    expect((await resolveExternal(target))?.url).toContain('/full.flac');
    expect(vi.mocked(nativeJson).mock.calls.some(([url]) => url.includes('/wrong-artist'))).toBe(
      false,
    );
  });
});

describe('quality upgrade source priority', () => {
  const sources: Source[] = [
    { ...bluebit, id: 'best', name: 'Hi-Res', url: 'https://best.example.com' },
    { ...bluebit, id: 'disabled', enabled: false },
    { ...bluebit, id: 'current' },
    { ...bluebit, id: 'lower' },
  ];
  const track = {
    videoId: 'youtube-track',
    title: 'Test Song',
    artists: [{ name: 'Test Artist', id: null }],
    durationSec: 180,
    explicit: false,
    album: null,
  } as Track;
  const current = {
    ...parseStream({ url: 'https://current.example.com/song.flac', codec: 'flac' }, 'Current'),
    sourceId: 'current',
  };

  it('only offers enabled sources above the current source, including lossless playback', () => {
    expect(qualityUpgradeSources(sources, current).map((s) => s.id)).toEqual(['best']);
    expect(qualityUpgradeSources(sources, { mode: 'addon', sourceId: 'best' })).toEqual([]);
    expect(qualityUpgradeSources(sources, { mode: 'addon', sourceId: 'removed' })).toEqual([]);
    expect(qualityUpgradeSources(sources, { mode: 'addon' })).toEqual([]);
    expect(qualityUpgradeSources(sources, { mode: 'local' })).toEqual([]);
    expect(qualityUpgradeSources(sources, null)).toEqual([]);
  });

  it('offers enabled sources for YouTube and cached original playback', () => {
    for (const mode of ['direct', 'SABR', 'cache'])
      expect(qualityUpgradeSources(sources, { mode }).map((s) => s.id)).toEqual([
        'best',
        'current',
        'lower',
      ]);
  });

  it('requests Hi-Res before standard lossless when a source has separate tiers', () => {
    expect(qualityValue('LOSSLESS', ['lossless', 'hi_res_lossless', 'high'])).toBe(
      'hi_res_lossless',
    );
  });

  it('upgrades lossless playback using only a higher source and carries its ID', async () => {
    useSources.setState({ sources, preferSources: false });
    rememberPlaybackStream(track.videoId, current);
    requestQualityUpgrade(track.videoId);
    vi.mocked(nativeJson)
      .mockResolvedValueOnce({
        tracks: [{ id: 'hires', title: 'Test Song', artist: 'Test Artist', duration: 180 }],
      })
      .mockResolvedValueOnce({
        url: 'https://best.example.com/song.flac',
        codec: 'flac',
        sampleRate: 96,
        bitDepth: 24,
      });
    await expect(resolvePlaybackAudio(track)).resolves.toMatchObject({
      sourceId: 'best',
      sampleRateHz: 96000,
      bitDepth: 24,
    });
    expect(
      vi
        .mocked(nativeJson)
        .mock.calls.every(([url]) => new URL(String(url)).hostname === 'best.example.com'),
    ).toBe(true);
    expect(resolveStoredAudio).not.toHaveBeenCalled();
  });

  it('keeps the current stream when higher sources fail without trying lower ones', async () => {
    useSources.setState({ sources });
    rememberPlaybackStream(track.videoId, current);
    requestQualityUpgrade(track.videoId);
    vi.mocked(nativeJson).mockRejectedValue(new Error('unavailable'));
    await expect(resolveExternal(track)).resolves.toBe(current);
    expect(vi.mocked(nativeJson).mock.calls).toHaveLength(1);
    expect(String(vi.mocked(nativeJson).mock.calls[0]?.[0])).toContain('best.example.com');
  });

  it('automatically upgrades a cached source only from higher-priority sources', async () => {
    useSources.setState({ sources });
    vi.mocked(nativeJson).mockRejectedValue(new Error('unavailable'));
    await expect(
      resolveExternal(track, { above: { mode: 'cache', sourceId: 'current' } }),
    ).resolves.toBeNull();
    expect(nativeJson).toHaveBeenCalledTimes(1);
    expect(String(vi.mocked(nativeJson).mock.calls[0]?.[0])).toContain('best.example.com');
  });

  it('bypasses stored audio when reverting so cached upgrades cannot intercept it', async () => {
    setOriginalBypassed(track.videoId, true);
    await expect(resolvePlaybackAudio(track)).resolves.toBeNull();
    expect(resolveStoredAudio).not.toHaveBeenCalled();
    expect(nativeJson).not.toHaveBeenCalled();
  });

  it('still uses stored audio during ordinary playback', async () => {
    vi.mocked(resolveStoredAudio).mockResolvedValueOnce({ ...current, mode: 'cache' });
    await expect(resolvePlaybackAudio(track)).resolves.toMatchObject({ mode: 'cache' });
    expect(nativeJson).not.toHaveBeenCalled();
  });

  it('starts YouTube without waiting on remote source searches, while keeping local cache available', async () => {
    vi.mocked(resolveStoredAudio).mockResolvedValueOnce(null);
    await expect(resolvePlaybackAudio(track, { fastStart: true })).resolves.toBeNull();
    expect(nativeJson).not.toHaveBeenCalled();
    vi.mocked(resolveStoredAudio).mockResolvedValueOnce({ ...current, mode: 'cache' });
    await expect(resolvePlaybackAudio(track, { fastStart: true })).resolves.toMatchObject({
      mode: 'cache',
    });
    expect(nativeJson).not.toHaveBeenCalled();
  });

  it('does not let a cancelled search continue through the remaining sources', async () => {
    const controller = new AbortController();
    useSources.setState({ sources });
    vi.mocked(nativeJson).mockImplementationOnce(async () => {
      controller.abort();
      return { tracks: [] };
    });
    await expect(resolveExternal(track, { signal: controller.signal })).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(nativeJson).toHaveBeenCalledTimes(1);
  });

  it('keeps the upgrade indicator until both lookup and handoff finish', () => {
    const finishHandoff = beginLosslessRace(track.videoId);
    const finishSearch = beginLosslessRace(track.videoId);
    finishSearch();
    expect(racingLossless.getState().videoIds.has(track.videoId)).toBe(true);
    finishHandoff();
    expect(racingLossless.getState().videoIds.has(track.videoId)).toBe(false);
    const stale = beginLosslessRace(track.videoId);
    clearSourceCaches();
    const latest = beginLosslessRace(track.videoId);
    stale();
    expect(racingLossless.getState().videoIds.has(track.videoId)).toBe(true);
    latest();
  });
});
describe('Android repository compatibility', () => {
  it('negotiates the supplied add-on’s exact lowercase quality values', () => {
    expect(sourceParams(bluebit, 'LOSSLESS').quality).toBe('lossless');
    expect(sourceParams(bluebit, 'HIGH').quality).toBe('high');
    expect(sourceParams(bluebit, 'LOW').quality).toBe('low');
  });
  it('lets the requested quality override a manifest default', () => {
    const source = {
      ...bluebit,
      manifest: { ...bluebit.manifest!, settings: [{ key: 'quality', default: 'high' }] },
    };
    expect(sourceParams(source, 'LOSSLESS').quality).toBe('LOSSLESS');
  });
  it('keeps custom settings alongside quality negotiation', () => {
    expect(
      sourceParams({ ...bluebit, settings: { region: 'us', quality: 'high' } }, 'LOSSLESS'),
    ).toEqual({
      region: 'us',
      quality: 'high',
    });
  });
  it('reads arbitrary module categories and drops artwork/testing and duplicate IDs', () => {
    const module = { id: 'music', name: 'Music', download: 'music.js' };
    expect(
      parseIndex({
        'category:music': [module],
        'category:custom': [module, { id: 'custom', name: 'Custom', download: 'custom.js' }],
        'category:testing': [{ id: 'test', download: 'test.js' }],
        'category:artworks': [{ id: 'art', download: 'art.js' }],
      }).map((m) => m.id),
    ).toEqual(['music', 'custom']);
  });
  it('normalizes an add-on manifest address while preserving access parameters', () => {
    expect(normalizeSourceUrl(' https://example.com/addon/manifest.json?key=123#ignored ')).toBe(
      'https://example.com/addon?key=123',
    );
    expect(() => normalizeSourceUrl('file:///C:/secret')).toThrow();
  });
  it('accepts the supplied add-on manifest shape', async () => {
    vi.mocked(nativeJson).mockResolvedValueOnce(bluebit.manifest);
    const source = await identifySource(bluebit.url);
    expect(source.kind).toBe('addon');
    expect(source.manifest?.id).toBe('com.8spine.tidal-deezer');
  });
  it('does not turn a manifest tier label into a fabricated codec', () => {
    const stream = parseStream(
      { url: 'https://example.com/audio', quality: 'HI_RES_LOSSLESS' },
      'Source',
    );
    expect(stream.codec).toBeNull();
    expect(stream.bitDepth).toBeNull();
    expect(stream.quality).toBe('HI_RES_LOSSLESS');
  });
  it('routes a declared DASH transport separately from its FLAC audio codec', () => {
    expect(
      parseStream(
        {
          url: 'https://example.com/track',
          codec: 'flac',
          container: 'dash',
          sampleRate: 96,
          bitDepth: 24,
        },
        'Source',
      ),
    ).toMatchObject({ manifest: 'dash', codec: 'flac', sampleRateHz: 96000, bitDepth: 24 });
  });
  it('rejects encrypted streams rather than offering them to the audio element', () => {
    expect(() =>
      parseStream({ url: 'https://example.com/a', encrypted: 'widevine' }, 'Source'),
    ).toThrow(/encrypted/);
    expect(() => parseStream({ url: 'https://example.com/a', drm: true }, 'Source')).toThrow(
      /encrypted/,
    );
    expect(() =>
      parseStream({ url: 'https://example.com/a', encrypted: false }, 'Source'),
    ).not.toThrow();
  });
  it('keeps a stream lookup’s track ID inside one URL segment', async () => {
    const track = {
      videoId: 'bcsrc:1',
      sourceId: 'source',
      nativeId: 'tidal:a/b?c=d',
      sourceName: 'Source',
    } as SourceTrack;
    vi.mocked(nativeJson).mockResolvedValueOnce({
      url: 'https://cdn.example.com/a.flac',
      codec: 'flac',
    });
    await resolveSourceTrack(track);
    const called = new URL(String(vi.mocked(nativeJson).mock.calls[0]?.[0]));
    expect(called.pathname).toContain('tidal%3Aa%2Fb%3Fc%3Dd');
    expect(called.searchParams.get('quality')).toBe('lossless');
  });
  it('does not play a queued source after it has been disabled', async () => {
    useSources.setState({ sources: [{ ...bluebit, enabled: false }] });
    await expect(
      resolveSourceTrack({ sourceId: 'source', videoId: 'bcsrc:1' } as SourceTrack),
    ).rejects.toThrow(/disabled/);
  });
});

it('rechecks a source manifest before downloading a persisted track', async () => {
  useSources.setState({
    sources: [{ ...bluebit, manifest: { ...bluebit.manifest!, allowDownloads: false } }],
  });
  await expect(
    resolveExternal(
      { sourceId: 'source', videoId: 'bcsrc:1', allowDownloads: true } as SourceTrack,
      {
        forDownload: true,
      },
    ),
  ).rejects.toThrow(/does not allow downloads/);
  expect(nativeJson).not.toHaveBeenCalled();
});

it('retries lossless matching by hand after a revert, even with automatic sources off', async () => {
  const track = {
    videoId: 'youtube-track',
    title: 'Test Song',
    artists: [{ name: 'Test Artist', id: null }],
    durationSec: 180,
    explicit: false,
    album: null,
  } as Track;
  useSources.setState({ preferSources: false });
  setOriginalBypassed(track.videoId, true);
  requestQualityUpgrade(track.videoId);
  expect(isOriginalBypassed(track.videoId)).toBe(false);
  vi.mocked(nativeJson)
    .mockResolvedValueOnce({
      tracks: [{ id: 'match', title: 'Test Song', artist: 'Test Artist', duration: 180 }],
    })
    .mockResolvedValueOnce({ url: 'https://cdn.example.com/test.flac', codec: 'flac' });

  await expect(resolveExternal(track, { quality: 'LOW' })).resolves.toMatchObject({
    codec: 'flac',
  });
  expect(
    new URL(String(vi.mocked(nativeJson).mock.calls[0]?.[0])).searchParams.get('quality'),
  ).toBe('lossless');
  // A manual retry leaves the automatic playback preference unchanged.
  expect(useSources.getState().preferSources).toBe(false);
  await expect(resolveExternal(track)).resolves.toBeNull();
});

it('cancels a pending manual upgrade when the listener reverts', async () => {
  requestQualityUpgrade('youtube-track');
  setOriginalBypassed('youtube-track', true);
  await expect(resolveExternal({ videoId: 'youtube-track' } as Track)).resolves.toBeNull();
  expect(nativeJson).not.toHaveBeenCalled();
});

describe('v1.10 addon parity', () => {
  const track = {
    videoId: 'youtube-track',
    title: 'Test Song',
    artists: [{ name: 'Test Artist', id: null }],
    durationSec: 180,
    explicit: false,
    album: null,
  } as Track;

  it('sends BitChord/v1.10 User-Agent and Accept headers on addon manifest, search, and stream requests', async () => {
    vi.mocked(nativeJson)
      .mockResolvedValueOnce(bluebit.manifest)
      .mockResolvedValueOnce({
        tracks: [{ id: 't1', title: 'Test Song', artist: 'Test Artist', duration: 180 }],
      })
      .mockResolvedValueOnce({ url: 'https://cdn.example.com/t1.flac', codec: 'flac' });
    await inspectSource(bluebit);
    await resolveExternal(track);
    expect(vi.mocked(nativeJson).mock.calls).toHaveLength(3);
    for (const [, init] of vi.mocked(nativeJson).mock.calls) {
      expect(init).toMatchObject({
        headers: {
          Accept: 'application/json',
          'User-Agent': 'BitChord/v1.10',
        },
      });
    }
  });

  it('sends title and artist params during resolveExternal while omitting them in typed searchSources', async () => {
    vi.mocked(nativeJson)
      .mockResolvedValueOnce({
        tracks: [{ id: 't1', title: 'Test Song', artist: 'Test Artist', duration: 180 }],
      })
      .mockResolvedValueOnce({ url: 'https://cdn.example.com/t1.flac', codec: 'flac' })
      .mockResolvedValueOnce({ tracks: [] });
    await resolveExternal(track);
    const resolveSearchUrl = new URL(String(vi.mocked(nativeJson).mock.calls[0]?.[0]));
    expect(resolveSearchUrl.searchParams.get('title')).toBe('Test Song');
    expect(resolveSearchUrl.searchParams.get('artist')).toBe('Test Artist');

    await searchSources('Test Song');
    const typedSearchUrl = new URL(String(vi.mocked(nativeJson).mock.calls[2]?.[0]));
    expect(typedSearchUrl.searchParams.get('q')).toBe('Test Song');
    expect(typedSearchUrl.searchParams.has('title')).toBe(false);
    expect(typedSearchUrl.searchParams.has('artist')).toBe(false);
  });

  it('retries HTTP 429 with Retry-After on addon requests while inspectSource surfaces 429 immediately', async () => {
    vi.mocked(nativeJson).mockRejectedValueOnce(
      Object.assign(new Error('HTTP 429'), { status: 429, retryAfter: '2' }),
    );
    const health = await inspectSource(bluebit);
    expect(health.health.ok).toBe(false);
    expect(health.health.text).toContain('rate limiting');
    expect(nativeJson).toHaveBeenCalledTimes(1);

    vi.useFakeTimers();
    try {
      vi.mocked(nativeJson)
        .mockRejectedValueOnce(Object.assign(new Error('HTTP 429'), { status: 429, retryAfter: '1' }))
        .mockResolvedValueOnce({
          tracks: [{ id: 't1', title: 'Test Song', artist: 'Test Artist', duration: 180 }],
        });
      const pending = searchSource(bluebit, 'Test Song');
      await vi.advanceTimersByTimeAsync(1000);
      const rows = await pending;
      expect(rows).toHaveLength(1);
      expect(nativeJson).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('parses DASH format, quality-text specs, 1411 kbps bitrate, .flac extension and audio/flac mimeType', () => {
    const dashStream = parseStream(
      {
        url: 'https://im-fa.manifest.tidal.com/1/manifests/abc',
        format: 'dash',
        quality: 'Tidal · Hi-Res FLAC (DASH) 24-bit 96 kHz',
        streamQuality: '[Tidal] HI_RES_LOSSLESS',
      },
      'Tidal',
    );
    expect(dashStream).toMatchObject({
      manifest: 'dash',
      codec: null,
      bitDepth: 24,
      sampleRateHz: 96000,
    });

    expect(
      parseStream(
        { url: 'https://cdn.example.com/audio', codec: 'flac', bitrate: 1411 },
        'Source',
      ).bitrateKbps,
    ).toBe(1411);

    expect(
      parseStream({ url: 'https://cdn.example.com/track.flac?token=1' }, 'Source').codec,
    ).toBe('flac');

    expect(
      parseStream(
        { url: 'https://cdn.example.com/stream', mimeType: 'audio/flac' },
        'Source',
      ).codec,
    ).toBe('flac');

    expect(
      parseStream(
        { url: 'https://cdn.example.com/stream', quality: '320 kbps' },
        'Source',
      ).bitrateKbps,
    ).toBe(320);
  });

  it('accepts DASH Hi-Res FLAC, unlabeled HI_RES_LOSSLESS, bare URLs, and string or omitted durations', async () => {
    for (const [row, streamRow] of [
      [
        { id: 'dash', title: 'Test Song', artist: 'Test Artist', duration: '180' },
        {
          url: 'https://im-fa.manifest.tidal.com/1/manifests/abc',
          format: 'dash',
          quality: 'Tidal · Hi-Res FLAC (DASH)',
          streamQuality: '[Tidal] HI_RES_LOSSLESS',
        },
      ],
      [
        { id: 'unlabeled', title: 'Test Song', artist: 'Test Artist' },
        { url: 'https://cdn.example.com/audio', quality: 'HI_RES_LOSSLESS' },
      ],
      [
        { id: 'bare', title: 'Test Song', artist: 'Test Artist', duration: 180 },
        { url: 'https://cdn.example.com/audio' },
      ],
    ] as const) {
      clearSourceCaches();
      vi.mocked(nativeJson)
        .mockResolvedValueOnce({ tracks: [row] })
        .mockResolvedValueOnce(streamRow);
      const resolved = await resolveExternal(track);
      expect(resolved?.url).toBe(streamRow.url);
    }
  });

  it('uses 320 kbps addon fallback over YouTube and refuses 128 kbps downgrade', async () => {
    vi.mocked(nativeJson)
      .mockResolvedValueOnce({
        tracks: [{ id: 'mp3-320', title: 'Test Song', artist: 'Test Artist', duration: 180 }],
      })
      .mockResolvedValueOnce({
        url: 'https://cdn.example.com/song.mp3',
        codec: 'mp3',
        bitrate: 320,
      });
    await expect(resolveExternal(track)).resolves.toMatchObject({
      codec: 'mp3',
      bitrateKbps: 320,
    });

    clearSourceCaches();
    vi.mocked(nativeJson)
      .mockResolvedValueOnce({
        tracks: [{ id: 'mp3-128', title: 'Test Song', artist: 'Test Artist', duration: 180 }],
      })
      .mockResolvedValueOnce({
        url: 'https://cdn.example.com/song128.mp3',
        codec: 'mp3',
        bitrate: 128,
      });
    await expect(resolveExternal(track)).resolves.toBeNull();
  });

  it('survives pruneSourceCaches while resolving matches', async () => {
    const rows = Array.from({ length: 70 }, (_, i) => ({
      id: `t${i}`,
      title: 'Test Song',
      artist: 'Test Artist',
      duration: 180,
    }));
    vi.mocked(nativeJson)
      .mockResolvedValueOnce({ tracks: rows })
      .mockImplementation(async (url) => {
        if (String(url).includes('/stream/')) {
          pruneSourceCaches();
          return { url: 'https://cdn.example.com/t.flac', codec: 'flac' };
        }
        return { tracks: [] };
      });
    sourceTracks.clear();
    await expect(resolveExternal(track)).resolves.toMatchObject({ codec: 'flac' });
  });

  it('prefers /stream/{id} before falling back to streamURL, and skips /stream when omitted from manifest', async () => {
    const rowTrack: SourceTrack = {
      videoId: 'bcsrc:source:t1',
      title: 'Test Song',
      artists: [{ name: 'Test Artist', id: null }],
      album: null,
      durationSec: 180,
      explicit: false,
      thumbnail: null,
      index: null,
      plays: null,
      sourceId: 'source',
      nativeId: 't1',
      sourceName: 'BluBit',
      format: 'mp3',
      quality: 'HIGH',
      streamURL: 'https://cdn.example.com/inline.mp3',
      allowDownloads: true,
    };

    vi.mocked(nativeJson).mockResolvedValueOnce({
      url: 'https://cdn.example.com/full.flac',
      codec: 'flac',
    });
    await expect(resolveSourceTrack(rowTrack)).resolves.toMatchObject({
      url: 'https://cdn.example.com/full.flac',
      codec: 'flac',
    });

    clearSourceCaches();
    vi.mocked(nativeJson).mockRejectedValueOnce(new Error('stream unavailable'));
    await expect(resolveSourceTrack(rowTrack)).resolves.toMatchObject({
      url: 'https://cdn.example.com/inline.mp3',
      codec: 'mp3',
    });

    clearSourceCaches();
    useSources.setState({
      sources: [{ ...bluebit, manifest: { id: 'inline-only', resources: ['search'] } }],
    });
    vi.mocked(nativeJson).mockClear();
    await expect(resolveSourceTrack(rowTrack)).resolves.toMatchObject({
      url: 'https://cdn.example.com/inline.mp3',
    });
    expect(nativeJson).not.toHaveBeenCalled();
  });
});
