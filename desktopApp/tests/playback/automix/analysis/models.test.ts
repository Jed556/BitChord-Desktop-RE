// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, expect, it, vi } from 'vitest';
import * as ort from 'onnxruntime-web/wasm';
import vite from '../../../../vite.config';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('loads vocals_umxhq_int8.onnx and returns a bounded vocal curve', async () => {
  const config = vite({ mode: 'production', command: 'build' });
  const publicDir = config.publicDir as string;
  const appRoot = resolve(import.meta.dirname, '../../../../');
  const ortDist = resolve(appRoot, 'node_modules/onnxruntime-web/dist');
  const realFetch = globalThis.fetch;

  vi.stubGlobal('self', { location: { href: `${pathToFileURL(appRoot).href}/` } });
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const parsed = new URL(url, `${pathToFileURL(appRoot).href}/`);
    if (parsed.pathname.endsWith('/models/vocals_umxhq_int8.onnx')) {
      return new Response(readFileSync(resolve(publicDir, 'models/vocals_umxhq_int8.onnx')), {
        status: 200,
        headers: { 'content-type': 'application/octet-stream' },
      });
    }
    if (parsed.pathname.endsWith('.wasm')) {
      const name = parsed.pathname.split('/').pop()!;
      return new Response(readFileSync(resolve(ortDist, name)), {
        status: 200,
        headers: { 'content-type': 'application/wasm' },
      });
    }
    return realFetch(input, init);
  });

  const { vocalCurve, VOCAL_SR } = await import('@/playback/automix/analysis/models');
  ort.env.wasm.wasmPaths = {
    wasm: pathToFileURL(resolve(ortDist, 'ort-wasm-simd-threaded.wasm')).href,
    mjs: pathToFileURL(resolve(ortDist, 'ort-wasm-simd-threaded.mjs')).href,
  };

  const samples = Math.floor(VOCAL_SR * 2);
  const left = new Float32Array(samples);
  const right = new Float32Array(samples);
  for (let i = 0; i < samples; i++) {
    const v = 0.25 * Math.sin((2 * Math.PI * 440 * i) / VOCAL_SR);
    left[i] = v;
    right[i] = v;
  }

  const curve = await vocalCurve(left, right);
  expect(curve).not.toBeNull();
  expect(curve!.length).toBeGreaterThan(80);
  expect(Array.from(curve!).every((v) => Number.isFinite(v) && v >= 0 && v <= 1)).toBe(true);
});
