import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Track } from '@/data/music/types';

const api = vi.hoisted(() => ({ panel: vi.fn(), songs: vi.fn(), videos: vi.fn() }));
vi.mock('@/playback/youtube/innertube', () => ({
  getMusicClient: async () => ({ music: { getUpNext: api.panel } }),
}));
vi.mock('@/data/music/api', () => ({ searchSongs: api.songs, searchVideos: api.videos }));

const audio: Track = {
  videoId: 'audio',
  title: 'Headstart',
  artists: [{ name: 'Ritt Momney', id: null }],
  album: { name: 'Album', id: null },
  durationSec: 180,
  explicit: false,
  thumbnail: null,
  index: null,
  plays: null,
  musicVideo: false,
};
const video: Track = {
  ...audio,
  videoId: 'video',
  title: 'Headstart (Official Video)',
  musicVideo: true,
};
let counterpartVersion: typeof import('@/desktop/musicVersions').counterpartVersion;

beforeEach(async () => {
  vi.resetModules();
  vi.resetAllMocks();
  api.panel.mockResolvedValue({ contents: [] });
  api.songs.mockResolvedValue([]);
  api.videos.mockResolvedValue([]);
  ({ counterpartVersion } = await import('@/desktop/musicVersions'));
});

describe('audio/video counterparts', () => {
  it('uses YouTube’s paired cut and remembers the exact reverse switch', async () => {
    const cut = (track: Track) => ({
      type: 'PlaylistPanelVideo',
      video_id: track.videoId,
      title: { toString: () => track.title },
      endpoint: {
        payload: {
          watchEndpointMusicSupportedConfigs: {
            watchEndpointMusicConfig: {
              musicVideoType: track.musicVideo ? 'MUSIC_VIDEO_TYPE_OMV' : 'MUSIC_VIDEO_TYPE_ATV',
            },
          },
        },
      },
    });
    api.panel.mockResolvedValue({
      contents: [
        {
          type: 'PlaylistPanelVideoWrapper',
          primary: cut(audio),
          counterpart: [cut(video)],
        },
      ],
    });
    const found = await counterpartVersion(audio);
    expect(found).toMatchObject({ videoId: video.videoId, musicVideo: true });
    expect(await counterpartVersion(found!)).toEqual(audio);
    expect(api.panel).toHaveBeenCalledTimes(1);
    expect(api.videos).not.toHaveBeenCalled();
  });

  it('searches videos when the watch panel has no pair or fails', async () => {
    api.panel.mockRejectedValue(new Error('Watch panel unavailable'));
    api.videos.mockResolvedValue([video]);
    expect(await counterpartVersion(audio)).toEqual(video);
    expect(api.videos).toHaveBeenCalled();
    expect(api.songs).not.toHaveBeenCalled();
    expect(await counterpartVersion(video)).toEqual(audio);
  });

  it('searches songs for a video and rejects unrelated recordings', async () => {
    api.songs.mockResolvedValue([{ ...audio, videoId: 'wrong', title: 'Another Song' }, audio]);
    expect(await counterpartVersion(video)).toEqual(audio);
    expect(api.videos).not.toHaveBeenCalled();
  });

  it('retries an unavailable version when the menu is reopened', async () => {
    api.videos.mockResolvedValue([{ ...video, title: 'Headstart (Live)' }]);
    expect(await counterpartVersion(audio)).toBeNull();
    api.videos.mockResolvedValue([video]);
    expect(await counterpartVersion(audio)).toEqual(video);
  });

  it('matches an explicit song to an unbadged official video and vice versa', async () => {
    const explicitSong: Track = { ...audio, videoId: 'explicit-song', explicit: true };
    const unbadgedVideo: Track = { ...video, videoId: 'unbadged-video', explicit: false };
    api.videos.mockResolvedValue([unbadgedVideo]);
    expect(await counterpartVersion(explicitSong)).toEqual(unbadgedVideo);

    vi.resetModules();
    ({ counterpartVersion } = await import('@/desktop/musicVersions'));
    api.songs.mockResolvedValue([explicitSong]);
    expect(await counterpartVersion(unbadgedVideo)).toEqual(explicitSong);
  });

  it('matches a music video whose story intro/outro stretches runtime past 90s', async () => {
    const longVideo: Track = {
      ...video,
      videoId: 'long-mv',
      durationSec: 410,
    };
    api.videos.mockResolvedValue([longVideo]);
    expect(await counterpartVersion(audio)).toEqual(longVideo);
  });

  it('falls back to track artists when PlaylistPanelVideo has an empty artists array', async () => {
    api.panel.mockResolvedValue({
      contents: [
        {
          type: 'PlaylistPanelVideoWrapper',
          primary: {
            type: 'PlaylistPanelVideo',
            video_id: audio.videoId,
            artists: [],
          },
          counterpart: [
            {
              type: 'PlaylistPanelVideo',
              video_id: video.videoId,
              title: { toString: () => video.title },
              artists: [],
              endpoint: {
                payload: {
                  watchEndpointMusicSupportedConfigs: {
                    watchEndpointMusicConfig: { musicVideoType: 'MUSIC_VIDEO_TYPE_OMV' },
                  },
                },
              },
            },
          ],
        },
      ],
    });
    const found = await counterpartVersion(audio);
    expect(found?.artists).toEqual(audio.artists);
  });

  it('never searches for local or source-only tracks', async () => {
    expect(await counterpartVersion({ ...audio, videoId: 'bclocal:file' })).toBeNull();
    expect(await counterpartVersion({ ...audio, videoId: 'bcsrc:track' })).toBeNull();
    expect(api.panel).not.toHaveBeenCalled();
  });

  it('retries automatic music-only resolution after a transient failure and remembers the original video', async () => {
    const { musicVersion } = await import('@/desktop/musicVersions');
    api.panel.mockRejectedValueOnce(new Error('offline'));
    api.songs.mockRejectedValueOnce(new Error('offline'));
    expect(await musicVersion(video)).toBeNull();
    api.songs.mockResolvedValueOnce([audio]);
    expect((await musicVersion(video))?.videoId).toBe(audio.videoId);
    expect(await counterpartVersion(audio)).toEqual(video);
  });

  it('forgets a cancelled pending lookup without letting its late failure clear a newer match', async () => {
    const { musicVersion } = await import('@/desktop/musicVersions');
    let oldPanel!: (value: unknown) => void;
    api.panel.mockReturnValueOnce(new Promise((resolve) => (oldPanel = resolve)));
    const controller = new AbortController();
    const old = musicVersion(video, controller.signal);
    await vi.waitFor(() => expect(api.panel).toHaveBeenCalledOnce());
    controller.abort();
    api.songs.mockResolvedValueOnce([audio]);
    expect((await musicVersion(video))?.videoId).toBe(audio.videoId);
    oldPanel({ contents: [] });
    expect(await old).toBeNull();
    expect((await musicVersion(video))?.videoId).toBe(audio.videoId);
  });
});
