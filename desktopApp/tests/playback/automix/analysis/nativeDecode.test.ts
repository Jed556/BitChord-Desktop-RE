// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@/desktop/api', () => ({ invoke }));
import { decodeNativeAudio } from '@/playback/automix/analysis/nativeDecode';
import {
  createNativePreparation,
  type PreparationInput,
} from '@/playback/automix/analysis/nativePreparation';

let workers: PreparationWorker[];
let mode: 'normal' | 'stall' | 'error' | 'transfer-failure';
let holdPackets: boolean;
let deliveredPackets: ArrayBuffer[];
class PreparationWorker extends EventTarget {
  stopped = false;
  outputDetached = false;
  held: PreparationInput | null = null;
  preparation = createNativePreparation((output, transfer) => {
    const received = structuredClone(output, { transfer });
    if (output.type === 'prepared')
      this.outputDetached = transfer.every((buffer) => buffer.byteLength === 0);
    queueMicrotask(() => {
      if (!this.stopped) this.dispatchEvent(new MessageEvent('message', { data: received }));
    });
  });
  terminate = vi.fn(() => {
    this.stopped = true;
    this.held = null;
    this.preparation.dispose();
  });
  constructor(readonly url: URL) {
    super();
    workers.push(this);
  }
  postMessage(input: PreparationInput, transfer: Transferable[] = []) {
    if (mode === 'stall') return;
    if (mode === 'error') {
      queueMicrotask(() =>
        this.dispatchEvent(
          Object.assign(new Event('error'), { message: 'fixture worker failure' }),
        ),
      );
      return;
    }
    if (mode === 'transfer-failure' && input.type === 'packet')
      throw new Error('fixture transfer failure');
    const received = structuredClone(input, { transfer });
    if (holdPackets && input.type === 'packet') {
      this.held = received;
      return;
    }
    queueMicrotask(() => {
      if (!this.stopped) void this.preparation.receive(received);
    });
  }
}

