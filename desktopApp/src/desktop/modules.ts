import { atmosAllowed } from './preferences';
import { nativeRequest } from './api';
import type { Quality, Source, SourceTrack, SpineModule } from './sources';

interface Call {
  id: number;
  source: Source;
  module: SpineModule;
  code: string;
  method: string;
  args: unknown[];
}
class ModuleHost {
  worker = new Worker(new URL('./module.worker.ts', import.meta.url), { type: 'module' });
  next = 0;
  pending = new Map<
    number,
    {
      resolve: (value: unknown) => void;
      reject: (error: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  busy = false;
  constructor() {
    this.worker.onmessage = async ({ data }) => {
      if (data.type === 'fetch') {
        try {
          const response = await nativeRequest(data.url, data.init);
          this.worker.postMessage({ type: 'fetch-result', id: data.id, response });
        } catch (error) {
          this.worker.postMessage({ type: 'fetch-result', id: data.id, error: String(error) });
        }
        return;
      }
      const call = this.pending.get(data.id);
      if (!call) return;
      clearTimeout(call.timer);
      this.pending.delete(data.id);
      if (data.error) call.reject(new Error(data.error));
      else call.resolve(data.value);
    };
    this.worker.onerror = (event) => this.dispose(new Error(event.message || 'The module worker failed'));
  }
  call(task: Omit<Call, 'id'>): Promise<unknown> {
    const id = ++this.next;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => this.dispose(new Error('The module exceeded its 45 second execution limit')),
        45_000,
      );
      this.pending.set(id, { resolve, reject, timer });
      this.worker.postMessage({ type: 'call', id, ...task });
    });
  }
  dispose(error = new Error('The source was changed')) {
    this.worker.terminate();
    for (const call of this.pending.values()) {
      clearTimeout(call.timer);
      call.reject(error);
    }
    this.pending.clear();
  }
}

const MODULE_IDLE_MS = 15_000;
const MAX_POOLS = 2;
const MAX_WORKERS_PER_POOL = 2;

const pools = new Map<
  string,
  { workers: ModuleHost[]; waiters: (() => void)[]; code: Promise<string>; touched: number }
>();

let idleSweepTimer: ReturnType<typeof setTimeout> | null = null;

function clearIdleSweep(): void {
  if (idleSweepTimer !== null) {
    clearTimeout(idleSweepTimer);
    idleSweepTimer = null;
  }
}

export function disposeIdleModules(maxAgeMs = MODULE_IDLE_MS, now = Date.now()): void {
  let nextDelay = Infinity;
  for (const [key, pool] of pools.entries()) {
    const allIdle = pool.waiters.length === 0 && pool.workers.every((w) => !w.busy);
    if (allIdle) {
      const age = now - pool.touched;
      if (age >= maxAgeMs) {
        pool.workers.forEach((w) => w.dispose());
        pools.delete(key);
      } else {
        nextDelay = Math.min(nextDelay, maxAgeMs - age);
      }
    } else {
      nextDelay = Math.min(nextDelay, maxAgeMs);
    }
  }
  clearIdleSweep();
  if (Number.isFinite(nextDelay) && pools.size > 0) {
    scheduleIdleSweep(Math.max(1, nextDelay));
  }
}

function scheduleIdleSweep(delayMs = MODULE_IDLE_MS): void {
  if (idleSweepTimer !== null || pools.size === 0) return;
  idleSweepTimer = setTimeout(() => {
    idleSweepTimer = null;
    disposeIdleModules();
  }, delayMs);
}
const keyOf = (source: Source, module: SpineModule) =>
  JSON.stringify([source.id, source.url, module.id, module.version, module.download]);

async function execute(
  source: Source,
  module: SpineModule,
  method: string,
  args: unknown[],
): Promise<unknown> {
  const key = keyOf(source, module);
  let pool = pools.get(key);
  if (!pool) {
    if (pools.size >= MAX_POOLS) {
      const idle = [...pools.entries()]
        .filter(([, p]) => p.waiters.length === 0 && p.workers.every((w) => !w.busy))
        .sort((a, b) => a[1].touched - b[1].touched)[0];
      if (idle) {
        idle[1].workers.forEach((w) => w.dispose());
        pools.delete(idle[0]);
      }
    }
    const download = new URL(module.download, source.url).toString();
    const code = nativeRequest(download).then((r) => {
      if (r.status < 200 || r.status >= 300) throw new Error(`Module download returned ${r.status}`);
      return r.body;
    });
    pool = { workers: [], waiters: [], code, touched: Date.now() };
    pools.set(key, pool);
    code.catch(() => pools.delete(key));
  }
  pool.touched = Date.now();
  let worker = pool.workers.find((w) => !w.busy);
  while (!worker && pool.workers.length >= MAX_WORKERS_PER_POOL) {
    await new Promise<void>((resolve) => pool!.waiters.push(resolve));
    worker = pool.workers.find((w) => !w.busy);
  }
  if (!worker) {
    worker = new ModuleHost();
    pool.workers.push(worker);
  }
  worker.busy = true;
  try {
    return await worker.call({ source, module, code: await pool.code, method, args });
  } catch (error) {
    worker.dispose();
    pool.workers = pool.workers.filter((w) => w !== worker);
    throw error;
  } finally {
    worker.busy = false;
    pool.touched = Date.now();
    pool.waiters.shift()?.();
    scheduleIdleSweep();
  }
}

function context(source: Source, quality: Quality) {
  return {
    settings: Object.fromEntries(
      Object.entries({ ...source.settings, quality, dolbyAtmos: String(atmosAllowed()) }).map(
        ([key, value]) => [key, { value }],
      ),
    ),
  };
}
export async function searchModules(source: Source, query: string, quality: Quality) {
  const answers = await Promise.allSettled(
    (source.modules ?? []).map(async (module) => {
      const response = (await execute(source, module, 'searchTracks', [
        query,
        50,
        context(source, quality),
      ])) as { tracks?: Record<string, unknown>[] };
      return { module, rows: Array.isArray(response?.tracks) ? response.tracks : [] };
    }),
  );
  const successes = answers.filter(
    (a): a is PromiseFulfilledResult<{ module: SpineModule; rows: Record<string, unknown>[] }> =>
      a.status === 'fulfilled',
  );
  if (!successes.length && answers.length)
    throw new Error(
      answers
        .map((a) => (a.status === 'rejected' ? String(a.reason) : ''))
        .filter(Boolean)
        .join('; '),
    );
  return successes.map((a) => a.value);
}
export async function moduleStream(
  source: Source,
  track: SourceTrack,
  quality: Quality,
): Promise<Record<string, unknown>> {
  const module = source.modules?.find((m) => m.id === track.moduleId);
  if (!module) throw new Error('This module is no longer in the source index');
  return (await execute(source, module, 'getTrackStreamUrl', [
    track.nativeId,
    quality,
    context(source, quality),
  ])) as Record<string, unknown>;
}
export function unloadModules() {
  clearIdleSweep();
  for (const pool of pools.values()) {
    pool.workers.forEach((w) => w.dispose());
    pool.waiters.splice(0).forEach((w) => w());
  }
  pools.clear();
}
