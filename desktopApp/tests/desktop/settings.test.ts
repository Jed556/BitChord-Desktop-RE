// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('@/desktop/api', () => ({
  desktop: true,
  invoke: vi.fn(),
  nativeRequest: vi.fn(),
  nativeJson: vi.fn(),
  readStore: vi.fn(async () => null),
  writeStore: vi.fn(async () => {}),
}));
vi.mock('@/state/player', () => ({
  getAudio: vi.fn(),
  usePlayer: { getState: () => ({}), subscribe: vi.fn() },
}));
import {
  DEFAULT_PREFERENCES,
  validatePreferences,
  currentQuality,
  isMeteredConnection,
  useDesktopPreferences,
  usePlatformStatus,
  initDesktopPreferences,
} from '@/desktop/preferences';
import { normalizationGain, dynamicCurve } from '@/desktop/audioEffects';
import { quietRanges } from '@/desktop/silence';
import { waveformOffset } from '@/desktop/musicVersions';
import { aggregateListening, type ListeningEvent } from '@/desktop/listeningStats';
import { parseSignatures } from '@/desktop/artistSignatures';
import { translateTtml } from '@/desktop/translatedLyrics';
import { nativeJson, invoke, nativeRequest, readStore, writeStore } from '@/desktop/api';
import { scrobbleThreshold } from '@/desktop/scrobbling';
import { awaitNative, nativeBridge, nativeProviderFetch } from '@/desktop/nativeBridge';
import type { Track } from '@/data/music/types';
const track: Track = {
  videoId: 'local:test',
  title: 'Test',
  artists: [
    { name: 'A', id: null },
    { name: 'B', id: null },
  ],
  album: { name: 'Album', id: null },
  thumbnail: null,
  explicit: false,
  index: null,
  plays: null,
  durationSec: 180,
};
beforeEach(() => {
  vi.clearAllMocks();
  useDesktopPreferences.setState({ values: validatePreferences(null) });
  usePlatformStatus.setState({
    status: { metered: false, outputName: 'Test', outputKind: 'speaker' },
  });
});
afterEach(() => vi.useRealTimers());
describe('mobile preferences and network cost', () => {
  it('migrates the mesh choice without changing existing artwork preferences', () => {
    const migrated = validatePreferences({ legacyMeshGradient: true, fullBleedArtwork: true });
    expect(migrated.playerTheme).toBe('legacy');
    expect(migrated.fullBleedArtwork).toBe(true);
    expect(migrated.fullBleedDetailArtwork).toBe(false);
    expect(migrated.disableBlendEffects).toBe(false);
    expect(migrated.glassPerformance).toBe(false);
    expect(migrated.canvasWithAnimatedCover).toBe(false);
    expect(validatePreferences({}).spotifyCanvasBackground).toBe(true);
    expect(validatePreferences({ spotifyCanvasBackground: false }).spotifyCanvasBackground).toBe(
      false,
    );
    expect(migrated.automixArtTransition).toBe(true);
    expect(migrated.automixMiniArtTransition).toBe(true);
    expect(validatePreferences({ automixArtTransition: false }).automixArtTransition).toBe(false);
    expect(validatePreferences({ automixMiniArtTransition: 'no' }).automixMiniArtTransition).toBe(
      true,
    );
    expect(validatePreferences({ canvasWithAnimatedCover: true }).canvasWithAnimatedCover).toBe(
      true,
    );
    expect(validatePreferences({ canvasWithAnimatedCover: 'yes' }).canvasWithAnimatedCover).toBe(
      false,
    );
    expect(
      validatePreferences({ playerTheme: 'simple', legacyMeshGradient: true }).playerTheme,
    ).toBe('simple');
    expect(validatePreferences({ playerTheme: 'unknown' }).playerTheme).toBe('default');
  });
  it('loads native settings before replacing the renderer cache', async () => {
    vi.mocked(readStore).mockResolvedValueOnce({
      wifiQuality: 'HIGH',
      hideRecents: true,
      signatureApiUrl: 'https://example.test?token=private',
    });
    await initDesktopPreferences();
    expect(useDesktopPreferences.getState().values.wifiQuality).toBe('HIGH');
    expect(useDesktopPreferences.getState().values.hideRecents).toBe(true);
    expect(JSON.parse(localStorage.getItem('bitchord:desktop-preferences')!).wifiQuality).toBe(
      'HIGH',
    );
    expect(writeStore).not.toHaveBeenCalled();
    expect(useDesktopPreferences.getState().values.signatureApiUrl).toContain('private');
    expect(localStorage.getItem('bitchord:desktop-preferences')).not.toContain('private');
  });
  it('rejects corrupt values and clamps audio controls without sharing the defaults array', () => {
    const p = validatePreferences({
      wifiQuality: 'INVALID',
      downloadQuality: 'unsupported',
      equalizerBands: [-25, 25, NaN, 0, 0, 0, 0],
      audioCacheLimitMb: -1,
      performanceRefreshRate: 10000,
      swipeToPlayNext: true,
      skipSilence: 'true',
    });
    expect(p.wifiQuality).toBe('LOSSLESS');
    expect(p.downloadQuality).toBe('LOSSLESS');
    expect(p.audioCacheLimitMb).toBe(512);
    expect(p.equalizerBands).toEqual([-12, 12, 0, 0, 0, 0, 0]);
    expect(p.skipSilence).toBe(false);
    expect(p).not.toHaveProperty('performanceRefreshRate');
    expect(p).not.toHaveProperty('highPerformanceMode');
    expect(p).not.toHaveProperty('swipeToPlayNext');
    p.equalizerBands[0] = 8;
    expect(DEFAULT_PREFERENCES.equalizerBands[0]).toBe(0);
    expect(validatePreferences({ audioCacheLimitMb: 0 }).audioCacheLimitMb).toBe(0);
    expect(validatePreferences({ audioCacheLimitMb: 99999 }).audioCacheLimitMb).toBe(10240);
  });
  it('uses the OS metered status to determine network quality', () => {
    useDesktopPreferences.setState({
      values: validatePreferences({
        wifiQuality: 'HIGH',
        cellularQuality: 'LOW',
        connectionProfile: 'metered',
      }),
    });
    expect(useDesktopPreferences.getState().values).not.toHaveProperty('connectionProfile');
    usePlatformStatus.setState({
      status: { metered: true, outputName: 'Test', outputKind: 'unknown' },
    });
    expect(isMeteredConnection()).toBe(true);
    expect(currentQuality()).toBe('LOW');
    usePlatformStatus.setState({
      status: { metered: false, outputName: 'Test', outputKind: 'unknown' },
    });
    expect(isMeteredConnection()).toBe(false);
    expect(currentQuality()).toBe('HIGH');
    usePlatformStatus.setState({
      status: { metered: null, outputName: 'Test', outputKind: 'unknown' },
    });
    expect(isMeteredConnection()).toBeNull();
    expect(currentQuality()).toBe('HIGH');
  });
});
describe('audio behavior', () => {
  it('honors the mobile scrobble duration floor and the first timing threshold', () => {
    const config = { minDuration: 30, delayPercent: 50, maxDelay: 180 };
    expect(scrobbleThreshold(30, config)).toBe(Infinity);
    expect(scrobbleThreshold(200, config)).toBe(100);
    expect(scrobbleThreshold(500, config)).toBe(180);
  });
  it('attenuates known loud tracks and preserves unknown metadata and speaker bypass', () => {
    expect(normalizationGain(6, true, false, true)).toBeCloseTo(0.5012, 3);
    expect(normalizationGain(null, true, false, false)).toBe(1);
    expect(normalizationGain(6, true, true, true)).toBe(1);
    expect(normalizationGain(-6, true, false, false)).toBe(1);
    expect(normalizationGain(6, false, false, false)).toBe(1);
  });
  it('keeps a flat dynamic EQ neutral and bounds extreme curves', () => {
    expect(dynamicCurve(0, 0, 1).every((n) => n === 0)).toBe(true);
    expect(dynamicCurve(12, 12, 2).every((n) => n >= -12 && n <= 12)).toBe(true);
  });
  it('skips sustained silence with safety margins, but preserves short pauses and sound in either channel', () => {
    const left = new Float32Array(2000).fill(0.1),
      right = left.slice();
    left.fill(0, 400, 1400);
    right.fill(0, 400, 1400);
    const ranges = quietRanges([left, right], 1000);
    expect(ranges).toHaveLength(1);
    expect(ranges[0]?.start).toBeCloseTo(0.48);
    expect(ranges[0]?.end).toBeCloseTo(1.32);
    right[800] = 0.2;
    expect(quietRanges([left, right], 1000)).toHaveLength(1);
    expect(quietRanges([new Float32Array(200)], 1000)).toEqual([]);
  });
  it('aligns a replacement with a longer intro and refuses a flat ambiguous signal', () => {
    let seed = 31;
    const source = Float32Array.from({ length: 400 }, () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    });
    const replacement = new Float32Array(430);
    replacement.set(source, 30);
    expect(waveformOffset(source, replacement).offset).toBe(3);
    expect(waveformOffset(source, replacement).confidence).toBeCloseTo(1);
    expect(waveformOffset(new Float32Array(400), new Float32Array(400)).offset).toBe(0);
  });
});
describe('Replay, signatures and translated lyrics', () => {
  it('aggregates actual listening and splits time among collaborating artists', () => {
    const events: ListeningEvent[] = [
      { id: '1', track, startedAt: 1, listenedMs: 30000, counted: true },
      { id: '2', track, startedAt: 2, listenedMs: 10000, counted: false },
    ];
    const total = aggregateListening(events);
    expect(total.ms).toBe(40000);
    expect(total.plays).toBe(1);
    expect(total.songs[0]?.plays).toBe(1);
    expect(total.artists).toEqual([
      ['A', 20000],
      ['B', 20000],
    ]);
    expect(total.albums).toEqual([['Album', 40000]]);
  });
  it('prefers a known-license signature and ignores non-web assets', () => {
    expect(
      parseSignatures({
        signatures: [
          { asset: 'javascript:alert(1)', license: { status: 'known' } },
          { asset: 'https://example.com/review.svg', license: { status: 'requires_review' } },
          { asset: 'https://example.com/known.png', license: { status: 'known' } },
        ],
      })?.url,
    ).toBe('https://example.com/known.png');
    expect(parseSignatures({ matches: [] })).toBeNull();
  });
  it('embeds translated lines into TTML with matching namespace keys', async () => {
    vi.mocked(nativeJson).mockResolvedValue([[['Bonjour\nMonde', 'Hello\nWorld']]]);
    const result = await translateTtml(
      '<tt xmlns="http://www.w3.org/ns/ttml"><body><div><p begin="0s" end="1s">Hello</p><p begin="1s" end="2s">World</p></div></body></tt>',
      'fr',
    );
    const document = new DOMParser().parseFromString(result, 'application/xml');
    expect(document.querySelector('parsererror')).toBeNull();
    expect(document.getElementsByTagName('translation')[0]?.getAttribute('xml:lang')).toBe('fr');
    expect(document.getElementsByTagName('text')[0]?.textContent).toBe('Bonjour');
    expect(document.getElementsByTagName('p')[1]?.getAttribute('itunes:key')).toBe(
      'desktop-line-1',
    );
  });
  it('preserves source TTML if a translation response loses line boundaries', async () => {
    vi.mocked(nativeJson).mockResolvedValue([[['Un seul vers']]]);
    const original = '<tt><body><p>Hello</p><p>World</p></body></tt>';
    expect(await translateTtml(original, 'fr')).toBe(original);
  });
});
describe('portable native provider contract', () => {
  it('adopts background account discovery without another native auth read', async () => {
    const { bridge } = await nativeBridge();
    const listener = vi.fn();
    const unsubscribe = bridge.subscribe(listener);
    vi.mocked(invoke).mockClear();
    const data = {
      browserSignedIn: true,
      connected: true,
      signedIn: true,
      accounts: [],
      active: { id: '2:own' },
      problem: null,
    };
    window.dispatchEvent(new CustomEvent('bitchord:youtube-auth', { detail: data }));
    expect(listener).toHaveBeenCalledWith({ event: 'yt.authState', data });
    expect(invoke).not.toHaveBeenCalled();
    unsubscribe();
    listener.mockClear();
    window.dispatchEvent(new CustomEvent('bitchord:youtube-auth', { detail: data }));
    expect(listener).not.toHaveBeenCalled();
  });
  it('uses native IPC and keeps the auth flag outside the HTTP request', async () => {
    const { bridge, info } = await nativeBridge();
    expect(bridge.transport).toBe('native');
    expect(info.browser).toBe('native');
    vi.mocked(invoke).mockResolvedValue({
      status: 200,
      body: '{}',
      headers: {},
      bodyEncoding: 'text',
    });
    await bridge.call('yt.fetch', {
      url: 'https://music.youtube.com/youtubei/v1/browse',
      auth: true,
    });
    expect(invoke).toHaveBeenCalledWith('desktop_youtube_fetch', {
      request: { url: 'https://music.youtube.com/youtubei/v1/browse', auth: undefined },
      auth: true,
    });
  });
  it('honors abort and timeout even when a native operation is still pending', async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const work = awaitNative(new Promise(() => {}), { signal: controller.signal });
    controller.abort();
    await expect(work).rejects.toMatchObject({ name: 'AbortError' });
    const timeout = awaitNative(new Promise(() => {}), { timeoutMs: 15 });
    const check = expect(timeout).rejects.toMatchObject({ code: 'timeout' });
    await vi.advanceTimersByTimeAsync(15);
    await check;
    expect(vi.getTimerCount()).toBe(0);
  });
  it('keeps SABR request bytes intact', async () => {
    vi.mocked(invoke).mockResolvedValue({
      status: 200,
      body: 'ok',
      headers: {},
      bodyEncoding: 'text',
    });
    await nativeProviderFetch('https://rr1.example.googlevideo.com/videoplayback', {
      method: 'POST',
      body: new Uint8Array([0, 128, 255, 13]),
    });
    expect(invoke).toHaveBeenCalledWith(
      'desktop_youtube_fetch',
      expect.objectContaining({
        request: expect.objectContaining({ body: 'AID/DQ==', bodyEncoding: 'base64' }),
      }),
    );
  });
  it('recreates binary native responses for the provider SDK', async () => {
    vi.mocked(invoke).mockResolvedValue({
      status: 200,
      body: btoa('bytes'),
      headers: { 'content-type': 'application/octet-stream' },
      bodyEncoding: 'base64',
    });
    const result = await nativeProviderFetch('https://www.youtube.com/iframe_api');
    expect(await result.text()).toBe('bytes');
    expect(result.headers.get('content-type')).toBe('application/octet-stream');
    expect(nativeRequest).not.toHaveBeenCalled();
  });
});
