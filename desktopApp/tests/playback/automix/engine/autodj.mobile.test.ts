// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
const { analyses, requestMock } = vi.hoisted(() => ({
  analyses: new Map<string, unknown>(),
  requestMock: vi.fn(),
}));
vi.mock('@/playback/automix/analysis/analyzer', () => ({
  analyzer: {
    get: (id: string) => analyses.get(id) ?? null,
    request: requestMock,
    audioBytes: async () => new ArrayBuffer(1),
  },
}));
import { AutoDJ, type AutomixHost } from '@/playback/automix/engine/autodj';
import { useAutomixSettings } from '@/playback/automix/settings';
import type { TrackAnalysis } from '@/playback/automix/analysis/types';
import type { Deck } from '@/playback/automix/engine/deck';
import { automixDuration } from '@/shell/automixDuration';

function analysis(id: string, bpm: number): TrackAnalysis {
  return {
    fileKey: id,
    path: '',
    tags: { title: id, artist: '' },
    durationSec: 200,
    bpm,
    beatIntervalSec: 60 / bpm,
    firstDownbeatSec: 0.5,
    gridConfidence: 0.9,
    camelot: null,
    keyName: 'C major',
    keyConfidence: 0.9,
    energy: 1,
    energyCurve: [],
    introEndSec: 8.5,
    outroStartSec: 198,
    analysisVersion: 10,
  };
}
function deck() {
  const param = () => ({
    cancelScheduledValues: vi.fn(),
    setValueAtTime: vi.fn(),
    setValueCurveAtTime: vi.fn(),
    setTargetAtTime: vi.fn(),
  });
  return {
    ctx: { currentTime: 0, sampleRate: 48000 },
    isPlaying: true,
    durationSec: 200,
    expectedTrackTime: 190,
    scheduleAhead: 0.17,
    timeline: { rateAt: () => 1, ctxTimeAt: (t: number) => t - 190 },
    gain: { gain: param() },
    sweepStages: [{ highpass: { frequency: param() }, lowpass: { frequency: param() } }],
    eq: { reset: vi.fn() },
    anchor: vi.fn(),
    lock: vi.fn(),
    release: vi.fn(),
    setVolume: vi.fn(),
    resetSweep: vi.fn(),
    playAt: vi.fn(),
    pauseAt: vi.fn(),
    setRate: vi.fn(),
    cancel: vi.fn(),
    audio: { currentTime: 190, pause: vi.fn() },
  };
}
afterEach(() => {
  vi.useRealTimers();
  analyses.clear();
  requestMock.mockReset();
  useAutomixSettings.setState({ mixingStyle: 'mobile' });
});

