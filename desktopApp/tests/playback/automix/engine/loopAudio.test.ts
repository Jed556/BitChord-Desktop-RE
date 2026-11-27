// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { decodeLoopRegion } from '@/playback/automix/engine/loopAudio';

function fixture(channels = 2) {
  const sampleRate = 1000;
  const data = Array.from({ length: channels }, (_, ch) =>
    Float32Array.from({ length: 10000 }, (_, i) => Math.sin(i / 7 + ch)),
  );
  const buffer = {
    duration: 10,
    length: 10000,
    sampleRate,
    numberOfChannels: channels,
    getChannelData: (ch: number) => data[ch]!,
  } as AudioBuffer;
  const ctx = {
    decodeAudioData: vi.fn(async (bytes: ArrayBuffer) => {
      structuredClone(bytes, { transfer: [bytes] });
      return buffer;
    }),
  } as unknown as AudioContext;
  return { ctx, data };
}

it('retains only the requested sample-exact region without detaching the compressed cache', async () => {
  const { ctx, data } = fixture();
  const bytes = new Uint8Array([1, 2, 3]).buffer;
  const region = (await decodeLoopRegion(ctx, bytes, 2.3456, 4.5678, () => true))!;
  expect(region).toMatchObject({ sampleRate: 1000, startFrame: 2345, duration: 10 });
  expect(region.channels).toHaveLength(2);
  region.channels.forEach((channel, ch) => {
    expect(channel).toEqual(data[ch]!.slice(2345, 4568));
    expect(channel.buffer.byteLength).toBe(2223 * 4);
    expect(channel.buffer).not.toBe(data[ch]!.buffer);
  });
  expect(new Uint8Array(bytes)).toEqual(new Uint8Array([1, 2, 3]));
});

it('gives mono regions independent stereo buffers for transfer and clamps to decoded length', async () => {
  const { ctx, data } = fixture(1);
  const region = (await decodeLoopRegion(ctx, new ArrayBuffer(1), -1, 20, () => true))!;
  expect(region.startFrame).toBe(0);
  expect(region.channels[0]).toEqual(data[0]);
  expect(region.channels[1]).toEqual(region.channels[0]);
  expect(region.channels[1]!.buffer).not.toBe(region.channels[0]!.buffer);
});

it('discards a decode completed after its transition was cancelled', async () => {
  const { ctx } = fixture();
  expect(await decodeLoopRegion(ctx, new ArrayBuffer(1), 0, 1, () => false)).toBeNull();
});
