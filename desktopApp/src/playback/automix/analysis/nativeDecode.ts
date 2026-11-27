import { invoke } from '@/desktop/api';
import { VOCAL_SR } from './constants';
import type { PreparationInput, PreparationOutput } from './nativePreparation';
import type { PreparedAnalysisAudio } from './preparePcm';

const PREPARATION_TIMEOUT_MS = 120_000;

function assembleNativeAudio(id: string, signal: AbortSignal): Promise<PreparedAnalysisAudio> {
  signal.throwIfAborted();
  const worker = new Worker(new URL('./nativePreparation.worker.ts', import.meta.url), {
    type: 'module',
  });
  return new Promise<PreparedAnalysisAudio>((resolve, reject) => {
    let settled = false;
    let reading = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cleanup = () => {
      clearTimeout(timer);
      worker.removeEventListener('message', message);
      worker.removeEventListener('error', error);
      worker.removeEventListener('messageerror', messageError);
      signal.removeEventListener('abort', abort);
    };
    const fail = (reason: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(reason);
    };
    const read = async () => {
      if (reading) throw new Error('Overlapping native preparation reads');
      reading = true;
      try {
        const part = await invoke<ArrayBuffer>('desktop_automix_decode_read', { id });
        if (settled) return;
        signal.throwIfAborted();
        // The page loses ownership immediately. Assembly and filtering allocations
        // belong to the temporary worker, not the renderer's long-lived heap.
        worker.postMessage({ type: 'packet', packet: part } satisfies PreparationInput, [part]);
      } finally {
        reading = false;
      }
    };
    const message = (event: MessageEvent<PreparationOutput>) => {
      if (settled) return;
      if (event.data.type === 'next') void read().catch(fail);
      else if (event.data.type === 'error') fail(new Error(event.data.message));
      else if (event.data.type === 'prepared') {
        settled = true;
        cleanup();
        resolve(event.data.audio);
      } else fail(new Error('Unknown native preparation response'));
    };
    const error = (event: ErrorEvent) =>
      fail(new Error(event.message || 'AutoMix preparation worker failed'));
    const messageError = () => fail(new Error('AutoMix preparation buffer transfer failed'));
    const abort = () => fail(signal.reason ?? new Error('AutoMix preparation cancelled'));
    worker.addEventListener('message', message);
    worker.addEventListener('error', error);
    worker.addEventListener('messageerror', messageError);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) {
      abort();
      return;
    }
    timer = setTimeout(
      () => fail(new Error('AutoMix preparation timed out')),
      PREPARATION_TIMEOUT_MS,
    );
    try {
      worker.postMessage({ type: 'start' } satisfies PreparationInput);
    } catch (reason) {
      fail(reason);
    }
  }).finally(() => worker.terminate());
}

/** Native packets and worker acknowledgements both apply backpressure. */
export async function decodeNativeAudio(bytes: ArrayBuffer, signal: AbortSignal) {
  signal.throwIfAborted();
  const id = crypto.randomUUID();
  const releases: Promise<void>[] = [];
  const release = () => {
    const pending = invoke<void>('desktop_automix_decode_release', { id }).catch(() => {});
    releases.push(pending);
    return pending;
  };
  signal.addEventListener('abort', release, { once: true });
  try {
    const info = await invoke<{ sampleRate: number }>('desktop_automix_decode_start', bytes, {
      headers: { 'x-bitchord-decode-id': id },
    });
    signal.throwIfAborted();
    if (info.sampleRate !== VOCAL_SR) throw new Error('Unexpected native analysis sample rate');
    return await assembleNativeAudio(id, signal);
  } catch (error) {
    signal.throwIfAborted();
    if (error && typeof error === 'object' && 'kind' in error && error.kind === 'unsupported')
      return null;
    throw error;
  } finally {
    signal.removeEventListener('abort', release);
    await release();
    await Promise.all(releases);
  }
}
