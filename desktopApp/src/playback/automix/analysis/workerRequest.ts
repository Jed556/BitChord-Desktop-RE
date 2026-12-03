import type { AnalyzeRequest, ModelRequest, AnalyzeResponse } from './workerProtocol';

/** One analysis request owns its listeners and deadline, including cancellation. */
export function requestAnalysis(
  worker: Worker,
  input: AnalyzeRequest | ModelRequest,
  transfer: Transferable[],
  progress: (message: string) => void,
  signal: AbortSignal,
  timeoutMs = 120_000,
): Promise<AnalyzeResponse> {
  return new Promise((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cleanup = () => {
      worker.terminate();
      clearTimeout(timer);
      worker.removeEventListener('message', message);
      worker.removeEventListener('error', error);
      signal.removeEventListener('abort', abort);
    };
    const fail = (reason: unknown) => {
      cleanup();
      reject(reason);
    };
    const message = (event: MessageEvent<AnalyzeResponse>) => {
      if (event.data.fileKey !== input.fileKey) return;
      if (event.data.type === 'progress') {
        progress(event.data.message ?? 'working');
        return;
      }
      cleanup();
      resolve(event.data);
    };
    const error = (event: ErrorEvent) => fail(new Error(event.message || 'AutoMix worker failed'));
    const abort = () => fail(signal.reason ?? new Error('AutoMix analysis cancelled'));
    if (signal.aborted) {
      abort();
      return;
    }
    worker.addEventListener('message', message);
    worker.addEventListener('error', error);
    signal.addEventListener('abort', abort, { once: true });
    timer = setTimeout(
      () => fail(new Error('AutoMix analysis timed out; using crossfade')),
      timeoutMs,
    );
    try {
      worker.postMessage(input, transfer);
    } catch (reason) {
      fail(reason);
    }
  });
}
