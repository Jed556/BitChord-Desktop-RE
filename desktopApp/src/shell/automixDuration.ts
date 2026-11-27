import type { AutoDJSnapshot } from '@/playback/automix';

/** A duration from the mix plan, never the user's maximum blend setting. */
export function automixDuration(
  state: Pick<AutoDJSnapshot, 'transitionDuration' | 'beatSec'>,
): string | null {
  const seconds = state.transitionDuration;
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return null;
  if (state.beatSec && Number.isFinite(state.beatSec) && state.beatSec > 0) {
    const bars = +(seconds / (4 * state.beatSec)).toFixed(1);
    if (bars > 0) return `${bars} ${bars === 1 ? 'Bar' : 'Bars'}`;
  }
  return `${seconds.toFixed(1)}s`;
}