function packet(kind: number, offset: number, samples: number[] = [], slot = 0) {
  const bytes = new ArrayBuffer(16 + samples.length * 4);
  const header = new DataView(bytes);
  [kind, offset, samples.length, slot].forEach((value, i) => header.setUint32(i * 4, value, true));
  new Float32Array(bytes, 16).set(samples);
  return bytes;
}
let packets: ArrayBuffer[];
beforeEach(() => {
  workers = [];
  mode = 'normal';
  holdPackets = false;
  deliveredPackets = [];
  vi.stubGlobal('Worker', PreparationWorker);
  packets = [packet(0, 0, [0.25, -0.5, 0.75]), packet(0, 3, [1, 0]), packet(2, 5)];
  invoke.mockImplementation(async (command: string) => {
    if (command === 'desktop_automix_decode_start') return { sampleRate: 44100 };
    if (command === 'desktop_automix_decode_read') {
      const part = packets.shift();
      if (!part) throw new Error('Reading after EOF');
      deliveredPackets.push(part);
      return part;
    }
  });
});
afterEach(() => {
  invoke.mockReset();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('assembles bounded native chunks without detaching the cached compressed audio', async () => {
  const bytes = new Uint8Array([1, 2, 3]).buffer;
  const result = await decodeNativeAudio(bytes, new AbortController().signal);
  expect(new Uint8Array(bytes)).toEqual(new Uint8Array([1, 2, 3]));
  expect([...result!.samples]).toEqual([0.25, -0.5, 0.75, 1, 0]);
  expect(result!.samples.buffer.byteLength).toBe(20);
  expect(result!.durationSec).toBe(5 / 44100);
  expect(result!.vocalWindows).toEqual([]);
  expect(result!.sampleRate).toBe(44100);
  expect(result!.structuralPcm).toHaveLength(1);
  expect(workers).toHaveLength(1);
  expect(workers[0]!.terminate).toHaveBeenCalledOnce();
  expect(workers[0]!.outputDetached).toBe(true);
  expect(deliveredPackets.every((part) => part.byteLength === 0)).toBe(true);
  expect(invoke).toHaveBeenLastCalledWith('desktop_automix_decode_release', {
    id: expect.any(String),
  });
});

it('keeps stereo vocal channels in independent transferable buffers', async () => {
  packets.splice(2, 0, packet(1, 0, [0.1, 0.2], 0), packet(1, 0, [-0.1, -0.2], 1));
  const result = await decodeNativeAudio(new ArrayBuffer(1), new AbortController().signal);
  const window = result!.vocalWindows[0]!;
  expect(window.left[0]).toBeCloseTo(0.1);
  expect(window.right[0]).toBeCloseTo(-0.1);
  expect(window.left.buffer).not.toBe(window.right.buffer);
  expect(window.left.byteOffset).toBe(16);
  const received = structuredClone(result, {
    transfer: [result!.samples.buffer, window.left.buffer, window.right.buffer],
  });
  expect(received!.vocalWindows[0]!.right[1]).toBeCloseTo(-0.2);
});

it('releases native state before allowing an unsupported codec to use Web Audio', async () => {
  invoke.mockRejectedValueOnce({ kind: 'unsupported', message: 'fixture codec' });
  expect(await decodeNativeAudio(new ArrayBuffer(1), new AbortController().signal)).toBeNull();
  expect(invoke).toHaveBeenCalledTimes(2);
  expect(workers).toHaveLength(0);
  expect(invoke).toHaveBeenLastCalledWith('desktop_automix_decode_release', {
    id: expect.any(String),
  });
});

it.each(['limit', 'decode'])(
  'does not hide native %s errors behind another expensive decode',
  async (kind) => {
    invoke.mockRejectedValueOnce({ kind, message: 'fixture failure' });
    await expect(
      decodeNativeAudio(new ArrayBuffer(1), new AbortController().signal),
    ).rejects.toMatchObject({ kind });
    expect(invoke).toHaveBeenCalledTimes(2);
  },
);

it('rejects noncontiguous chunks and always releases the native decoder', async () => {
  packets[1] = packet(0, 4, [1, 0]);
  await expect(decodeNativeAudio(new ArrayBuffer(1), new AbortController().signal)).rejects.toThrow(
    'Noncontiguous',
  );
  expect(invoke).toHaveBeenLastCalledWith('desktop_automix_decode_release', {
    id: expect.any(String),
  });
  expect(workers[0]!.terminate).toHaveBeenCalledOnce();
});

it('cleans up cancellation that arrives before native startup finishes', async () => {
  let finish!: (value: unknown) => void;
  invoke.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const controller = new AbortController();
  const decoding = decodeNativeAudio(new ArrayBuffer(1), controller.signal);
  controller.abort(new Error('stopped'));
  finish({ sampleRate: 44100 });
  await expect(decoding).rejects.toThrow('stopped');
  expect(
    invoke.mock.calls.filter(([command]) => command === 'desktop_automix_decode_release'),
  ).toHaveLength(2);
  expect(invoke.mock.calls.some(([command]) => command === 'desktop_automix_decode_read')).toBe(
    false,
  );
  expect(workers).toHaveLength(0);
});

it('waits for the worker to consume a packet before reading another native packet', async () => {
  holdPackets = true;
  const decoding = decodeNativeAudio(new ArrayBuffer(1), new AbortController().signal);
  await vi.waitFor(() => expect(workers[0]?.held).toBeTruthy());
  expect(
    invoke.mock.calls.filter(([command]) => command === 'desktop_automix_decode_read'),
  ).toHaveLength(1);
  expect(deliveredPackets[0]!.byteLength).toBe(0);
  const held = workers[0]!.held!;
  workers[0]!.held = null;
  holdPackets = false;
  await workers[0]!.preparation.receive(held);
  expect((await decoding)!.samples).toHaveLength(5);
});

it('terminates on cancellation while a native packet is pending and ignores its late reply', async () => {
  let finishRead!: (part: ArrayBuffer) => void;
  invoke.mockImplementation(async (command: string) => {
    if (command === 'desktop_automix_decode_start') return { sampleRate: 44100 };
    if (command === 'desktop_automix_decode_read')
      return new Promise((resolve) => {
        finishRead = resolve;
      });
  });
  const controller = new AbortController();
  const decoding = decodeNativeAudio(new ArrayBuffer(1), controller.signal);
  const rejected = expect(decoding).rejects.toThrow('stopped during read');
  await vi.waitFor(() => expect(finishRead).toBeTypeOf('function'));
  controller.abort(new Error('stopped during read'));
  await rejected;
  expect(workers[0]!.terminate).toHaveBeenCalledOnce();
  finishRead(packet(0, 0, [1]));
  await Promise.resolve();
  await Promise.resolve();
  expect(workers[0]!.held).toBeNull();
  expect(workers[0]!.terminate).toHaveBeenCalledOnce();
});

it.each(['error', 'transfer-failure'] as const)(
  'releases both worker and native resources on %s',
  async (failure) => {
    mode = failure;
    await expect(
      decodeNativeAudio(new ArrayBuffer(1), new AbortController().signal),
    ).rejects.toThrow('fixture');
    expect(workers[0]!.terminate).toHaveBeenCalledOnce();
    expect(invoke).toHaveBeenLastCalledWith('desktop_automix_decode_release', {
      id: expect.any(String),
    });
  },
);

it('terminates and releases native state if preparation never replies', async () => {
  vi.useFakeTimers();
  mode = 'stall';
  const decoding = decodeNativeAudio(new ArrayBuffer(1), new AbortController().signal);
  const rejected = expect(decoding).rejects.toThrow('preparation timed out');
  await vi.advanceTimersByTimeAsync(120_001);
  await rejected;
  expect(workers[0]!.terminate).toHaveBeenCalledOnce();
  expect(invoke).toHaveBeenLastCalledWith('desktop_automix_decode_release', {
    id: expect.any(String),
  });
});
