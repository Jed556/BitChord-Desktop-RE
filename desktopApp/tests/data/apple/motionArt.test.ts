// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lyrics/http', () => ({
  lyricsGet: vi.fn(),
  onGranted: vi.fn(),
  urlWith: (base: string, params: Record<string, string | number>) => {
    const url = new URL(base);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
    return url.toString();
  },
}));
vi.mock('@/data/apple/webToken', () => ({ appleWebToken: vi.fn(async () => 'web-player-token') }));
vi.mock('@/data/canvas/useCanvas', () => ({ useTrackCanvas: vi.fn(), useAlbumCanvas: vi.fn() }));

import { lyricsGet } from '@/lyrics/http';
import { fetchAlbumMotion, fetchTrackMotion } from '@/data/apple/motionArt';

const motion = {
  motionDetailSquare: { video: 'https://mvod.itunes.apple.com/paramore/square.m3u8' },
  motionDetailTall: { video: 'https://mvod.itunes.apple.com/paramore/tall.m3u8' },
};
const record = { attributes: { name: 'Paramore', artistName: 'Paramore', editorialVideo: motion } };

function expectWebPlayerHeaders() {
  for (const [, options] of vi.mocked(lyricsGet).mock.calls) {
    expect(options).toMatchObject({
      route: 'extension',
      headers: {
        Authorization: 'Bearer web-player-token',
        Origin: 'https://music.apple.com',
        Referer: 'https://music.apple.com/',
      },
    });
  }
}

describe('Apple animated artwork catalogue requests', () => {
  beforeEach(() => vi.mocked(lyricsGet).mockReset());

  it('retrieves the Paramore track cover from its album with origin-bound authentication', async () => {
    vi.mocked(lyricsGet)
      .mockResolvedValueOnce(
        JSON.stringify({
          results: {
            songs: {
              data: [
                {
                  attributes: {
                    name: "Ain't It Fun",
                    artistName: 'Paramore',
                    albumName: 'Paramore',
                    // Search responses can omit the album relationship.
                    url: 'https://music.apple.com/us/album/aint-it-fun/593146366?i=593148438',
                  },
                },
              ],
            },
          },
        }),
      )
      .mockResolvedValueOnce(JSON.stringify({ data: [record] }));

    await expect(fetchTrackMotion("Ain't It Fun", 'Paramore', 'Paramore')).resolves.toEqual({
      url: motion.motionDetailSquare.video,
      fallbackUrl: motion.motionDetailTall.video,
    });
    expect(vi.mocked(lyricsGet).mock.calls[1]?.[0]).toContain('/albums/593146366?');
    expectWebPlayerHeaders();
  });

  it('authenticates album searches with the same web-player origin', async () => {
    vi.mocked(lyricsGet).mockResolvedValueOnce(
      JSON.stringify({ results: { albums: { data: [record] } } }),
    );
    await expect(fetchAlbumMotion('Paramore', 'Paramore')).resolves.toEqual({
      url: motion.motionDetailSquare.video,
      fallbackUrl: motion.motionDetailTall.video,
    });
    expectWebPlayerHeaders();
  });
});
