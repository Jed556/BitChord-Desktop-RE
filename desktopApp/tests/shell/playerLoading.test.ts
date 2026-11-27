// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import { usePlayer } from '@/state/player';

vi.mock('@/shell/Lcd.svelte', () => ({ default: () => null }));
vi.mock('@/shell/VolumeControl.svelte', () => ({ default: () => null }));
vi.mock('@/components/music/FavoriteAction.svelte', () => ({ default: () => null }));

import PlayerBar from '@/shell/PlayerBar.svelte';
import ExpandedPlayerControls from '@/shell/ExpandedPlayerControls.svelte';

let app: ReturnType<typeof mount>;
let container: HTMLDivElement;
const initial = usePlayer.getState();

afterEach(async () => {
  if (app) await unmount(app);
  container?.remove();
  usePlayer.setState(initial);
  vi.clearAllMocks();
});

describe('desktop loading spinners', () => {
  it('renders a shortening and lengthening spinner with animate-spin and spinner-ring when loading in PlayerBar', () => {
    container = document.createElement('div');
    document.body.append(container);
    usePlayer.setState({
      nowPlaying: {
        videoId: 'test',
        title: 'Song',
        artist: 'Artist',
        artworkUrl: null,
        durationSec: 180,
        streamInfo: null,
        stream: null,
      },
      status: 'loading',
    });

    app = mount(PlayerBar, { target: container });
    flushSync();

    const button = container.querySelector<HTMLButtonElement>('[aria-label="Loading song"]')!;
    expect(button).not.toBeNull();
    expect(button.disabled).toBe(true);

    const spinner = button.querySelector('.spinner-ring')!;
    expect(spinner).not.toBeNull();
    expect(spinner.classList.contains('animate-spin')).toBe(true);
    expect(spinner.querySelector('.spinner-arc')).not.toBeNull();
  });

  it('renders the spinner in ExpandedPlayerControls when buffering', () => {
    container = document.createElement('div');
    document.body.append(container);
    usePlayer.setState({
      nowPlaying: {
        videoId: 'test',
        title: 'Song',
        artist: 'Artist',
        artworkUrl: null,
        durationSec: 180,
        streamInfo: null,
        stream: null,
      },
      status: 'buffering',
    });

    app = mount(ExpandedPlayerControls, { target: container });
    flushSync();

    const button = container.querySelector<HTMLButtonElement>('[aria-label="Loading song"]')!;
    expect(button).not.toBeNull();

    const spinner = button.querySelector('.spinner-ring')!;
    expect(spinner).not.toBeNull();
    expect(spinner.querySelector('.spinner-arc')).not.toBeNull();
  });
});
