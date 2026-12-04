import { beforeEach, describe, expect, it, vi } from 'vitest';
interface Processor {
  port: {
    onmessage: (event: { data: { session: number } | { ack: true } }) => void;
    postMessage: ReturnType<typeof vi.fn>;
  };
  process(inputs: Float32Array[][]): boolean;
}
let ProcessorClass: new () => Processor;
beforeEach(async () => {
  vi.resetModules();
  vi.stubGlobal(
    'AudioWorkletProcessor',
    class {
      port = { onmessage: null, postMessage: vi.fn() };
    },
  );
  vi.stubGlobal('registerProcessor', (_name: string, ctor: typeof ProcessorClass) => {
    ProcessorClass = ctor;
  });
  await import('@/desktop/audioOutputProcessor');
});
describe('native PCM worklet', () => {
  it('transports exact stereo samples in a binary session packet', () => {
    const processor = new ProcessorClass();
    processor.port.onmessage({ data: { session: 27 } });
    const left = Float32Array.from({ length: 128 }, (_, i) => i / 256);
    const right = Float32Array.from(left, (v) => -v);
    for (let i = 0; i < 8; i++) expect(processor.process([[left, right]])).toBe(true);
    expect(processor.port.postMessage).toHaveBeenCalledTimes(1);
    const packet = processor.port.postMessage.mock.calls[0]![0] as ArrayBuffer;
    expect(new DataView(packet).getUint32(0, true)).toBe(27);
    const samples = new Float32Array(packet, 4);
    for (let i = 0; i < 1024; i++) {
      expect(samples[i * 2]).toBe(left[i % 128]);
      expect(samples[i * 2 + 1]).toBe(right[i % 128]);
    }
  });
  it('bounds queued audio during a stall and resumes as soon as a packet is acknowledged', () => {
    const processor = new ProcessorClass();
    const mono = new Float32Array(1024);
    processor.port.onmessage({ data: { session: 1 } });
    for (let i = 0; i < 50; i++) processor.process([[mono]]);
    expect(processor.port.postMessage).toHaveBeenCalledTimes(8);
    processor.port.onmessage({ data: { ack: true } });
    mono.fill(0.5);
    processor.process([[mono]]);
    expect(processor.port.postMessage).toHaveBeenCalledTimes(9);
    const packet = processor.port.postMessage.mock.lastCall![0] as ArrayBuffer;
    expect(new Float32Array(packet, 4).every((v) => v === 0.5)).toBe(true);
  });
  it('discards partial audio when switching outputs and sends nothing on the system route', () => {
    const processor = new ProcessorClass(),
      mono = new Float32Array(128).fill(0.125);
    processor.port.onmessage({ data: { session: 1 } });
    processor.process([[mono]]);
    processor.port.onmessage({ data: { session: 2 } });
    for (let i = 0; i < 7; i++) processor.process([[mono]]);
    expect(processor.port.postMessage).not.toHaveBeenCalled();
    processor.process([[mono]]);
    const packet = processor.port.postMessage.mock.calls[0]![0] as ArrayBuffer;
    expect(new DataView(packet).getUint32(0, true)).toBe(2);
    expect(new Float32Array(packet, 4).every((v) => v === 0.125)).toBe(true);
    processor.port.onmessage({ data: { session: 0 } });
    for (let i = 0; i < 16; i++) processor.process([[mono]]);
    expect(processor.port.postMessage).toHaveBeenCalledTimes(1);
  });
});
