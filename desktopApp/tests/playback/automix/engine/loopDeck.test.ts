// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { stretchInstances, createStretchMock } = vi.hoisted(() => {
  const list: {
    connect: ReturnType<typeof vi.fn>;
    setUpdateInterval: ReturnType<typeof vi.fn>;
    latency: ReturnType<typeof vi.fn>;
    dropBuffers: ReturnType<typeof vi.fn>;
    addBuffers: ReturnType<typeof vi.fn>;
    schedule: ReturnType<typeof vi.fn>;
    inputTime: number;
  }[] = [];
  const create = vi.fn(async () => {
    const node = {
      connect: vi.fn(),
      setUpdateInterval: vi.fn(),
      latency: vi.fn(async () => 0.05),
      dropBuffers: vi.fn(async () => ({ start: 0, end: 0 })),
      addBuffers: vi.fn(async () => ({ start: 0, end: 10 })),
      schedule: vi.fn(),
      inputTime: 0,
    };
    list.push(node);
    return node;
  });
  return { stretchInstances: list, createStretchMock: create };
});

vi.mock('signalsmith-stretch', () => ({ default: createStretchMock }));
vi.mock('@/playback/automix/engine/eq', () => ({
  ThreeBandEQ: class {
    input = { connect: vi.fn() };
    output = { connect: vi.fn(() => this.output) };
    reset = vi.fn();
  },
}));
vi.mock('@/playback/automix/analysis/analyzer', () => ({
  analyzer: {
    get: () => null,
    request: vi.fn(),
    audioBytes: async () => null,
  },
}));

import { LoopDeck } from '@/playback/automix/engine/loopDeck';
import { AutoDJ, type AutomixHost } from '@/playback/automix/engine/autodj';
import type { Deck } from '@/playback/automix/engine/deck';

function paramMock() {
  return {
    value: 1,
    cancelScheduledValues: vi.fn(),
    setValueAtTime: vi.fn(),
    setTargetAtTime: vi.fn(),
  };
}

class FakeBiquadFilterNode {
  frequency = paramMock();
  connect = vi.fn(() => this);
}

class FakeGainNode {
  gain = paramMock();
  connect = vi.fn(() => this);
}

beforeEach(() => {
  stretchInstances.length = 0;
  createStretchMock.mockClear();
  vi.stubGlobal('BiquadFilterNode', FakeBiquadFilterNode);
  vi.stubGlobal('GainNode', FakeGainNode);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

it('drops worklet buffers and resets loadedKey on LoopDeck.unload()', async () => {
  const ctx = { currentTime: 5 } as unknown as AudioContext;
  const destination = {} as AudioNode;
  const deck = await LoopDeck.create(ctx, destination);

  const channel = new Float32Array(44100);
  const buffer = {
    sampleRate: 44100,
    length: 44100,
    numberOfChannels: 1,
    getChannelData: () => channel,
  } as unknown as AudioBuffer;

  await deck.load('track-1', buffer, 0, 1);
  expect(deck.loadedKey).toBe('track-1');
  expect(stretchInstances[0]!.dropBuffers).toHaveBeenCalledTimes(1);

  deck.unload();
  expect(deck.loadedKey).toBeNull();
  expect(stretchInstances[0]!.dropBuffers).toHaveBeenCalledTimes(2);
  expect(stretchInstances[0]!.schedule).toHaveBeenCalledWith({ active: false });
});

it('transfers region PCM without copying it and preserves track timestamps after detachment', async () => {
  const ctx = { currentTime: 0 } as unknown as AudioContext;
  const deck = await LoopDeck.create(ctx, {} as AudioNode);
  const channels = [new Float32Array([0.2, 0.4]), new Float32Array([-0.2, -0.4])];
  const delivered: Float32Array[][] = [];
  stretchInstances[0]!.addBuffers.mockImplementationOnce(async (...args: unknown[]) => {
    delivered.push(
      structuredClone(args[0] as Float32Array[], { transfer: args[1] as ArrayBuffer[] }),
    );
    return { start: 0, end: 2 };
  });
  await deck.loadRegion('tail', { channels, sampleRate: 1000, startFrame: 123456, duration: 200 });
  expect(channels.every((ch) => ch.byteLength === 0)).toBe(true);
  expect(delivered[0]![0]).toEqual(new Float32Array([0.2, 0.4]));
  expect(delivered[0]![1]).toEqual(new Float32Array([-0.2, -0.4]));
  expect(deck.regionStart).toBe(123.456);
  expect(deck.regionEnd).toBe(123.458);
  expect(deck.loadedKey).toBe('tail');
});

it('does not reload PCM after cancellation while a previous buffer is being dropped', async () => {
  const deck = await LoopDeck.create({ currentTime: 0 } as AudioContext, {} as AudioNode);
  let finishDrop!: () => void;
  stretchInstances[0]!.dropBuffers.mockImplementationOnce(
    () =>
      new Promise<{ start: number; end: number }>((resolve) => {
        finishDrop = () => resolve({ start: 0, end: 0 });
      }),
  );
  const pending = deck.loadRegion('stale', {
    channels: [new Float32Array(2), new Float32Array(2)],
    sampleRate: 1000,
    startFrame: 0,
    duration: 1,
  });
  deck.unload();
  finishDrop();
  await pending;
  expect(stretchInstances[0]!.addBuffers).not.toHaveBeenCalled();
  expect(deck.loadedKey).toBeNull();
});

it('unloads preloaded loopDecks on AutoDJ.cancel() even before a blend starts', async () => {
  const ctx = { currentTime: 0 } as unknown as AudioContext;
  const fakeDeck = await LoopDeck.create(ctx, {} as AudioNode);
  const fakeDeck2 = await LoopDeck.create(ctx, {} as AudioNode);
  const unload1 = vi.spyOn(fakeDeck, 'unload');
  const unload2 = vi.spyOn(fakeDeck2, 'unload');

  const dummyDeck = { cancel: vi.fn() } as unknown as Deck;
  const host: AutomixHost = {
    ctx,
    front: () => dummyDeck,
    back: () => dummyDeck,
    current: () => null,
    next: () => null,
    loadBack: async () => false,
    handoff: vi.fn(),
    finished: vi.fn(),
    hold: vi.fn(),
    loopDecks: async () => [fakeDeck, fakeDeck2],
    sungSpans: async () => null,
  };

  const dj = new AutoDJ(host, () => {});
  // Simulate preloaded loop decks prior to blend start.
  (dj as unknown as { loopDecks: [LoopDeck, LoopDeck] }).loopDecks = [fakeDeck, fakeDeck2];
  dj.cancel();

  expect(unload1).toHaveBeenCalledOnce();
  expect(unload2).toHaveBeenCalledOnce();
});
