import { afterEach, expect, it, vi } from 'vitest';
import { loginLastfm, startScrobbling, useScrobbling } from '@/desktop/scrobbling';
import { invoke } from '@/desktop/api';

const player = vi.hoisted(() => ({
  status: 'playing',
  index: 0,
  lastTransition: { seq: 1 },
  queue: [{ entryId: 'a', track: { videoId: 'v', title: '', artists: [], durationSec: 0 } }],
  nowPlaying: { videoId: 'v', title: 'Song', artist: 'Artist', durationSec: 100 },
}));
const playhead = vi.hoisted(() => ({ sec: 0, paused: false }));
vi.mock('@/state/player', () => ({
  getAudio: () => ({ currentTime: 0, duration: NaN, playbackRate: 1 }),
  getPlayhead: () => playhead,
  usePlayer: { getState: () => player, subscribe: () => () => {} },
}));
vi.mock('@/desktop/api', () => ({ invoke: vi.fn() }));

afterEach(() => {
  vi.restoreAllMocks();
  useScrobbling.setState({ config: null, problem: null });
});

it('submits the optional API pair with login and preserves the current account on failure', async () => {
  const before = useScrobbling.getState().config;
  vi.mocked(invoke).mockRejectedValueOnce(new Error('Invalid API key'));
  await expect(loginLastfm('listener', 'password', { apiKey: 'key', apiSecret: 'secret' }))
    .rejects.toThrow('Invalid API key');
  expect(invoke).toHaveBeenCalledWith('desktop_scrobble_login', {
    username: 'listener',
    password: 'password',
    apiKey: 'key',
    apiSecret: 'secret',
  });
  expect(useScrobbling.getState().config).toBe(before);
});

it('reports each queue entry using loaded metadata and elapsed playhead time', async () => {
  let clock = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  vi.mocked(invoke).mockImplementation(async (command) =>
    command === 'desktop_scrobbling'
      ? {
          lastfmEnabled: true,
          lastfmConnected: true,
          listenBrainzEnabled: true,
          listenBrainzConnected: true,
          minDuration: 30,
          delayPercent: 50,
          maxDelay: 180,
        }
      : undefined,
  );
  const stop = startScrobbling();
  try {
    await Promise.resolve();
    await Promise.resolve();
    const sample = (wallSeconds: number, position: number) => {
      clock += wallSeconds * 1000;
      playhead.sec = position;
      useScrobbling.setState({});
    };
    sample(1, 45); // Seeking ahead earns only the elapsed second.
    const reports = () =>
      vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === 'desktop_scrobble');
    expect(reports()).toHaveLength(1);
    sample(49, 94); // One delayed background sample crosses the threshold.
    sample(1, 95);
    expect(reports().map(([, args]) => args)).toEqual(
      [true, false].map((nowPlaying) =>
        expect.objectContaining({
          nowPlaying,
          track: expect.objectContaining({
            title: 'Song',
            artists: [{ name: 'Artist', id: null }],
            durationSec: 100,
          }),
        }),
      ),
    );
    player.queue[0]!.entryId = 'b';
    sample(1, 0);
    sample(50, 50);
    expect(reports()).toHaveLength(4);
  } finally {
    stop();
  }
});
