// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';

const { createdTensors, sessionRunMock, sessionReleaseMock } = vi.hoisted(() => {
  const tensors: { dispose: ReturnType<typeof vi.fn>; kind: 'input' | 'output' }[] = [];
  const run = vi.fn(async () => {
    const out0 = { data: new Float32Array(2 * 1025 * 2584).fill(0.5), dispose: vi.fn() };
    const out1 = { data: new Float32Array(1500).fill(0.1), dispose: vi.fn() };
    tensors.push({ dispose: out0.dispose, kind: 'output' });
    tensors.push({ dispose: out1.dispose, kind: 'output' });
    return { out0, out1 };
  });
  const release = vi.fn(async () => {});
  return { createdTensors: tensors, sessionRunMock: run, sessionReleaseMock: release };
});

vi.mock('onnxruntime-web/wasm', () => ({
  env: { wasm: { wasmPaths: {}, numThreads: 1 } },
  InferenceSession: {
    create: vi.fn(async () => ({
      inputNames: ['input'],
      outputNames: ['out0', 'out1'],
      run: sessionRunMock,
      release: sessionReleaseMock,
    })),
  },
  Tensor: class {
    dispose = vi.fn();
    constructor(
      public type: string,
      public data: Float32Array,
      public dims: number[],
    ) {
      createdTensors.push({ dispose: this.dispose, kind: 'input' });
    }
  },
}));

vi.mock('onnxruntime-web/ort-wasm-simd-threaded.wasm?url', () => ({ default: '/ort.wasm' }));
vi.mock('onnxruntime-web/ort-wasm-simd-threaded.mjs?url', () => ({ default: '/ort.mjs' }));

afterEach(() => {
  createdTensors.length = 0;
  sessionRunMock.mockClear();
  sessionReleaseMock.mockClear();
  vi.unstubAllGlobals();
});

describe('ONNX tensor disposal', () => {
  it('disposes input and output tensors in trackBeats, vocalCurve, and debugBeatLogits', async () => {
    vi.stubGlobal('self', { location: { href: 'http://localhost/' } });
    const { debugBeatLogits, trackBeats, vocalCurve, VOCAL_SR } = await import(
      '@/playback/automix/analysis/models'
    );

    const beatPcm = new Float32Array(22050 * 4).fill(0.1);
    await trackBeats(beatPcm, 0, 'final0');
    expect(createdTensors.length).toBeGreaterThanOrEqual(3);
    expect(createdTensors.every((t) => t.dispose.mock.calls.length === 1)).toBe(true);

    createdTensors.length = 0;
    const vocalPcm = new Float32Array(VOCAL_SR * 2).fill(0.1);
    await vocalCurve(vocalPcm, vocalPcm);
    expect(createdTensors.length).toBe(3);
    expect(createdTensors.every((t) => t.dispose.mock.calls.length === 1)).toBe(true);

    createdTensors.length = 0;
    const bench = await debugBeatLogits(beatPcm, 'all');
    expect(bench.beat).toBeInstanceOf(Float32Array);
    expect(createdTensors.length).toBe(3);
    expect(createdTensors.every((t) => t.dispose.mock.calls.length === 1)).toBe(true);
    expect(sessionReleaseMock).toHaveBeenCalledOnce();
  });
});
