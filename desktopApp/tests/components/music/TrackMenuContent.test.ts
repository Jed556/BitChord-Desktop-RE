import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import TrackMenuContent from '@/components/music/TrackMenuContent.svelte';
import { usePlayer } from '@/state/player';
import {
  isOriginalBypassed,
  isUpgradeRequested,
  playbackStreams,
  rememberPlaybackStream,
  parseStream,
  setOriginalBypassed,
  useSources,
  type Source,
} from '@/desktop/sources';
import type { Track } from '@/data/music/types';

const playlistOptionsEnabledCalls = vi.hoisted(() => [] as boolean[]);

vi.mock('@/data/music/queries', () => ({
  useSignedIn: () => ({ current: false }),
  useLikeStatus: (input: unknown) => {
    if (typeof input === 'function') input();
    return { data: 'INDIFFERENT', isPending: false };
  },
  useSetLiked: () => ({ mutate: vi.fn() }),
  useSetDisliked: () => ({ mutate: vi.fn() }),
  usePlaylistOptions: (videoId: unknown, enabled: unknown) => {
    if (typeof videoId === 'function') videoId();
    if (typeof enabled === 'function') {
      playlistOptionsEnabledCalls.push(Boolean(enabled()));
    }
    return { data: [] };
  },
  useAddToPlaylist: () => ({ mutate: vi.fn() }),
}));
vi.mock('@/desktop/musicVersions', () => ({ counterpartVersion: async () => null }));
vi.mock('@/data/music/api', () => ({ fetchRadio: vi.fn(), findArtistPageId: vi.fn() }));
vi.mock('@/shell/nowPlayingLinks', () => ({ albumPageFor: vi.fn() }));

