import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import TrackMenuContent from '@/components/music/TrackMenuContent.svelte';
import { usePlayer } from '@/state/player';
import type { Track } from '@/data/music/types';

const lookup = vi.hoisted(() => vi.fn());
vi.mock('@/desktop/musicVersions', () => ({ counterpartVersion: lookup }));
vi.mock('@/data/music/queries', () => ({
  useSignedIn: () => ({ current: false }),
  useLikeStatus: () => ({ data: 'INDIFFERENT', isPending: false }),
  useSetLiked: () => ({ mutate: vi.fn() }),
  useSetDisliked: () => ({ mutate: vi.fn() }),
  usePlaylistOptions: () => ({ data: [] }),
  useAddToPlaylist: () => ({ mutate: vi.fn() }),
}));
vi.mock('@/data/music/api', () => ({ fetchRadio: vi.fn(), findArtistPageId: vi.fn() }));
vi.mock('@/shell/nowPlayingLinks', () => ({ albumPageFor: vi.fn() }));

const audio: Track = {
  videoId: 'song',
  title: 'Headstart',
  artists: [{ name: 'Ritt Momney', id: null }],
  album: null,
  durationSec: 180,
  explicit: false,
  thumbnail: null,
  index: null,
  plays: null,
};
const video: Track = { ...audio, videoId: 'video', musicVideo: true };
const initial = usePlayer.getState();
const close = vi.fn();
const replace = vi.fn(async () => {});
let app: ReturnType<typeof mount>;
let target: HTMLDivElement;

beforeEach(() => {
  vi.clearAllMocks();
  target = document.createElement('div');
  document.body.append(target);
  usePlayer.setState({
    nowPlaying: {
      videoId: audio.videoId,
      title: audio.title,
      artist: 'Ritt Momney',
      artworkUrl: null,
      durationSec: 180,
      stream: null,
      streamInfo: null,
    },
    status: 'playing',
    replaceCurrentTrack: replace,
  });
});
afterEach(async () => {
  if (app) await unmount(app);
  target.remove();
  usePlayer.setState(initial);
});
function render(track = audio) {
  app = mount(TrackMenuContent, { target, props: { track, onClose: close, onOpenInfo: vi.fn() } });
  flushSync();
}
function action(label: string) {
  return [...target.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((button) =>
    button.textContent?.includes(label),
  );
}

describe('player audio/video menu action', () => {
  it('shows discovery progress and switches to the resolved video', async () => {
    let resolve!: (track: Track) => void;
    lookup.mockReturnValue(
      new Promise<Track>((done) => {
        resolve = done;
      }),
    );
    render();
    expect(action('Switch to Video')?.disabled).toBe(true);
    expect(target.querySelector('[aria-label="Finding alternate version"]')).not.toBeNull();
    resolve(video);
    await vi.waitFor(() => {
      flushSync();
      expect(action('Switch to Video')?.disabled).toBe(false);
    });
    action('Switch to Video')!.click();
    expect(close).toHaveBeenCalledOnce();
    expect(replace).toHaveBeenCalledWith(video);
  });

  it('offers the reverse audio switch for a music video', async () => {
    lookup.mockResolvedValue(audio);
    usePlayer.setState({
      nowPlaying: { ...usePlayer.getState().nowPlaying!, videoId: video.videoId },
    });
    render(video);
    await vi.waitFor(() => {
      flushSync();
      expect(action('Switch to Audio')?.disabled).toBe(false);
    });
    action('Switch to Audio')!.click();
    expect(replace).toHaveBeenCalledWith(audio);
  });

  it('shows Video Unavailable / Audio Unavailable as the button text when no counterpart exists', async () => {
    lookup.mockResolvedValue(null);
    render();
    await vi.waitFor(() => {
      flushSync();
      expect(action('Video Unavailable')).toBeDefined();
    });
    expect(action('Switch to Video')).toBeUndefined();
    expect(action('Video Unavailable')?.disabled).toBe(true);
    expect(action('Video Unavailable')?.textContent?.trim()).toBe('Video Unavailable');
    expect(replace).not.toHaveBeenCalled();

    await unmount(app);
    usePlayer.setState({
      nowPlaying: { ...usePlayer.getState().nowPlaying!, videoId: video.videoId },
    });
    render(video);
    await vi.waitFor(() => {
      flushSync();
      expect(action('Audio Unavailable')).toBeDefined();
    });
    expect(action('Switch to Audio')).toBeUndefined();
    expect(action('Audio Unavailable')?.disabled).toBe(true);
    expect(action('Audio Unavailable')?.textContent?.trim()).toBe('Audio Unavailable');
  });

  it.each(['another-song', 'bclocal:file', 'bcsrc:track'])(
    'omits version actions for an ineligible track: %s',
    (videoId) => {
      if (videoId !== 'another-song') {
        usePlayer.setState({ nowPlaying: { ...usePlayer.getState().nowPlaying!, videoId } });
      }
      render({ ...audio, videoId });
      expect(action('Switch to Video')).toBeUndefined();
      expect(lookup).not.toHaveBeenCalled();
    },
  );
});
