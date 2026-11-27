import { afterEach, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import Lcd from '@/shell/Lcd.svelte';
import { usePlayer } from '@/state/player';
import { getVideoElement, useVideo } from '@/state/video';
import type { Track } from '@/data/music/types';

vi.mock('@/data/canvas/useCanvas', () => ({ useTrackCanvas: () => ({ current: null }) }));
vi.mock('@/shell/Scrubber.svelte', () => ({ default: () => null }));
vi.mock('lucide-svelte', () => ({ Maximize2: () => null }));

const initial = usePlayer.getState();
let app: ReturnType<typeof mount>;
let target: HTMLDivElement;
afterEach(async () => {
  if (app) await unmount(app);
  target?.remove();
  usePlayer.setState(initial);
  useVideo.setState({ videoId: null });
});

it('requests the video before its first frame is ready and releases it after switching to audio', () => {
  const track: Track = {
    videoId: 'video',
    title: 'Song',
    artists: [],
    album: null,
    durationSec: 180,
    explicit: false,
    thumbnail: null,
    index: null,
    plays: null,
    musicVideo: true,
  };
  const entry = { entryId: 'entry', track, tier: 'context' as const, source: null };
  const nowPlaying = {
    videoId: track.videoId,
    title: track.title,
    artist: '',
    artworkUrl: null,
    durationSec: 180,
    stream: null,
    streamInfo: null,
  };
  usePlayer.setState({ queue: [entry], index: 0, nowPlaying });
  useVideo.setState({ videoId: null });
  target = document.createElement('div');
  document.body.append(target);
  app = mount(Lcd, { target });
  flushSync();
  expect(useVideo.getState().surfaces).toBe(1);
  expect(target.contains(getVideoElement())).toBe(true);
  expect(getVideoElement().parentElement?.classList.contains('opacity-0')).toBe(true);

  useVideo.setState({ videoId: track.videoId });
  flushSync();
  expect(getVideoElement().parentElement?.classList.contains('opacity-0')).toBe(false);
  expect(useVideo.getState().surfaces).toBe(1);

  usePlayer.setState({
    queue: [{ ...entry, track: { ...track, videoId: 'audio', musicVideo: false } }],
    nowPlaying: { ...nowPlaying, videoId: 'audio' },
  });
  flushSync();
  expect(useVideo.getState().surfaces).toBe(0);
  expect(target.contains(getVideoElement())).toBe(false);
});

it('keeps art state until video is loaded during a version switch to video', () => {
  const audioTrack: Track = {
    videoId: 'audio-id',
    title: 'Song',
    artists: [],
    album: null,
    durationSec: 180,
    explicit: false,
    thumbnail: 'https://example.com/art.jpg',
    index: null,
    plays: null,
    musicVideo: false,
  };
  const entry = { entryId: 'entry-1', track: audioTrack, tier: 'context' as const, source: null };
  const nowPlaying = {
    videoId: audioTrack.videoId,
    title: audioTrack.title,
    artist: '',
    artworkUrl: audioTrack.thumbnail,
    durationSec: 180,
    stream: null,
    streamInfo: null,
  };
  usePlayer.setState({
    queue: [entry],
    index: 0,
    nowPlaying,
    switchingVersion: {
      videoId: 'video-id',
      musicVideo: true,
      thumbnail: 'https://example.com/thumb.jpg',
    },
  });
  useVideo.setState({ videoId: null });
  target = document.createElement('div');
  document.body.append(target);
  app = mount(Lcd, { target });
  flushSync();

  // Container is still square because video has not loaded yet
  const button = target.querySelector('button');
  expect(button?.classList.contains('aspect-square')).toBe(true);
  expect(button?.classList.contains('aspect-video')).toBe(false);
  // VideoSurface is mounted but invisible (opacity-0)
  expect(getVideoElement().parentElement?.classList.contains('opacity-0')).toBe(true);

  // Once video stream is decoded and ready
  useVideo.setState({ videoId: 'video-id' });
  flushSync();

  // Now it morphs to video and becomes visible
  expect(button?.classList.contains('aspect-video')).toBe(true);
  expect(getVideoElement().parentElement?.classList.contains('opacity-0')).toBe(false);
});
