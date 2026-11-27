// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Track } from '@/data/music/types';
import type { LoadedTrack } from '@/playback/youtube/engine';

const engines = vi.hoisted(
  () =>
    [] as {
      audio: HTMLAudioElement;
      load: ReturnType<typeof vi.fn>;
      stop: ReturnType<typeof vi.fn>;
    }[],
);
const sources = vi.hoisted(() => ({
  resolvePlaybackAudio: vi.fn(async (): Promise<unknown> => null),
  resolveExternal: vi.fn(async (): Promise<unknown> => null),
  isOriginalBypassed: vi.fn(() => false),
  rememberPlaybackStream: vi.fn(),
  beginLosslessRace: vi.fn(() => vi.fn()),
  playbackStreams: new Map(),
  useSources: { getState: () => ({ preferSources: true }) },
}));
const versions = vi.hoisted(() => ({ musicVersion: vi.fn() }));
const automix = vi.hoisted(() => ({ createGraph: vi.fn() }));

vi.mock('@/extension/useExtension', () => ({ extensionQueryKey: ['extension'] }));
vi.mock('@/lib/queryClient', () => ({
  queryClient: { getQueryData: () => ({ info: { capabilities: ['yt'] } }) },
}));
vi.mock('@/playback/youtube/videoDeck', () => ({ followVideo: vi.fn() }));
vi.mock('@/desktop/sources', () => sources);
vi.mock('@/desktop/api', async (original) => ({
  ...(await original<typeof import('@/desktop/api')>()),
  writeStore: vi.fn(async () => {}),
}));
vi.mock('@/playback/automix', () => ({ createAutomixGraph: automix.createGraph, analyzer: {} }));
vi.mock('@/desktop/musicVersions', () => ({
  musicVersion: versions.musicVersion,
  alignedPosition: async (_a: string, _b: string, sec: number) => sec,
}));
vi.mock('@/desktop/deviceLibrary', () => ({
  useDeviceLibrary: { getState: () => ({ local: [], jobs: [] }) },
}));
vi.mock('@/playback/youtube/engine', () => ({
  YouTubeEngine: class {
    load = vi.fn(async (videoId: string, options: { startSec?: number } = {}) => {
      this.audio.currentTime = options.startSec ?? 0;
      return loaded(videoId);
    });
    stop = vi.fn(async () => this.audio.pause());
    constructor(public audio: HTMLAudioElement) {
      engines.push(this);
    }
  },
}));

function track(videoId: string): Track {
  return {
    videoId,
    title: videoId,
    artists: [],
    album: null,
    durationSec: 180,
    explicit: false,
    thumbnail: null,
    index: null,
    plays: null,
  };
}