const track = {
  videoId: 'quality-menu-track',
  title: 'Song',
  artists: [{ name: 'Artist', id: null }],
  album: null,
  durationSec: 180,
  explicit: false,
  thumbnail: null,
  index: null,
  plays: null,
} satisfies Track;
const source: Source = {
  id: 'best',
  name: 'Source',
  url: 'https://example.com',
  kind: 'addon',
  enabled: true,
  settings: {},
};
const initial = usePlayer.getState();
let app: ReturnType<typeof mount> | undefined;
let target: HTMLDivElement;
const reload = vi.fn(),
  close = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  playlistOptionsEnabledCalls.length = 0;
  playbackStreams.clear();
  setOriginalBypassed(track.videoId, false);
  useSources.setState({ ready: true, sources: [source, { ...source, id: 'current' }] });
  target = document.createElement('div');
  document.body.append(target);
  setStream('direct');
});
afterEach(async () => {
  if (app) await unmount(app);
  app = undefined;
  target.remove();
  usePlayer.setState(initial);
  playbackStreams.clear();
  setOriginalBypassed(track.videoId, false);
});
function setStream(mode: 'direct' | 'addon' | 'cache', sourceId?: string) {
  usePlayer.setState({
    reloadCurrentTrack: reload,
    nowPlaying: {
      videoId: track.videoId,
      title: track.title,
      artist: 'Artist',
      artworkUrl: null,
      durationSec: 180,
      streamInfo: null,
      stream: {
        mode,
        sourceId,
        codec: 'flac',
        bitDepth: 16,
        sampleRateHz: 44100,
        bitrateKbps: 900,
        channels: 2,
        itag: null,
        client: 'test',
      },
    },
  });
}
function render(menuTrack = track, queueIndex?: number) {
  app = mount(TrackMenuContent, {
    target,
    props: { track: menuTrack, queueIndex, onClose: close, onOpenInfo: vi.fn() },
  });
  flushSync();
}
function action(label: string) {
  return [...target.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(
    (button) => button.textContent?.trim() === label,
  );
}

it('shows separate upgrade and revert actions on a lossless source below the top source', () => {
  setStream('addon', 'current');
  render();
  expect(action('Upgrade Quality')).toBeDefined();
  expect(action('Revert to Original')).toBeDefined();
  action('Revert to Original')!.click();
  expect(isOriginalBypassed(track.videoId)).toBe(true);
  expect(reload).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
});

it('hides upgrade at the top source and responds to source reordering and disabling', () => {
  setStream('addon', 'best');
  render();
  expect(action('Upgrade Quality')).toBeUndefined();
  expect(action('Revert to Original')).toBeDefined();
  useSources.setState({ sources: [{ ...source, id: 'higher' }, source] });
  flushSync();
  expect(action('Upgrade Quality')).toBeDefined();
  useSources.setState({ sources: [{ ...source, id: 'higher', enabled: false }, source] });
  flushSync();
  expect(action('Upgrade Quality')).toBeUndefined();
});

it.each(['direct', 'cache'] as const)('offers only upgrade for original %s playback', (mode) => {
  setStream(mode);
  render();
  expect(action('Upgrade Quality')).toBeDefined();
  expect(action('Revert to Original')).toBeUndefined();
  action('Upgrade Quality')!.click();
  expect(isUpgradeRequested(track.videoId)).toBe(true);
  expect(reload).toHaveBeenCalledOnce();
});

it('preserves the current upgraded stream when requesting another upgrade', () => {
  const stream = {
    ...parseStream({ url: 'https://example.com/song.flac', codec: 'flac' }, 'Source'),
    sourceId: 'current',
  };
  rememberPlaybackStream(track.videoId, stream);
  setStream('addon', 'current');
  render();
  action('Upgrade Quality')!.click();
  expect(playbackStreams.get(track.videoId)).toBe(stream);
  expect(isOriginalBypassed(track.videoId)).toBe(false);
});

it('hides quality actions for a different track', () => {
  render({ ...track, videoId: 'other-track' });
  expect(action('Upgrade Quality')).toBeUndefined();
  expect(action('Revert to Original')).toBeUndefined();
});

it('shows queue-specific controls when rendered for an upcoming queue item', () => {
  const jumpTo = vi.fn();
  const removeAt = vi.fn();
  usePlayer.setState({
    index: 0,
    queue: [
      { entryId: '0', track, tier: 'user', source: null },
      { entryId: '1', track: { ...track, videoId: 'next-track' }, tier: 'user', source: null },
      { entryId: '2', track: { ...track, videoId: 'future-track' }, tier: 'user', source: null },
    ],
    jumpTo,
    removeAt,
  });

  render({ ...track, videoId: 'future-track' }, 2);

  expect(action('Play Now')).toBeDefined();
  expect(action('Play Next')).toBeDefined();
  expect(action('Remove from Queue')).toBeDefined();
  expect(action('Add to Queue')).toBeUndefined();

  action('Play Now')!.click();
  expect(jumpTo).toHaveBeenCalledWith(2);
  expect(close).toHaveBeenCalled();

  action('Remove from Queue')!.click();
  expect(removeAt).toHaveBeenCalledWith(2);
});

it('omits Play Next when queue item is already next in line', () => {
  usePlayer.setState({
    index: 0,
    queue: [
      { entryId: '0', track, tier: 'user', source: null },
      { entryId: '1', track: { ...track, videoId: 'next-track' }, tier: 'user', source: null },
    ],
  });

  render({ ...track, videoId: 'next-track' }, 1);

  expect(action('Play Now')).toBeDefined();
  expect(action('Play Next')).toBeUndefined();
  expect(action('Remove from Queue')).toBeDefined();
});

it('omits queue manipulation controls for the currently playing item', () => {
  usePlayer.setState({
    index: 0,
    queue: [{ entryId: '0', track, tier: 'user', source: null }],
  });

  render(track, 0);

  expect(action('Play Now')).toBeUndefined();
  expect(action('Play Next')).toBeUndefined();
  expect(action('Remove from Queue')).toBeUndefined();
  expect(action('Add to Queue')).toBeUndefined();
});

it('removes and inserts the track as Play Next when triggered from an upcoming queue row', () => {
  const removeAt = vi.fn();
  const playNext = vi.fn();
  const futureTrack = { ...track, videoId: 'future-track', title: 'Future Song' };
  usePlayer.setState({
    index: 0,
    queue: [
      { entryId: '0', track, tier: 'user', source: null },
      { entryId: '1', track: { ...track, videoId: 'next-track' }, tier: 'user', source: null },
      { entryId: '2', track: futureTrack, tier: 'user', source: null },
    ],
    removeAt,
    playNext,
  });

  render(futureTrack, 2);
  action('Play Next')!.click();

  expect(close).toHaveBeenCalledOnce();
  expect(removeAt).toHaveBeenCalledWith(2);
  expect(playNext).toHaveBeenCalledWith([futureTrack]);
});

it('snapshots the track before onClose clears parent state on Play Next and Song Info', () => {
  let currentTrack: Track | null = { ...track, videoId: 'closing-track', title: 'Closing Song' };
  const playNext = vi.fn();
  const onOpenInfo = vi.fn();
  usePlayer.setState({ playNext });

  app = mount(TrackMenuContent, {
    target,
    props: {
      get track() {
        return currentTrack!;
      },
      onClose: () => {
        currentTrack = null;
      },
      onOpenInfo,
    },
  });
  flushSync();

  action('Play Next')!.click();
  expect(playNext).toHaveBeenCalledWith([
    expect.objectContaining({ videoId: 'closing-track', title: 'Closing Song' }),
  ]);

  currentTrack = { ...track, videoId: 'closing-track-2', title: 'Closing Song 2' };
  flushSync();
  action('Song Info')!.click();
  expect(onOpenInfo).toHaveBeenCalledWith(
    expect.objectContaining({ videoId: 'closing-track-2', title: 'Closing Song 2' }),
  );
});

it('shows Play Now, Play Next, and Remove from Queue for a history track in the queue', () => {
  const jumpTo = vi.fn();
  const removeAt = vi.fn();
  const playNext = vi.fn();
  const historyTrack = { ...track, videoId: 'history-track', title: 'History Song' };
  usePlayer.setState({ index: 2, jumpTo, removeAt, playNext });

  render(historyTrack, 0);

  expect(action('Play Now')).not.toBeNull();
  expect(action('Play Next')).not.toBeNull();
  expect(action('Remove from Queue')).not.toBeNull();

  action('Play Now')!.click();
  expect(jumpTo).toHaveBeenCalledWith(0);
});

it('evaluates playlist options enabled getter synchronously during mount without TDZ errors', async () => {
  render(track);
  expect(playlistOptionsEnabledCalls).toEqual([true]);

  playlistOptionsEnabledCalls.length = 0;
  await unmount(app!);
  app = undefined;

  render({ ...track, videoId: 'bclocal:song-1' });
  expect(playlistOptionsEnabledCalls).toEqual([false]);

  playlistOptionsEnabledCalls.length = 0;
  await unmount(app!);
  app = undefined;

  render({ ...track, videoId: 'bcsrc:addon:song-2' });
  expect(playlistOptionsEnabledCalls).toEqual([false]);
});
