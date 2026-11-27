// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import vite from '../../vite.config';
import { BEAT_MODELS } from '../../src/playback/automix/modelChoices';

it.each(['browser', 'production'])('ships the AutoMix models in %s mode', (mode) => {
  const config = vite({ mode, command: mode === 'production' ? 'build' : 'serve' });
  expect(typeof config.publicDir).toBe('string');
  for (const url of [...BEAT_MODELS.map((model) => model.url), '/models/vocals_umxhq_int8.onnx']) {
    const bytes = readFileSync(resolve(config.publicDir as string, url.slice(1)));
    // Missing routes can return index.html instead; require actual ONNX protobuf bytes.
    expect(bytes[0]).toBe(0x08);
    expect(bytes.byteLength).toBeGreaterThan(1_000_000);
  }
});