it('publishes lyric lookup progress and the actual reason the loop search falls back', async () => {
  vi.useFakeTimers();
  useAutomixSettings.setState({ mixingStyle: 'loops' });
  analyses.set('a', analysis('a', 120));
  analyses.set('b', analysis('b', 120));
  const front = deck();
  front.expectedTrackTime = 120;
  front.timeline.ctxTimeAt = (t) => t - 120;
  const data = new Float32Array(2000).fill(0.3);
  const audio = {
    duration: 200,
    sampleRate: 10,
    length: data.length,
    numberOfChannels: 1,
    getChannelData: () => data,
  };
  const ctx = { ...front.ctx, decodeAudioData: vi.fn().mockResolvedValue(audio) };
  let resolveOut!: (spans: []) => void;
  let resolveIn!: (spans: null) => void;
  const outLyrics = new Promise<[]>((resolve) => {
    resolveOut = resolve;
  });
  const inLyrics = new Promise<null>((resolve) => {
    resolveIn = resolve;
  });
  const host = {
    ctx,
    front: () => front,
    back: () => deck(),
    current: () => ({ videoId: 'a', title: 'a', artist: '' }),
    next: () => ({ videoId: 'b', title: 'b', artist: '' }),
    loadBack: vi.fn().mockResolvedValue(true),
    loopDecks: vi.fn().mockResolvedValue([{}, {}]),
    sungSpans: (id: string) => (id === 'a' ? outLyrics : inLyrics),
  } as unknown as AutomixHost;
  const dj = new AutoDJ(host);
  try {
    dj.start();
    await vi.advanceTimersByTimeAsync(1);
    expect(dj.snapshot.loopStatus).toMatchObject({
      phase: 'lyrics',
      lyrics: { out: 'waiting', in: 'waiting' },
    });
    resolveOut([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(dj.snapshot.loopStatus?.lyrics).toEqual({ out: 'synced', in: 'waiting' });
    resolveIn(null);
    await vi.advanceTimersByTimeAsync(1);
    expect(dj.snapshot.loop).toBeNull();
    expect(dj.snapshot.loopStatus).toMatchObject({
      phase: 'unavailable',
      lyrics: { out: 'synced', in: 'unavailable' },
    });
    expect(dj.snapshot.loopStatus?.reason).toMatch(/^Incoming: .* unmeasured$/);
    dj.cancel();
    expect(dj.snapshot.loopStatus).toBeNull();
  } finally {
    dj.stop();
  }
});

it('discards pending loop diagnostics when a mix is cancelled', async () => {
  vi.useFakeTimers();
  useAutomixSettings.setState({ mixingStyle: 'loops' });
  analyses.set('a', analysis('a', 120));
  analyses.set('b', analysis('b', 120));
  const front = deck();
  front.expectedTrackTime = 120;
  front.timeline.ctxTimeAt = (t) => t - 120;
  let resolveDecks!: (decks: []) => void;
  const pending = new Promise<[]>((resolve) => {
    resolveDecks = resolve;
  });
  const host = {
    ctx: front.ctx,
    front: () => front,
    back: () => deck(),
    current: () => ({ videoId: 'a', title: 'a', artist: '' }),
    next: () => ({ videoId: 'b', title: 'b', artist: '' }),
    loopDecks: () => pending,
    loadBack: vi.fn().mockResolvedValue(true),
  } as unknown as AutomixHost;
  const dj = new AutoDJ(host);
  try {
    dj.start();
    await vi.advanceTimersByTimeAsync(1);
    dj.cancel();
    resolveDecks([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(dj.snapshot.loopStatus).toBeNull();
    expect(dj.snapshot.loop).toBeNull();
  } finally {
    dj.stop();
  }
});
it('routes the default mode through mobile filtering without preparing loops or engaging the rate servo', async () => {
  vi.useFakeTimers();
  useAutomixSettings.setState({ mixingStyle: 'mobile' });
  analyses.set('a', analysis('a', 120));
  analyses.set('b', analysis('b', 130));
  const front = deck(),
    back = deck(),
    loops = vi.fn();
  const host = {
    ctx: front.ctx,
    front: () => front as unknown as Deck,
    back: () => back as unknown as Deck,
    current: () => ({ videoId: 'a', title: 'a', artist: '' }),
    next: () => ({ videoId: 'b', title: 'b', artist: '' }),
    loadBack: vi.fn().mockResolvedValue(true),
    loopDecks: loops,
    handoff: vi.fn(),
    finished: vi.fn(),
    hold: vi.fn(),
    sungSpans: vi.fn(),
  };
  const dj = new AutoDJ(host as unknown as AutomixHost);
  try {
    dj.start();
    await vi.advanceTimersByTimeAsync(1);
    expect(dj.snapshot.plan?.style).toBe('filter');
    expect(dj.snapshot.plan?.rate).toBe(1);
    expect(back.playAt).toHaveBeenCalledWith(expect.objectContaining({ rate: 1 }));
    expect(back.lock).not.toHaveBeenCalled();
    expect(loops).not.toHaveBeenCalled();
    dj.cancel();
    expect(back.audio.pause).toHaveBeenCalledOnce();
    expect(front.audio.pause).not.toHaveBeenCalled();
  } finally {
    dj.stop();
  }
});

it('publishes the shortened blend length before the transition is scheduled', async () => {
  vi.useFakeTimers();
  useAutomixSettings.setState({ mixingStyle: 'loops' });
  analyses.set('a', { ...analysis('a', 120), gridConfidence: 0.3 });
  analyses.set('b', { ...analysis('b', 120), gridConfidence: 0.3 });
  const front = deck();
  front.expectedTrackTime = 0;
  front.timeline.ctxTimeAt = (t: number) => t;
  const host = {
    ctx: front.ctx,
    front: () => front as unknown as Deck,
    back: () => deck() as unknown as Deck,
    current: () => ({ videoId: 'a', title: 'a', artist: '' }),
    next: () => ({ videoId: 'b', title: 'b', artist: '' }),
  } as unknown as AutomixHost;
  const dj = new AutoDJ(host);
  try {
    dj.start();
    await vi.advanceTimersByTimeAsync(1);
    expect(dj.snapshot.plan).toBeNull();
    expect(dj.snapshot.transitionDuration).toBe(8);
    expect(automixDuration(dj.snapshot)).toBe('4 Bars');
  } finally {
    dj.stop();
    useAutomixSettings.setState({ mixingStyle: 'mobile' });
  }
});

it('skips analysis before requesting tracks when mobile mode hits content guard, and resumes for songs or loops mode', async () => {
  vi.useFakeTimers();
  useAutomixSettings.setState({ mixingStyle: 'mobile' });
  const front = deck();
  front.expectedTrackTime = 10;
  front.timeline.ctxTimeAt = (t) => t - 10;
  let currentTrack = { videoId: 'a', title: 'Song A', artist: 'Artist' };
  let nextTrack: {
    videoId: string;
    title: string;
    artist: string;
    musicVideo?: boolean;
    durationSec?: number;
  } | null = { videoId: 'v', title: 'Video V', artist: 'Artist', musicVideo: true };
  const host = {
    ctx: front.ctx,
    front: () => front as unknown as Deck,
    back: () => deck() as unknown as Deck,
    current: () => currentTrack,
    next: () => nextTrack,
    loadBack: vi.fn().mockResolvedValue(true),
  } as unknown as AutomixHost;
  const dj = new AutoDJ(host);
  try {
    dj.start();
    await vi.advanceTimersByTimeAsync(1);
    expect(requestMock).not.toHaveBeenCalled();
    expect(dj.snapshot.transitionDetail).toMatchObject({
      blocked: true,
      reason: 'content guard (Music Video)',
      guard: { out: null, in: 'Music Video' },
    });
    expect(dj.snapshot.overview?.outgoing.analyzing).toBe(false);
    expect(dj.snapshot.overview?.incoming.analyzing).toBe(false);

    // Replacing the upcoming music video with a regular song resumes analysis cleanly.
    nextTrack = { videoId: 'b', title: 'Song B', artist: 'Artist' };
    await vi.advanceTimersByTimeAsync(1000);
    expect(requestMock).toHaveBeenCalledWith('b', { title: 'Song B', artist: 'Artist' }, true);
    expect(requestMock).toHaveBeenCalledWith('a', { title: 'Song A', artist: 'Artist' }, true);

    // Guarded playing track alone (without a next track) skips analysis too.
    requestMock.mockClear();
    currentTrack = { videoId: 'p', title: 'Podcast episode 1', artist: '' };
    nextTrack = null;
    await vi.advanceTimersByTimeAsync(1000);
    expect(requestMock).not.toHaveBeenCalled();
    expect(dj.snapshot.transitionDetail).toMatchObject({
      blocked: true,
      reason: 'content guard (Podcast)',
      guard: { out: 'Podcast', in: null },
    });

    // Loops mode falls back to normal transitions even on music videos, so it still analyzes.
    useAutomixSettings.setState({ mixingStyle: 'loops' });
    nextTrack = { videoId: 'v', title: 'Video V', artist: 'Artist', musicVideo: true };
    await vi.advanceTimersByTimeAsync(1000);
    expect(requestMock).toHaveBeenCalledWith('v', { title: 'Video V', artist: 'Artist' }, true);
    expect(requestMock).toHaveBeenCalledWith('p', { title: 'Podcast episode 1', artist: '' }, true);
  } finally {
    dj.stop();
  }
});

it('suppresses unchanged 1Hz AutoDJ snapshot broadcasts unless countdown visibility is enabled', async () => {
  vi.useFakeTimers();
  useAutomixSettings.setState({ mixingStyle: 'mobile' });
  analyses.set('a', analysis('a', 120));
  analyses.set('b', analysis('b', 120));
  const front = deck();
  front.expectedTrackTime = 40;
  front.timeline.ctxTimeAt = (t: number) => t - 40;
  let publishCountdown = false;
  const onUpdate = vi.fn();
  const host = {
    ctx: front.ctx,
    front: () => front as unknown as Deck,
    back: () => deck() as unknown as Deck,
    current: () => ({ videoId: 'a', title: 'Song A', artist: 'Artist' }),
    next: () => ({ videoId: 'b', title: 'Song B', artist: 'Artist' }),
    loadBack: vi.fn().mockResolvedValue(true),
    shouldPublishCountdown: () => publishCountdown,
  } as unknown as AutomixHost;
  const dj = new AutoDJ(host, onUpdate);
  try {
    dj.start();
    await vi.advanceTimersByTimeAsync(1);
    expect(onUpdate).toHaveBeenCalledTimes(1);

    // Steady playback ticks with no countdown subscriber should not broadcast every second.
    front.expectedTrackTime = 41;
    await vi.advanceTimersByTimeAsync(1000);
    front.expectedTrackTime = 42;
    await vi.advanceTimersByTimeAsync(1000);
    expect(onUpdate).toHaveBeenCalledTimes(1);

    dj.pushNow();
    expect(onUpdate).toHaveBeenCalledTimes(2);

    // Enabling countdown visibility publishes live second-by-second countdown changes.
    publishCountdown = true;
    (front.ctx as { currentTime: number }).currentTime += 2;
    await vi.advanceTimersByTimeAsync(1000);
    expect(onUpdate).toHaveBeenCalledTimes(3);
  } finally {
    dj.stop();
  }
});
