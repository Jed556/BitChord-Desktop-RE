// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Deck } from '@/playback/automix/engine/deck';

function paramMock() {
  return {
    value: 1,
    cancelScheduledValues: vi.fn(),
    setValueAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
    setTargetAtTime: vi.fn(),
  };
}

class FakeNode {
  connections = new Set<unknown>();
  connect(target: unknown) {
    this.connections.add(target);
    return target;
  }
  disconnect(target?: unknown) {
    if (target === undefined) this.connections.clear();
    else this.connections.delete(target);
  }
}

class FakeBiquadFilterNode extends FakeNode {
  frequency = paramMock();
  gain = paramMock();
  Q = paramMock();
  constructor(
    public ctx: unknown,
    public options?: Record<string, unknown>,
  ) {
    super();
  }
}

class FakeGainNode extends FakeNode {
  gain = paramMock();
  constructor(
    public ctx: unknown,
    public options?: Record<string, unknown>,
  ) {
    super();
  }
}

class FakeDelayNode extends FakeNode {
  constructor(
    public ctx: unknown,
    public options?: Record<string, unknown>,
  ) {
    super();
  }
}

beforeEach(() => {
  vi.stubGlobal('BiquadFilterNode', FakeBiquadFilterNode);
  vi.stubGlobal('GainNode', FakeGainNode);
  vi.stubGlobal('DelayNode', FakeDelayNode);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function createDeck() {
  const source = new FakeNode();
  const ctx = {
    currentTime: 10,
    sampleRate: 48000,
    createMediaElementSource: vi.fn(() => source),
  } as unknown as AudioContext;
  const audio = document.createElement('audio');
  const destination = new FakeNode() as unknown as AudioNode;
  const deck = new Deck('A', ctx, audio, destination);
  return { deck, source, destination };
}

it('starts with EQ and sweep biquads true-bypassed and keeps normalization active', () => {
  const { deck, source } = createDeck();
  const dryNode = [...(deck.normalization as unknown as FakeNode).connections][0] as FakeNode;

  expect(deck.filtersBypassed).toBe(true);
  expect(source.connections.has(deck.normalization)).toBe(true);
  expect(source.connections.has(deck.eq.input)).toBe(false);
  expect((deck.normalization as unknown as FakeNode).connections.has(dryNode)).toBe(true);
  expect(
    (deck.sweepStages[1]!.lowpass as unknown as FakeNode).connections.size,
  ).toBe(0);
});

it('engages EQ and sweep filters when automated or echoed and bypasses again on cancel/bypassFilters', () => {
  const { deck, source } = createDeck();
  const dryNode = [...(deck.normalization as unknown as FakeNode).connections][0] as FakeNode;

  deck.eq.rampGain('low', 0, -12, 10, 2);
  expect(deck.filtersBypassed).toBe(false);
  expect(source.connections.has(deck.eq.input)).toBe(true);
  expect(source.connections.has(deck.normalization)).toBe(false);
  expect((deck.normalization as unknown as FakeNode).connections.has(deck.sweep.highpass)).toBe(
    true,
  );
  expect((deck.normalization as unknown as FakeNode).connections.has(dryNode)).toBe(false);
  expect(
    (deck.sweepStages[1]!.lowpass as unknown as FakeNode).connections.has(dryNode),
  ).toBe(true);

  deck.cancel();
  expect(deck.filtersBypassed).toBe(true);
  expect(source.connections.has(deck.normalization)).toBe(true);
  expect(source.connections.has(deck.eq.input)).toBe(false);
  expect((deck.normalization as unknown as FakeNode).connections.has(dryNode)).toBe(true);
  expect((deck.sweepStages[1]!.lowpass as unknown as FakeNode).connections.size).toBe(0);

  deck.prepareEcho(0.5);
  expect(deck.filtersBypassed).toBe(false);
  deck.bypassFilters();
  expect(deck.filtersBypassed).toBe(true);
  expect(source.connections.has(deck.normalization)).toBe(true);
});