function loaded(videoId: string): LoadedTrack {
  return {
    videoId,
    title: videoId,
    author: '',
    durationSec: 180,
    thumbnails: [],
    client: 'test',
    format: 'test',
    stream: {
      codec: null,
      itag: null,
      bitrateKbps: null,
      sampleRateHz: null,
      channels: null,
      mode: 'direct',
    },
    loudnessDb: null,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

let player: typeof import('@/state/player');
const source = { title: 'Test', type: 'other' as const };

beforeEach(async () => {
  vi.stubGlobal('HTMLMediaElement', { HAVE_FUTURE_DATA: 3 });
  vi.resetModules();
  engines.length = 0;
  automix.createGraph.mockReset().mockReturnValue(null);
  sources.resolvePlaybackAudio.mockReset().mockResolvedValue(null);
  sources.resolveExternal.mockReset().mockResolvedValue(null);
  sources.isOriginalBypassed.mockReset().mockReturnValue(false);
  sources.playbackStreams.clear();
  versions.musicVersion.mockReset().mockResolvedValue(null);
  localStorage.clear();
  vi.stubGlobal(
    'Audio',
    class {
      constructor() {
        const audio = document.createElement('audio');
        let paused = true;
        Object.defineProperty(audio, 'paused', { get: () => paused });
        Object.defineProperty(audio, 'readyState', { configurable: true, get: () => 3 });
        Object.defineProperty(audio, 'duration', { get: () => 180 });
        audio.play = vi.fn(async () => {
          paused = false;
          audio.dispatchEvent(new Event('playing'));
        });
        audio.pause = vi.fn(() => {
          paused = true;
          audio.dispatchEvent(new Event('pause'));
        });
        return audio;
      }
    },
  );
  player = await import('@/state/player');
  player.usePlayer.setState({ autoplay: false });
  player.usePlayer.getState().playTrack(track('old'), source);
  await vi.waitFor(() =>
    expect(engines[0]?.load, player.usePlayer.getState().error ?? undefined).toHaveBeenCalledTimes(
      1,
    ),
  );
  // Establish an old, paused source before the next track is requested.
  player.usePlayer.setState({ status: 'paused' });
});

afterEach(() => {
  player.usePlayer.setState({ queue: [], index: -1 });
  player.setPartyHooks(null);
  player.usePlayer.getState().seek(0);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('track loading transport', () => {
  it('loads a Home song from an empty queue and replaces it on the next selection', async () => {
    player.usePlayer.setState({ queue: [], index: -1, nowPlaying: null, status: 'idle' });
    const homeSource = { title: 'Recents', type: 'home' as const };
    player.usePlayer.getState().playTrack(track('home-first'), homeSource);
    expect(player.usePlayer.getState().nowPlaying?.videoId).toBe('home-first');
    expect(player.usePlayer.getState().queue[0]?.source).toEqual(homeSource);
    await vi.waitFor(() =>
      expect(engines[0]!.load).toHaveBeenLastCalledWith('home-first', expect.any(Object)),
    );
    player.usePlayer.getState().playTrack(track('home-second'), homeSource);
    await vi.waitFor(() =>
      expect(engines[0]!.load).toHaveBeenLastCalledWith('home-second', expect.any(Object)),
    );
    expect(player.usePlayer.getState().queue.map((entry) => entry.track.videoId)).toEqual([
      'home-second',
    ]);
  });

  it.each([false, true])('loads the selected Library song with shuffle %s', async (shuffle) => {
    const tracks = [track('library-first'), track('library-selected'), track('library-last')];
    const librarySource = { title: 'Library', type: 'library' as const };
    player.usePlayer.setState({ shuffle });
    player.usePlayer.getState().playTracks(tracks, 1, librarySource);
    const state = player.usePlayer.getState();
    expect(state.queue[state.index]?.track.videoId).toBe('library-selected');
    expect(state.queue[state.index]?.source).toEqual(librarySource);
    await vi.waitFor(() =>
      expect(engines[0]!.load).toHaveBeenLastCalledWith('library-selected', expect.any(Object)),
    );
    expect(player.getPlayhead()).toEqual({ sec: 0, paused: true });
  });

  it('releases analysis when AutoMix is disabled while preserving audio, position, queue and restart', async () => {
    const param = () => ({ gain: { setTargetAtTime: vi.fn() } });
    const graph = {
      ctx: { currentTime: 0, resume: vi.fn(async () => {}) },
      master: param(),
      decks: [0, 1].map(() => ({ fader: param(), normalization: param() })),
      dj: { start: vi.fn(), stop: vi.fn(), cancel: vi.fn(), mixing: false },
      releaseAnalysis: vi.fn(),
    };
    // Desktop creates the audio graph on first play, before AutoMix is enabled.
    vi.resetModules();
    engines.length = 0;
    automix.createGraph.mockReset().mockReturnValue(graph);
    player = await import('@/state/player');
    player.usePlayer.setState({ autoplay: false });
    player.usePlayer.getState().playTrack(track('old'), source);
    await vi.waitFor(() => expect(player.usePlayer.getState().status).toBe('paused'));
    const audio = player.getAudio()!;
    await audio.play();
    audio.currentTime = 17;
    const queue = player.usePlayer.getState().queue;
    player.usePlayer.getState().setAutomix(true);
    await vi.waitFor(() => expect(graph.dj.start).toHaveBeenCalledOnce());
    graph.dj.stop.mockClear();
    graph.releaseAnalysis.mockClear();
    player.usePlayer.getState().setAutomix(false);
    expect(graph.dj.stop).toHaveBeenCalledOnce();
    expect(graph.releaseAnalysis).toHaveBeenCalledOnce();
    expect(player.getAudio()).toBe(audio);
    expect(audio.paused).toBe(false);
    expect(audio.currentTime).toBe(17);
    expect(player.usePlayer.getState().queue).toBe(queue);
    player.usePlayer.getState().setAutomix(true);
    await vi.waitFor(() => expect(graph.dj.start).toHaveBeenCalledTimes(2));
    expect(automix.createGraph).toHaveBeenCalledOnce();
    player.usePlayer.getState().setCrossfade(6);
    expect(graph.releaseAnalysis).toHaveBeenCalledTimes(2);
    expect(audio.paused).toBe(false);
    if (import.meta.env.VITE_DESKTOP === '1') {
      player.usePlayer.getState().setAutomix(true);
      await vi.waitFor(() => expect(graph.dj.start).toHaveBeenCalledTimes(3));
      const upgrade = deferred<unknown>();
      sources.resolvePlaybackAudio.mockReturnValueOnce(upgrade.promise);
      player.usePlayer.getState().reloadCurrentTrack();
      await vi.waitFor(() => expect(sources.resolvePlaybackAudio).toHaveBeenCalled());
      graph.releaseAnalysis.mockClear();
      player.usePlayer.getState().setAutomix(false);
      expect(graph.releaseAnalysis).toHaveBeenCalledOnce();
      expect(audio.paused).toBe(false);
      upgrade.resolve(null);
    }
  });

  it.runIf(import.meta.env.VITE_DESKTOP === '1')(
    'prepares the upcoming video before it loads, retaining queue identity',
    async () => {
      const preferences = await import('@/desktop/preferences');
      await preferences.useDesktopPreferences.getState().set({ preferMusicOnly: true });
      const lookup = deferred<Track>();
      versions.musicVersion.mockReturnValueOnce(lookup.promise);
      player.usePlayer
        .getState()
        .playTracks([track('first'), { ...track('video-next'), musicVideo: true }], 0, source);
      await vi.waitFor(() => expect(versions.musicVersion).toHaveBeenCalledOnce());
      const row = player.usePlayer.getState().queue[1]!;
      expect(engines.some((e) => e.load.mock.calls.some(([id]) => id === 'video-next'))).toBe(
        false,
      );
      lookup.resolve(track('catalogue-audio'));
      await vi.waitFor(() =>
        expect(player.usePlayer.getState().queue[1]?.track.videoId).toBe('catalogue-audio'),
      );
      expect(player.usePlayer.getState().queue[1]).toMatchObject({
        entryId: row.entryId,
        tier: row.tier,
        source: row.source,
      });
      player.usePlayer.getState().next();
      await vi.waitFor(() =>
        expect(
          engines.some((e) => e.load.mock.calls.some(([id]) => id === 'catalogue-audio')),
        ).toBe(true),
      );
    },
  );

  it.runIf(import.meta.env.VITE_DESKTOP === '1')(
    'does not resurrect a removed upcoming video when its lookup completes',
    async () => {
      const preferences = await import('@/desktop/preferences');
      await preferences.useDesktopPreferences.getState().set({ preferMusicOnly: true });
      const lookup = deferred<Track>();
      versions.musicVersion.mockReturnValueOnce(lookup.promise);
      player.usePlayer
        .getState()
        .playTracks([track('first'), { ...track('video-next'), musicVideo: true }], 0, source);
      await vi.waitFor(() => expect(versions.musicVersion).toHaveBeenCalledOnce());
      player.usePlayer.getState().removeAt(1);
      lookup.resolve(track('catalogue-audio'));
      await lookup.promise;
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(player.usePlayer.getState().queue).toHaveLength(1);
      expect(player.usePlayer.getState().queue[0]?.track.videoId).toBe('first');
    },
  );

  it.runIf(import.meta.env.VITE_DESKTOP === '1')(
    'keeps the party recording and cancels automatic conversion after joining',
    async () => {
      const preferences = await import('@/desktop/preferences');
      await preferences.useDesktopPreferences.getState().set({ preferMusicOnly: true });
      const lookup = deferred<Track>();
      versions.musicVersion.mockReturnValueOnce(lookup.promise);
      player.usePlayer.getState().playTrack({ ...track('video'), musicVideo: true }, source);
      await vi.waitFor(() => expect(versions.musicVersion).toHaveBeenCalledOnce());
      player.setPartyHooks({
        onIntent: vi.fn(),
        shouldDeferPlay: () => false,
        onLockedTransport: () => false,
        inParty: () => true,
      });
      lookup.resolve(track('catalogue-audio'));
      await vi.waitFor(() => expect(player.usePlayer.getState().nowPlaying?.videoId).toBe('video'));
      expect(player.usePlayer.getState().queue[0]?.track.videoId).toBe('video');
    },
  );
  it('switches versions at the current position without replacing the queue entry or source', async () => {
    const engine = engines[0]!;
    const entry = player.usePlayer.getState().queue[0]!;
    engine.audio.currentTime = 42;
    const video = { ...track('video'), musicVideo: true };
    await player.usePlayer.getState().replaceCurrentTrack(video);
    expect(engines[1]!.load).toHaveBeenLastCalledWith(
      'video',
      expect.objectContaining({
        startSec: 42,
        autoplay: false,
        forceOriginal: true,
      }),
    );
    expect(player.usePlayer.getState().queue[0]).toMatchObject({
      entryId: entry.entryId,
      source: entry.source,
      tier: entry.tier,
      track: video,
      versionOverride: 'video',
    });
    expect(player.getAudio()?.currentTime).toBe(42);
    await player.usePlayer.getState().replaceCurrentTrack(track('old'));
    expect(engine.load).toHaveBeenLastCalledWith(
      'old',
      expect.objectContaining({
        startSec: 42,
        autoplay: false,
        forceOriginal: false,
      }),
    );
    expect(player.usePlayer.getState().queue[0]?.versionOverride).toBe('audio');
  });

  it('keeps playing while the video loads, catches up, and gradually fades before committing', async () => {
    let clock = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    const front = engines[0]!;
    const back = engines[1]!;
    const pending = deferred<LoadedTrack>();
    back.load.mockReturnValueOnce(pending.promise);
    await front.audio.play();
    front.audio.currentTime = 42;
    const stopping = front.stop.mock.calls.length;
    const change = player.usePlayer
      .getState()
      .replaceCurrentTrack({ ...track('video'), musicVideo: true });
    await vi.waitFor(() => expect(back.load).toHaveBeenCalledTimes(1));
    expect(player.usePlayer.getState().status).toBe('playing');
    expect(player.usePlayer.getState().nowPlaying?.videoId).toBe('old');
    expect(front.stop).toHaveBeenCalledTimes(stopping);
    expect(front.audio.paused).toBe(false);
    expect(back.audio.volume).toBe(0);
    front.audio.currentTime = 47;
    pending.resolve(loaded('video'));
    await vi.waitFor(() => expect(back.audio.play).toHaveBeenCalled());
    expect(back.audio.currentTime).toBe(47);
    await vi.waitFor(() => expect(player.usePlayer.getState().switchingVersion?.fading).toBe(true));
    clock = 300;
    await vi.waitFor(() => expect(back.audio.volume).toBeGreaterThan(0));
    expect(back.audio.volume).toBeLessThan(1);
    expect(front.audio.volume).toBeGreaterThan(0);
    clock = 2000;
    await change;
    expect(player.getAudio()).toBe(back.audio);
    expect(front.audio.paused).toBe(true);
    expect(back.audio.volume).toBe(1);
    expect(player.usePlayer.getState().nowPlaying?.videoId).toBe('video');
  });

  it('keeps the original audio and queue when the replacement fails', async () => {
    await engines[0]!.audio.play();
    const entry = player.usePlayer.getState().queue[0];
    engines[1]!.load.mockRejectedValueOnce(new Error('video unavailable'));
    await expect(player.usePlayer.getState().replaceCurrentTrack(track('video'))).rejects.toThrow(
      'video unavailable',
    );
    expect(player.getAudio()).toBe(engines[0]!.audio);
    expect(engines[0]!.audio.paused).toBe(false);
    expect(engines[0]!.audio.volume).toBe(1);
    expect(player.usePlayer.getState().queue[0]).toEqual(entry);
    expect(player.usePlayer.getState().status).toBe('playing');
  });

  it('restores the original if the prepared stream stalls during the fade', async () => {
    await engines[0]!.audio.play();
    const change = player.usePlayer.getState().replaceCurrentTrack(track('video'));
    const failure = expect(change).rejects.toThrow('stalled');
    await vi.waitFor(() => expect(engines[1]!.audio.play).toHaveBeenCalled());
    Object.defineProperty(engines[1]!.audio, 'readyState', { get: () => 1 });
    await failure;
    expect(player.getAudio()).toBe(engines[0]!.audio);
    expect(engines[0]!.audio.volume).toBe(1);
    expect(engines[0]!.audio.paused).toBe(false);
    expect(player.usePlayer.getState().nowPlaying?.videoId).toBe('old');
  });

  it.runIf(import.meta.env.VITE_DESKTOP === '1')(
    'starts a new song before a slow automatic quality lookup finishes',
    async () => {
      const pending = deferred<unknown>();
      sources.resolveExternal.mockReturnValueOnce(pending.promise);
      const stream = { url: 'https://audio.example/better.flac', codec: 'flac' };
      player.usePlayer.getState().playTrack(track('fast'), source);
      await vi.waitFor(() =>
        expect(sources.resolveExternal).toHaveBeenCalledWith(
          expect.objectContaining({ videoId: 'fast' }),
          expect.any(Object),
        ),
      );
      expect(engines[0]!.load).toHaveBeenLastCalledWith('fast', expect.any(Object));
      expect(player.usePlayer.getState().nowPlaying?.videoId).toBe('fast');
      expect(player.usePlayer.getState().status).toBe('paused');
      expect(engines[1]!.load).not.toHaveBeenCalled();
      pending.resolve(stream);
      await vi.waitFor(() =>
        expect(sources.rememberPlaybackStream).toHaveBeenCalledWith('fast', stream),
      );
      expect(player.getAudio()).toBe(engines[1]!.audio);
    },
  );

  it('drops a late replacement after the user selects another song', async () => {
    const pending = deferred<LoadedTrack>();
    engines[1]!.load.mockReturnValueOnce(pending.promise);
    const change = player.usePlayer.getState().replaceCurrentTrack(track('video'));
    await vi.waitFor(() => expect(engines[1]!.load).toHaveBeenCalled());
    player.usePlayer.getState().playTrack(track('new'), source);
    await vi.waitFor(() => expect(player.usePlayer.getState().nowPlaying?.videoId).toBe('new'));
    pending.resolve(loaded('video'));
    await change;
    expect(player.getAudio()).toBe(engines[0]!.audio);
    expect(player.usePlayer.getState().nowPlaying?.videoId).toBe('new');
    expect(engines[1]!.audio.play).not.toHaveBeenCalled();
  });

  it('cancels an in-flight handoff on pause and seek', async () => {
    const pending = deferred<LoadedTrack>();
    engines[1]!.load.mockReturnValueOnce(pending.promise);
    await engines[0]!.audio.play();
    const change = player.usePlayer.getState().replaceCurrentTrack(track('video'));
    await vi.waitFor(() => expect(engines[1]!.load).toHaveBeenCalled());
    player.usePlayer.getState().togglePlay();
    player.usePlayer.getState().seek(60);
    pending.resolve(loaded('video'));
    await change;
    expect(player.getAudio()?.paused).toBe(true);
    expect(player.getAudio()?.currentTime).toBe(60);
    expect(player.usePlayer.getState().nowPlaying?.videoId).toBe('old');
    expect(engines[1]!.audio.play).not.toHaveBeenCalled();
  });

  it('prepares an explicit quality upgrade without stopping the front deck', async () => {
    const pending = deferred<unknown>();
    const stream = { url: 'https://audio.example/song.flac', codec: 'flac' };
    sources.resolvePlaybackAudio.mockReturnValueOnce(pending.promise);
    await engines[0]!.audio.play();
    const stopping = engines[0]!.stop.mock.calls.length;
    player.usePlayer.getState().reloadCurrentTrack();
    await vi.waitFor(() => expect(sources.resolvePlaybackAudio).toHaveBeenCalled());
    expect(engines[0]!.stop).toHaveBeenCalledTimes(stopping);
    expect(player.usePlayer.getState().status).toBe('playing');
    pending.resolve(stream);
    await vi.waitFor(() =>
      expect(engines[1]!.load).toHaveBeenCalledWith(
        'old',
        expect.objectContaining({ stream, autoplay: false }),
      ),
    );
    // A pause during the fade keeps the user's current deck and stops the silent one.
    player.usePlayer.getState().togglePlay();
    expect(player.getAudio()).toBe(engines[0]!.audio);
  });

  it('cannot resume the old song or lose loading state to stale audio events', async () => {
    const pending = deferred<LoadedTrack>();
    const engine = engines[0]!;
    engine.load.mockReturnValueOnce(pending.promise);
    await engine.audio.play();
    player.usePlayer.getState().playTrack(track('new'), source);
    expect(engine.audio.paused).toBe(true);
    await vi.waitFor(() => expect(engine.load).toHaveBeenCalledTimes(2));
    expect(player.usePlayer.getState().nowPlaying?.videoId).toBe('new');
    for (const event of ['pause', 'waiting', 'playing', 'ended']) {
      engine.audio.dispatchEvent(new Event(event));
      expect(player.usePlayer.getState().status).toBe('loading');
    }
    vi.mocked(engine.audio.play).mockClear();
    player.usePlayer.getState().togglePlay();
    player.partyPlayer.play();
    expect(engine.audio.play).not.toHaveBeenCalled();
    expect(engine.load).toHaveBeenCalledTimes(2);

    await engine.audio.play();
    pending.resolve(loaded('new'));
    await vi.waitFor(() => expect(player.usePlayer.getState().status).toBe('playing'));
    player.usePlayer.getState().togglePlay();
    expect(engine.audio.paused).toBe(true);
    expect(player.usePlayer.getState().status).toBe('paused');
  });

  it('restores Play when autoplay is refused and retries after a fetch error', async () => {
    const engine = engines[0]!;
    engine.load.mockResolvedValueOnce(loaded('blocked'));
    player.usePlayer.getState().playTrack(track('blocked'), source);
    await vi.waitFor(() => expect(player.usePlayer.getState().status).toBe('paused'));
    player.usePlayer.getState().togglePlay();
    expect(engine.audio.play).toHaveBeenCalledTimes(1);

    engine.load.mockRejectedValueOnce(new Error('Fetch failed'));
    player.usePlayer.getState().playTrack(track('failed'), source);
    await vi.waitFor(() => expect(player.usePlayer.getState().status).toBe('error'));
    engine.load.mockResolvedValueOnce(loaded('failed'));
    player.usePlayer.getState().togglePlay();
    await vi.waitFor(() => expect(player.usePlayer.getState().status).toBe('paused'));
    expect(player.usePlayer.getState().error).toBeNull();
  });

  it('keeps a superseded fetch from settling the latest selection', async () => {
    const first = deferred<LoadedTrack>();
    const latest = deferred<LoadedTrack>();
    const engine = engines[0]!;
    engine.load.mockReturnValueOnce(first.promise).mockReturnValueOnce(latest.promise);
    player.usePlayer.getState().playTrack(track('first'), source);
    await vi.waitFor(() => expect(engine.load).toHaveBeenCalledTimes(2));
    player.usePlayer.getState().playTrack(track('latest'), source);
    await vi.waitFor(() => expect(engine.load).toHaveBeenCalledTimes(3));
    first.resolve(loaded('first'));
    await first.promise;
    expect(player.usePlayer.getState().status).toBe('loading');
    expect(player.usePlayer.getState().nowPlaying?.videoId).toBe('latest');
    latest.resolve(loaded('latest'));
    await vi.waitFor(() => expect(player.usePlayer.getState().status).toBe('paused'));
  });

  it('only starts the latest load when selections change before the deck is ready', async () => {
    const engine = engines[0]!;
    player.usePlayer.getState().playTrack(track('skipped'), source);
    player.usePlayer.getState().playTrack(track('latest'), source);
    await vi.waitFor(() => expect(player.usePlayer.getState().status).toBe('paused'));
    expect(engine.load).toHaveBeenCalledTimes(2);
    expect(engine.load).toHaveBeenLastCalledWith('latest', expect.any(Object));
    expect(player.usePlayer.getState().nowPlaying?.videoId).toBe('latest');
  });

  it('ignores nullish or malformed tracks in playNext, addToQueue, playTrack, and playTracks', () => {
    const initialQueue = player.usePlayer.getState().queue;
    expect(initialQueue.map((e) => e.track.videoId)).toEqual(['old']);

    player.usePlayer.getState().playNext([null as unknown as Track]);
    player.usePlayer.getState().addToQueue([undefined as unknown as Track]);
    player.usePlayer.getState().playTrack(null as unknown as Track, source);
    player.usePlayer.getState().playTrack({ ...track(''), videoId: '' }, source);
    player.usePlayer.getState().playTracks([null as unknown as Track], 0, source);

    expect(player.usePlayer.getState().queue).toEqual(initialQueue);
    expect(player.usePlayer.getState().nowPlaying?.videoId).toBe('old');

    player.usePlayer.getState().playNext([null as unknown as Track, track('valid-next')]);
    player.usePlayer.getState().addToQueue([undefined as unknown as Track, track('valid-queued')]);

    expect(player.usePlayer.getState().queue.map((e) => e.track.videoId)).toEqual([
      'old',
      'valid-next',
      'valid-queued',
    ]);
  });
});
