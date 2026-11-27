import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Track } from '@/data/music/types';

const mocks = vi.hoisted(() => ({
  resolvePlaybackAudio: vi.fn(async (): Promise<any> => null),
  resolveExternal: vi.fn(async (): Promise<any> => null),
  rejectPlaybackStream: vi.fn(),
  resolvePlayer: vi.fn(),
  probe: vi.fn(async () => null),
  rememberPlaybackStream: vi.fn(),
  playbackStreams: new Map(),
}));
vi.mock('@/desktop/sources', () => mocks);
vi.mock('@/desktop/api', () => ({ mediaUrl: async (url: string) => url, invoke: mocks.probe }));
vi.mock('@/playback/youtube/innertube', () => ({
  getInnertube: async () => ({}),
  getSignedInnertube: vi.fn(),
}));
vi.mock('@/playback/youtube/botguard', () => ({ botguard: { init: async () => {} } }));
vi.mock('@/playback/youtube/resolver', () => ({
  CLIENT_ATTEMPTS: 1,
  resolvePlayer: mocks.resolvePlayer,
  excludeClient: vi.fn(),
  usesWebPo: () => false,
  UnplayableError: class extends Error {},
}));
vi.mock('shaka-player/dist/shaka-player.compiled', () => ({
  default: {
    polyfill: { installAll() {} },
    net: { NetworkingEngine: { registerScheme() {}, PluginPriority: {} }, HttpFetchPlugin: {} },
    util: { Error: class extends Error {} },
    Player: class {
      static isBrowserSupported = () => true;
      audio!: HTMLAudioElement;
      configure() {}
      async attach(audio: HTMLAudioElement) {
        this.audio = audio;
      }
      addEventListener() {}
      async unload() {}
      async load() {
        Object.defineProperty(this.audio, 'readyState', { configurable: true, value: 3 });
      }
      getVariantTracks() {
        return [{ audioCodec: 'mp4a', originalAudioId: '140', bandwidth: 128000, active: true }];
      }
      seekRange() {
        return { end: 180 };
      }
    },
  },
}));
import { SupersededError, YouTubeEngine } from '@/playback/youtube/engine';

const track = { videoId: 'song', title: 'Song', artists: [], durationSec: 180 } as unknown as Track;
const stream = {
  url: 'https://audio.example/better.flac',
  headers: {},
  codec: 'flac',
  container: 'flac',
  sampleRateHz: 96000,
  bitDepth: 24,
  bitrateKbps: null,
  quality: 'LOSSLESS',
  sourceName: 'Better',
  manifest: null,
  mimeType: null,
} as const;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.resolvePlaybackAudio.mockReset().mockResolvedValue(null);
  mocks.resolveExternal.mockReset().mockResolvedValue(null);
  vi.stubGlobal('HTMLMediaElement', { HAVE_FUTURE_DATA: 3 });
  mocks.resolvePlayer.mockResolvedValue({
    videoId: 'song',
    client: 'test',
    signed: false,
    yt: { session: {} },
    info: {
      basic_info: { title: 'Song', duration: 180 },
      streaming_data: {
        adaptive_formats: [
          { has_audio: true, has_video: false, url: stream.url, decipher: async () => stream.url },
        ],
      },
      toDash: async () => '<MPD/>',
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

function audio() {
  const element = document.createElement('audio');
  element.pause = vi.fn();
  element.play = vi.fn(async () => {});
  element.load = vi.fn();
  return element;
}

it('starts YouTube using the fast source path instead of waiting for an add-on lookup', async () => {
  const element = audio();
  const engine = new YouTubeEngine(element);
  await expect(engine.load('song', { hint: track })).resolves.toMatchObject({
    videoId: 'song',
    stream: { mode: 'direct' },
  });
  if (import.meta.env.VITE_DESKTOP === '1')
    expect(mocks.resolvePlaybackAudio).toHaveBeenCalledWith(track, { fastStart: true });
  expect(mocks.resolveExternal).not.toHaveBeenCalled();
  expect(element.play).toHaveBeenCalledOnce();
  await engine.stop();
});

it('does not mark an external stream ready when only its metadata has arrived', async () => {
  const element = audio();
  element.load = vi.fn(() => {
    if (element.src) element.dispatchEvent(new Event('loadedmetadata'));
  });
  const engine = new YouTubeEngine(element);
  let finished = false;
  const loading = engine.load('song', { hint: track, stream, autoplay: false }).then((loaded) => {
    finished = true;
    return loaded;
  });
  await vi.waitFor(() => expect(element.src).toBe(stream.url));
  expect(finished).toBe(false);
  Object.defineProperty(element, 'readyState', { value: 3 });
  element.dispatchEvent(new Event('canplay'));
  await expect(loading).resolves.toMatchObject({ stream: { mode: 'addon', codec: 'flac' } });
  expect(element.play).not.toHaveBeenCalled();
  await engine.stop();
});

it('rejects decoded preview audio before autoplay', async () => {
  const element = audio();
  Object.defineProperty(element, 'readyState', { configurable: true, value: 3 });
  Object.defineProperty(element, 'duration', { configurable: true, value: 30 });
  element.load = vi.fn(() => {
    if (element.src) queueMicrotask(() => element.dispatchEvent(new Event('loadedmetadata')));
  });
  const engine = new YouTubeEngine(element);
  await expect(
    engine.load('song', { hint: track, stream: { ...stream, expectedDurationSec: 180 } }),
  ).rejects.toMatchObject({ sourceDurationMismatch: true });
  expect(element.play).not.toHaveBeenCalled();
  await engine.stop();
});

it.runIf(import.meta.env.VITE_DESKTOP === '1')(
  'tries another source after the decoded duration rejects a preview',
  async () => {
    const element = audio();
    Object.defineProperty(element, 'readyState', { configurable: true, value: 3 });
    element.load = vi.fn(() => {
      if (!element.src) return;
      Object.defineProperty(element, 'duration', {
        configurable: true,
        value: element.src.includes('preview') ? 30 : 180,
      });
      queueMicrotask(() => element.dispatchEvent(new Event('loadedmetadata')));
    });
    const preview = {
      ...stream,
      url: 'https://audio.example/preview.flac',
      expectedDurationSec: 180,
    };
    mocks.resolvePlaybackAudio.mockResolvedValueOnce(preview);
    mocks.resolveExternal.mockResolvedValueOnce({ ...stream, expectedDurationSec: 180 });
    const engine = new YouTubeEngine(element);
    await expect(engine.load('song', { hint: track })).resolves.toMatchObject({
      stream: { mode: 'addon' },
    });
    expect(mocks.rejectPlaybackStream).toHaveBeenCalledWith(preview);
    expect(element.play).toHaveBeenCalledOnce();
    await engine.stop();
  },
);

it('cancels a replacement waiting for metadata as soon as its deck is stopped', async () => {
  const element = audio();
  const engine = new YouTubeEngine(element);
  const loading = engine.load('song', { hint: track, stream, autoplay: false });
  await vi.waitFor(() => expect(element.src).toBe(stream.url));
  const failure = expect(loading).rejects.toBeInstanceOf(SupersededError);
  await engine.stop();
  await failure;
  element.dispatchEvent(new Event('loadedmetadata'));
  expect(element.play).not.toHaveBeenCalled();
});
