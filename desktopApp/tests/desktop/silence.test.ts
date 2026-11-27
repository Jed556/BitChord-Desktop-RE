import { afterEach, describe, expect, it, vi } from 'vitest';
import { startSilenceSkipping } from '@/desktop/silence';
import { useDesktopPreferences, validatePreferences } from '@/desktop/preferences';
import { usePlayer } from '@/state/player';

describe('startSilenceSkipping', () => {
  const initialPlayer = usePlayer.getState();
  const initialPrefs = useDesktopPreferences.getState().values;

  afterEach(() => {
    usePlayer.setState(initialPlayer);
    useDesktopPreferences.setState({ values: initialPrefs });
    vi.restoreAllMocks();
  });

  it('does not schedule polling intervals when skipSilence is disabled', () => {
    const intervalSpy = vi.spyOn(globalThis, 'setInterval');
    useDesktopPreferences.setState({
      values: validatePreferences({ ...initialPrefs, skipSilence: false }),
    });
    const stop = startSilenceSkipping();
    try {
      expect(intervalSpy).not.toHaveBeenCalled();
    } finally {
      stop();
    }
  });
});
