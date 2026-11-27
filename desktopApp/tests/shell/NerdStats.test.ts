import { afterEach, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { createStore } from 'zustand/vanilla';
import type { TrackAnalysis } from '@/playback/automix/analysis/types';

const data = vi.hoisted(() => ({
  results: new Map<string, TrackAnalysis>(),
  listeners: new Set<() => void>(),
  status: 'analyzing' as 'pending' | 'analyzing' | 'done' | 'error' | null,
}));
vi.mock('@/playback/automix/analysis/analyzer', () => ({
  analyzer: {
    get: (id: string) => data.results.get(id) ?? null,
    statusOf: () => data.status,
    phaseOf: () => 'analysing vocals · window 2/5',
    subscribe: (listener: () => void) => {
      data.listeners.add(listener);
      return () => data.listeners.delete(listener);
    },
  },
}));
// A component render needs only the stores, not network or audio transport.
vi.mock('@/party/listenTogether', () => ({
  useParty: createStore(() => ({ code: null as string | null })),
}));
vi.mock('@/state/player', () => ({
  usePlayer: createStore(() => ({
    showNerdStats: true,
    automix: true,
    automixState: null,
    nowPlaying: { videoId: 'song', title: 'Song', stream: { codec: 'Opus', bitrateKbps: 160 } },
    queue: [],
    index: 0,
  })),
}));
import { usePlayer } from '@/state/player';
import { useParty } from '@/party/listenTogether';
import { useAutomixSettings } from '@/playback/automix/settings';
import NerdStats from '@/shell/NerdStats.svelte';

let app: ReturnType<typeof mount> | undefined;
let target: HTMLDivElement;
afterEach(async () => {
  if (app) await unmount(app);
  app = undefined;
  target?.remove();
  data.results.clear();
  data.status = 'analyzing';
  useParty.setState({ code: null });
  usePlayer.setState({ automix: true, automixState: null, showNerdStats: true });
  useAutomixSettings.setState({ mixingStyle: 'mobile' });
});

async function render() {
  target = document.createElement('div');
  document.body.append(target);
  app = mount(NerdStats, { target });
  flushSync();
  await vi.waitFor(() => expect(data.listeners.size).toBe(1));
  flushSync();
}

it('reacts to vocal inference progress and completed mask data', async () => {
  await render();
  expect(target.textContent).toContain('Analyzing (Analysing vocals · window 2/5)');
  data.results.set('song', {
    bpm: 120,
    gridConfidence: 0.8,
    keyName: 'C major',
    beatModel: 'final0',
    vocals: [{ startSec: 0, fps: 10, curve: [0.05] }],
  } as TrackAnalysis);
  data.listeners.forEach((listener) => listener());
  flushSync();
  expect(target.textContent).toContain('120 BPM, C major, DSP Grid 0.80, final0');
  expect(target.textContent).toContain('Vocals: Mask Ready (1 Window)');
  expect(target.textContent).not.toContain('Analyzing');
});

it('renders lyric/refusal diagnostics and hides them while Listen Together stops AutoMix', async () => {
  useAutomixSettings.setState({ mixingStyle: 'loops' });
  usePlayer.setState({
    automixState: {
      nextKey: 'next',
      startsInSec: null,
      transitionDuration: null,
      plan: null,
      loopStatus: {
        phase: 'unavailable',
        reason: 'Outgoing: 7 loops: 7 unmeasured',
        lyrics: { out: 'unavailable', in: 'synced' },
      },
    } as NonNullable<ReturnType<typeof usePlayer.getState>['automixState']>,
  });
  await render();
  expect(target.textContent).toContain('Lyrics: Out Unavailable / In Synced');
  expect(target.textContent).toContain('No Loop: Outgoing: 7 loops: 7 unmeasured');
  useParty.setState({ code: 'TEST' });
  flushSync();
  expect(target.textContent).toContain('Stopped in Listen Together');
  expect(target.textContent).not.toContain('Current Song:');
  expect(target.textContent).not.toContain('No Loop:');
  expect(target.textContent).toContain('Opus');
});

it('keeps stream stats when AutoMix is off and unsubscribes when removed', async () => {
  usePlayer.setState({ automix: false });
  await render();
  expect(target.textContent).toContain('Opus');
  expect(target.textContent).not.toContain('Automix');
  await unmount(app!);
  app = undefined;
  expect(data.listeners.size).toBe(0);
});

it('shows why the active pair was skipped in Nerd Stats when transitionDetail hits content guard', async () => {
  data.status = null;
  usePlayer.setState({
    nowPlaying: {
      ...usePlayer.getState().nowPlaying!,
      videoId: 'song',
      title: 'Song',
    },
    automixState: {
      currentKey: 'song',
      nextKey: 'vid',
      startsInSec: null,
      transitionDuration: null,
      plan: null,
      transitionDetail: {
        style: 'crossfade',
        rate: 1,
        reason: 'content guard (Music Video)',
        vocalOverlap: 0,
        blocked: true,
        guard: { out: null, in: 'Music Video' },
      },
    } as NonNullable<ReturnType<typeof usePlayer.getState>['automixState']>,
  });
  await render();
  expect(target.textContent).toContain('Automix • No Mix: Content guard (Music Video)');
  expect(target.textContent).toContain('Current Song: Skipped (Next Track is Music Video)');
  expect(target.textContent).toContain('Next Song: Skipped (Music Video)');
  data.results.set('vid', { musicVideo: true, skipped: true } as TrackAnalysis);
  data.listeners.forEach((listener) => listener());
  flushSync();
  expect(target.textContent).toContain('Next Song: Skipped (Music Video)');
});
