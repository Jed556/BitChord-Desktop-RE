/** Wait for decoded audio at the requested position, including after a seek. */
function playable(audio: HTMLAudioElement, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  if (!audio.seeking && audio.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA)
    return Promise.resolve();
  return new Promise((resolve, reject) => {
    const events = ['canplay', 'seeked', 'playing', 'timeupdate'];
    const finish = (error?: unknown) => {
      clearTimeout(timer);
      for (const event of events) audio.removeEventListener(event, ready);
      audio.removeEventListener('error', failed);
      signal.removeEventListener('abort', aborted);
      error ? reject(error) : resolve();
    };
    const ready = () => {
      if (!audio.seeking && audio.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) finish();
    };
    const failed = () => finish(new Error(audio.error?.message || 'Replacement audio failed'));
    const aborted = () => finish(signal.reason);
    const timer = setTimeout(
      () => finish(new Error('Replacement audio did not become ready')),
      15_000,
    );
    for (const event of events) audio.addEventListener(event, ready);
    audio.addEventListener('error', failed);
    signal.addEventListener('abort', aborted, { once: true });
    ready();
  });
}

function delay(signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const aborted = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', aborted);
      resolve();
    }, 20);
    signal.addEventListener('abort', aborted, { once: true });
  });
}

/** Prepare a muted replacement against the live clock, rather than its position before loading. */
export async function alignSourceHandoff(
  outgoing: HTMLAudioElement,
  incoming: HTMLAudioElement,
  offsetSec: number,
  signal: AbortSignal,
): Promise<void> {
  let bufferingMs = 0;
  for (let attempt = 0; attempt < 4; attempt++) {
    signal.throwIfAborted();
    incoming.playbackRate = outgoing.playbackRate;
    // A remote seek can take longer than the clock tolerance. Buffer slightly
    // ahead on the next attempt, then let the outgoing song reach that point.
    const lead =
      !outgoing.paused && bufferingMs > 40
        ? Math.min(3, (bufferingMs / 1000) * outgoing.playbackRate + 0.15)
        : 0;
    if (lead) incoming.pause();
    const target = Math.max(0, outgoing.currentTime + offsetSec + lead);
    if (Number.isFinite(incoming.duration) && target >= incoming.duration - 0.1)
      throw new Error('The replacement has already ended at this position');
    if (Math.abs(incoming.currentTime - target) > 0.02) incoming.currentTime = target;
    const started = performance.now();
    await playable(incoming, signal);
    bufferingMs = performance.now() - started;
    signal.throwIfAborted();
    const waiting = performance.now();
    while (
      lead &&
      !outgoing.paused &&
      incoming.currentTime - Math.max(0, outgoing.currentTime + offsetSec) > 0.02
    ) {
      if (performance.now() - waiting > 15_000)
        throw new Error('The playing song stopped advancing');
      await delay(signal);
    }
    if (outgoing.paused) incoming.pause();
    else await incoming.play();
    signal.throwIfAborted();
    if (Math.abs(incoming.currentTime - Math.max(0, outgoing.currentTime + offsetSec)) <= 0.05)
      return;
  }
  throw new Error('The replacement could not catch up to the playing song');
}
