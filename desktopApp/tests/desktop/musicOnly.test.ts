import { afterEach, describe, expect, it, vi } from 'vitest';
import { MusicOnlyPreparation, MUSIC_ONLY_TIMEOUT_MS } from '@/desktop/musicOnly';
import { asEntry } from '@/playback/queue/timeline';
import type { Track } from '@/data/music/types';

const video = {
  videoId: 'video',
  musicVideo: true,
  title: 'Song',
  artists: [],
  album: null,
  thumbnail: null,
  durationSec: 180,
  explicit: false,
  index: null,
  plays: null,
} satisfies Track;
const audio = { ...video, videoId: 'audio', musicVideo: false };
const entry = () => asEntry(video, 'user', { title: 'Playlist', type: 'playlist', id: 'playlist' });
afterEach(() => vi.useRealTimers());

describe('music-only queue preparation', () => {
  it('shares a pending lookup and preserves queue identity and source', async () => {
    const resolve = vi.fn(async () => audio);
    const preparation = new MusicOnlyPreparation(resolve),
      row = entry();
    const first = preparation.prepare(row);
    expect(preparation.pending(row)).toBe(true);
    expect(preparation.prepare(row)).toBe(first);
    expect(await first).toEqual({ ...row, track: audio });
    expect(preparation.pending(row)).toBe(false);
    expect(resolve).toHaveBeenCalledOnce();
  });
  it('settles after 15 seconds and ignores a later result', async () => {
    vi.useFakeTimers();
    let finish!: (track: Track) => void;
    const preparation = new MusicOnlyPreparation(
        () => new Promise((resolve) => (finish = resolve)),
      ),
      row = entry();
    const pending = preparation.prepare(row);
    await vi.advanceTimersByTimeAsync(MUSIC_ONLY_TIMEOUT_MS);
    expect(await pending).toBe(row);
    finish(audio);
    expect(await pending).toBe(row);
  });
  it('cancels removed entries and permits a later attempt after reset', async () => {
    let finish!: (track: Track) => void;
    const resolve = vi.fn(() => new Promise<Track>((yes) => (finish = yes)));
    const preparation = new MusicOnlyPreparation(resolve),
      row = entry();
    const pending = preparation.prepare(row);
    await Promise.resolve();
    preparation.retain([]);
    expect(await pending).toBe(row);
    finish(audio);
    preparation.reset();
    resolve.mockResolvedValueOnce(audio);
    expect((await preparation.prepare(row)).track.videoId).toBe('audio');
  });
  it('keeps manual video choices, local files, downloaded files and ordinary audio', async () => {
    const resolve = vi.fn(async () => audio),
      preparation = new MusicOnlyPreparation(resolve);
    for (const row of [
      { ...entry(), versionOverride: 'video' as const },
      { ...entry(), track: { ...video, videoId: 'bclocal:file' } },
      { ...entry(), track: audio },
    ])
      expect(await preparation.prepare(row)).toBe(row);
    const downloaded = entry();
    expect(await preparation.prepare(downloaded, true)).toBe(downloaded);
    expect(resolve).not.toHaveBeenCalled();
  });
  it('falls back on failure and retries when the entry leaves and returns', async () => {
    const resolve = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(audio);
    const preparation = new MusicOnlyPreparation(resolve),
      row = entry();
    expect(await preparation.prepare(row)).toBe(row);
    preparation.retain([]);
    expect((await preparation.prepare(row)).track).toEqual(audio);
  });
  it('cancels a pending automatic match when the same entry is explicitly kept as video', async () => {
    let finish!: (track: Track) => void;
    const preparation = new MusicOnlyPreparation(
      () => new Promise((resolve) => (finish = resolve)),
    );
    const row = entry();
    const pending = preparation.prepare(row);
    await Promise.resolve();
    preparation.retain([{ ...row, versionOverride: 'video' }]);
    finish(audio);
    expect(await pending).toBe(row);
  });
});
