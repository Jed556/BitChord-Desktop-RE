import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import StreamQualityLabel from '@/desktop/StreamQualityLabel.svelte';
import { usePlayer } from '@/state/player';
import {
  useSources,
  onLosslessRaceStart,
  onLosslessRaceEnd,
  clearSourceCaches,
} from '@/desktop/sources';
import { useDesktopPreferences } from '@/desktop/preferences';

let app: ReturnType<typeof mount> | undefined;
let target: HTMLDivElement;

const sampleOpusStream = {
  codec: 'Opus',
  bitrateKbps: 160,
  sampleRateHz: 48000,
  bitDepth: 16,
  itag: '251',
  channels: 2,
  mode: 'direct' as const,
  client: 'WEB',
};

const sampleFlacStream = {
  codec: 'FLAC',
  bitrateKbps: 900,
  sampleRateHz: 44100,
  bitDepth: 16,
  itag: '0',
  channels: 2,
  mode: 'addon' as const,
  client: 'addon',
};

beforeEach(() => {
  target = document.createElement('div');
  document.body.append(target);
  clearSourceCaches();
  useDesktopPreferences.setState({
    values: {
      ...useDesktopPreferences.getState().values,
      wifiQuality: 'LOSSLESS',
      cellularQuality: 'LOSSLESS',
      reduceAnimation: false,
    },
  });
  useSources.setState({
    sources: [
      {
        id: 'src-1',
        name: 'Source 1',
        url: 'https://example.com',
        enabled: true,
        kind: 'modules',
        settings: {},
      },
    ],
    preferSources: true,
    quality: 'LOSSLESS',
  });
  usePlayer.setState({
    status: 'idle',
    nowPlaying: null,
  });
});

afterEach(async () => {
  if (app) await unmount(app);
  app = undefined;
  target.remove();
  clearSourceCaches();
});

function render(onClick?: () => void) {
  app = mount(StreamQualityLabel, { target, props: { onClick } });
  flushSync();
  return target;
}

describe('StreamQualityLabel', () => {
  it('renders pulsing Upgrading Quality with lossless icon when a track is loading and lossless is requested', () => {
    usePlayer.setState({
      status: 'loading',
      nowPlaying: {
        videoId: 'track-1',
        title: 'Song Title',
        artist: 'Artist',
        artworkUrl: null,
        durationSec: 180,
        streamInfo: null,
        stream: null,
      },
    });

    const el = render();
    const label = el.querySelector('.desktop-quality-label');
    expect(label).not.toBeNull();
    expect(label?.classList.contains('is-pulsing')).toBe(true);
    expect(label?.textContent).toContain('Upgrading Quality');
    // Uses the lossless wave icon
    expect(label?.querySelector('svg')).not.toBeNull();
    // Shimmer/glare should NOT be active for the waiting state
    expect(el.querySelector('.desktop-quality-glare')).toBeNull();
  });

  it('renders pulsing Upgrading Quality when an active race/upgrade is in progress on a lossy track', () => {
    usePlayer.setState({
      status: 'playing',
      nowPlaying: {
        videoId: 'track-2',
        title: 'Song Title',
        artist: 'Artist',
        artworkUrl: null,
        durationSec: 180,
        streamInfo: '251 opus via WEB',
        stream: sampleOpusStream,
      },
    });

    onLosslessRaceStart('track-2');

    const el = render();
    const label = el.querySelector('.desktop-quality-label');
    expect(label).not.toBeNull();
    expect(label?.classList.contains('is-pulsing')).toBe(true);
    expect(label?.textContent).toContain('Upgrading Quality');

    // Ending the race clears Upgrading Quality
    onLosslessRaceEnd('track-2');
    flushSync();
    expect(el.querySelector('.desktop-quality-label')).toBeNull();
  });

  it('renders confirmed Lossless badge with glare shimmer and interactive button once FLAC arrives', () => {
    const onClick = vi.fn();
    usePlayer.setState({
      status: 'playing',
      nowPlaying: {
        videoId: 'track-3',
        title: 'Song Title',
        artist: 'Artist',
        artworkUrl: null,
        durationSec: 180,
        streamInfo: 'FLAC 16-bit 44.1kHz',
        stream: sampleFlacStream,
      },
    });

    const el = render(onClick);
    const button = el.querySelector<HTMLButtonElement>('button.desktop-quality-label');
    expect(button).not.toBeNull();
    expect(button?.classList.contains('is-pulsing')).toBe(false);
    expect(button?.textContent).toContain('Lossless');
    expect(el.querySelector('.desktop-quality-glare')).not.toBeNull();

    button?.click();
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('does not show Upgrading Quality on seek rebuffering when stream is already known and not racing', () => {
    usePlayer.setState({
      status: 'buffering',
      nowPlaying: {
        videoId: 'track-4',
        title: 'Song Title',
        artist: 'Artist',
        artworkUrl: null,
        durationSec: 180,
        streamInfo: '251 opus via WEB',
        stream: sampleOpusStream,
      },
    });

    const el = render();
    expect(el.querySelector('.desktop-quality-label')).toBeNull();
  });

  it('renders pulsing Switching to Video with film icon while switching version to video', () => {
    usePlayer.setState({
      status: 'playing',
      switchingVersion: { videoId: 'video-track', musicVideo: true },
      nowPlaying: {
        videoId: 'audio-track',
        title: 'Song Title',
        artist: 'Artist',
        artworkUrl: null,
        durationSec: 180,
        streamInfo: '251 opus via WEB',
        stream: sampleOpusStream,
      },
    });

    const el = render();
    const label = el.querySelector('.desktop-quality-label');
    expect(label).not.toBeNull();
    expect(label?.classList.contains('is-pulsing')).toBe(true);
    expect(label?.textContent).toContain('Switching to Video');
    expect(label?.querySelector('svg')).not.toBeNull();
  });

  it('renders pulsing Switching to Audio with headset icon while switching version to audio', () => {
    usePlayer.setState({
      status: 'playing',
      switchingVersion: { videoId: 'audio-track', musicVideo: false },
      nowPlaying: {
        videoId: 'video-track',
        title: 'Song Title',
        artist: 'Artist',
        artworkUrl: null,
        durationSec: 180,
        streamInfo: '251 opus via WEB',
        stream: sampleOpusStream,
      },
    });

    const el = render();
    const label = el.querySelector('.desktop-quality-label');
    expect(label).not.toBeNull();
    expect(label?.classList.contains('is-pulsing')).toBe(true);
    expect(label?.textContent).toContain('Switching to Audio');
    expect(label?.querySelector('svg')).not.toBeNull();
  });
});
