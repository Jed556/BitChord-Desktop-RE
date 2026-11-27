import { afterEach, expect, it, vi } from 'vitest';
const { call } = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock('@/extension/bridge', () => ({ getBridge: () => ({ call }) }));
vi.mock('@/data/music/api', () => ({ searchSongs: vi.fn() }));
import { searchSpotifyCanvas } from '@/data/spotify/api';
afterEach(() => call.mockReset());

it.each([
  { connected: true, signedIn: false },
  { connected: false, signedIn: true },
])('does not start another Spotify request when auth is unavailable: %j', async (auth) => {
  call.mockResolvedValueOnce(auth);
  expect(await searchSpotifyCanvas('Fixture Song', 'Fixture Artist')).toBeNull();
  expect(call).toHaveBeenCalledExactlyOnceWith('spotify.authState', { refresh: false });
});

it('still searches and retrieves Canvas when captured credentials are ready', async () => {
  call.mockResolvedValueOnce({ connected: true, signedIn: true });
  call.mockResolvedValueOnce([
    {
      id: 'fixture',
      title: 'Fixture Song',
      artist: 'Fixture Artist',
      album: '',
      durationMs: 200_000,
    },
  ]);
  call.mockResolvedValueOnce({ url: 'https://example.com/canvas.mp4' });
  expect(
    await searchSpotifyCanvas('Fixture Song', 'Fixture Artist', undefined, 'fixture-song', 200),
  ).toMatchObject({ url: 'https://example.com/canvas.mp4', source: 'spotify' });
  expect(call).toHaveBeenLastCalledWith(
    'spotify.canvas',
    { trackId: 'fixture' },
    { timeoutMs: 15_000 },
  );
});
