// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Source, SpineModule } from '@/desktop/sources';

const workers: MockWorker[] = [];

class MockWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: { message?: string }) => void) | null = null;
  terminate = vi.fn();
  constructor() {
    workers.push(this);
  }
  postMessage(message: { type?: string; id?: number }) {
    if (message.type !== 'call') return;
    setTimeout(() => {
      this.onmessage?.({ data: { id: message.id, value: { tracks: [] } } });
    }, 10);
  }
}

vi.mock('@/desktop/preferences', () => ({ atmosAllowed: () => false }));
vi.mock('@/desktop/api', () => ({
  nativeRequest: vi.fn(async () => ({ status: 200, body: 'module.exports = {}', headers: {} })),
}));

import { disposeIdleModules, searchModules, unloadModules } from '@/desktop/modules';

const source: Source = {
  id: 'src-1',
  name: 'Source',
  url: 'https://example.com/index.json',
  kind: 'modules',
  settings: {},
  enabled: true,
  modules: [{ id: 'mod-1', name: 'Mod', download: '/mod.js' } satisfies SpineModule],
};

beforeEach(() => {
  workers.length = 0;
  vi.useFakeTimers();
  vi.stubGlobal('Worker', MockWorker);
});

afterEach(() => {
  unloadModules();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('caps workers per pool at 2 and terminates idle QuickJS workers after 45s', async () => {
  const calls = Promise.all([
    searchModules(source, 'a', 'HIGH'),
    searchModules(source, 'b', 'HIGH'),
    searchModules(source, 'c', 'HIGH'),
  ]);

  await vi.advanceTimersByTimeAsync(25);
  await calls;

  expect(workers).toHaveLength(2);
  expect(workers[0]!.terminate).not.toHaveBeenCalled();

  await vi.advanceTimersByTimeAsync(45_000);
  expect(workers[0]!.terminate).toHaveBeenCalledOnce();
  expect(workers[1]!.terminate).toHaveBeenCalledOnce();

  // Calling explicitly when no pools remain is a clean no-op.
  disposeIdleModules();
});
