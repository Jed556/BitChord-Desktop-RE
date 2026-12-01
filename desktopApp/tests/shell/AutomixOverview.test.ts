import { afterEach, expect, it, vi } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
vi.mock('@/state/player', async () => {
  const { createStore } = await import('zustand/vanilla');
  return {
    usePlayer: createStore(() => ({
      queue: [
        { entryId: 'a', track: { videoId: 'a' } },
        { entryId: 'b', track: { videoId: 'b' } },
      ],
      index: 0,
      nowPlaying: { videoId: 'a' },
      automix: true,
      mixing: false,
      automixState: null as any,
    })),
  };
});
import { usePlayer } from '@/state/player';
import AutomixOverview from '@/shell/AutomixOverview.svelte';
import { buildMixWaveform } from '@/playback/automix/analysis/waveform';
const initialPlayer = usePlayer.getState();
let app: ReturnType<typeof mount> | undefined;
afterEach(async () => {
  if (app) await unmount(app);
  app = undefined;
  usePlayer.setState(initialPlayer);
  vi.useRealTimers();
});

it('shows pending and unavailable states, closes with Escape and restores focus', async () => {
  vi.useFakeTimers();
  const opener = document.createElement('button');
  document.body.append(opener);
  opener.focus();
  const onClose = vi.fn();
  app = mount(AutomixOverview, { target: document.body, props: { onClose } });
  flushSync();
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
  expect(dialog.querySelector('button')).toBeNull();
  expect(document.activeElement).toBe(dialog);
  document.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }),
  );
  expect(document.activeElement).toBe(dialog);
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Planning');
  await vi.advanceTimersByTimeAsync(2500);
  flushSync();
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
    'No upcoming transition',
  );
  expect(dialog.querySelector('.mix-status')?.classList.contains('sr-only')).toBe(true);
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  expect(onClose).toHaveBeenCalledOnce();
  dialog.dispatchEvent(new Event('pointerdown', { bubbles: true }));
  expect(onClose).toHaveBeenCalledOnce();
  dialog.previousElementSibling!.dispatchEvent(new Event('pointerdown', { bubbles: true }));
  expect(onClose).toHaveBeenCalledTimes(2);
  await unmount(app);
  app = undefined;
  expect(document.activeElement).toBe(opener);
  opener.remove();
});

it('stacks measured waveforms between song headers and discards a stale queued pair', () => {
  const waveform = buildMixWaveform(
    Float32Array.from({ length: 18000 }, (_, i) => Math.sin(i * 0.7) * 0.4),
    100,
  );
  const outgoing = {
    videoId: 'a',
    title: 'Outgoing song',
    artist: 'Artist A',
    bpm: 120,
    durationSec: 180,
    cue: [160, 176],
    energy: [0.2, 0.6],
    waveform,
    key: '10A',
    analyzing: false,
  };
  const incoming = {
    ...outgoing,
    videoId: 'b',
    title: 'Incoming song',
    artist: 'Artist B',
    cue: [0, 16],
  };
  usePlayer.setState({
    automixState: {
      currentKey: 'a',
      nextKey: 'b',
      overview: {
        outgoing,
        incoming,
        envelope: {
          fadeOut: [1, 0.7, 0],
          fadeIn: [0, 0.7, 1],
          beatMarks: [0, 0.5, 1],
          bars: 8,
          durationSec: 16,
        },
      },
      plan: null,
      window: { startSec: 160, endSec: 176 },
      loop: null,
      transitionDuration: 20,
      startsInSec: 20,
    } as any,
  });
  app = mount(AutomixOverview, { target: document.body, props: { onClose: vi.fn() } });
  flushSync();
  const dialog = document.querySelector('[role="dialog"]')!;
  expect(dialog.textContent).toContain('Outgoing song');
  expect(dialog.textContent).toContain('120 bpm');
  expect(dialog.textContent).toContain('10A');
  expect(dialog.textContent).toContain('8 Bars');
  expect(dialog.querySelectorAll('.waveform-bands path')).toHaveLength(6);
  expect(dialog.querySelectorAll('.transition-frame')).toHaveLength(2);
  expect(dialog.querySelectorAll('.gain-curve')).toHaveLength(2);
  expect(dialog.querySelector('.mix-playhead')).toBeNull();
  usePlayer.setState({
    automixState: {
      ...usePlayer.getState().automixState,
      state: 'scheduled',
      startsInSec: -8,
    } as any,
  });
  flushSync();
  expect(Number(dialog.querySelector('.mix-playhead')?.getAttribute('x1'))).toBeCloseTo(200);
  // Keep both decks visible when the current-song identity hands over halfway through the blend.
  usePlayer.setState({
    index: 1,
    nowPlaying: { ...usePlayer.getState().nowPlaying!, videoId: 'b' },
  });
  flushSync();
  expect(dialog.textContent).toContain('Outgoing song');
  usePlayer.setState({
    automixState: { currentKey: 'a', nextKey: 'stale', overview: { outgoing, incoming } } as any,
  });
  flushSync();
  expect(dialog.textContent).not.toContain('Incoming song');
});

it('does not fabricate a waveform from phrase energy or retain a disabled preview', () => {
  const deck = {
    videoId: 'a',
    title: 'Energy only',
    artist: '',
    bpm: null,
    durationSec: 100,
    cue: [80, 90],
    energy: [0.2, 1, 0.4],
    analyzing: false,
  };
  usePlayer.setState({
    automixState: {
      currentKey: 'a',
      nextKey: 'b',
      overview: { outgoing: deck, incoming: { ...deck, videoId: 'b' } },
      window: { startSec: 80, endSec: 90 },
    } as any,
  });
  app = mount(AutomixOverview, { target: document.body, props: { onClose: vi.fn() } });
  flushSync();
  expect(document.querySelectorAll('.waveform-bands')).toHaveLength(0);
  expect(document.querySelectorAll('.waveform-deck line')).toHaveLength(0);
  expect(document.body.textContent).toContain('Waveform unavailable');
  usePlayer.setState({ automix: false });
  flushSync();
  expect(document.body.textContent).not.toContain('Energy only');
  expect(document.body.textContent).toContain('Enable Automix');
  expect(document.querySelector('.mix-status')?.classList.contains('sr-only')).toBe(true);
});

it('renders a finished deck waveform immediately while the other deck is still analyzing and hides status text', () => {
  const waveform = buildMixWaveform(
    Float32Array.from({ length: 18000 }, (_, i) => Math.sin(i * 0.7) * 0.4),
    100,
  );
  usePlayer.setState({
    automixState: {
      currentKey: 'a',
      nextKey: 'b',
      overview: {
        outgoing: {
          videoId: 'a',
          title: 'Analyzed outgoing',
          artist: 'Artist A',
          bpm: 95,
          durationSec: 180,
          cue: null,
          energy: [0.3, 0.5],
          waveform,
          key: '3B',
          analyzing: false,
        },
        incoming: {
          videoId: 'b',
          title: 'Analyzing incoming',
          artist: 'Artist B',
          bpm: null,
          durationSec: null,
          cue: null,
          energy: [],
          analyzing: true,
        },
      },
      plan: null,
      window: null,
      loop: null,
    } as any,
  });
  app = mount(AutomixOverview, { target: document.body, props: { onClose: vi.fn() } });
  flushSync();
  const dialog = document.querySelector('[role="dialog"]')!;
  const outgoingDeck = dialog.querySelector('[data-deck="outgoing"]')!;
  const incomingDeck = dialog.querySelector('[data-deck="incoming"]')!;
  expect(outgoingDeck.querySelectorAll('.waveform-bands path')).toHaveLength(3);
  expect(incomingDeck.querySelector('[aria-label="Analyzing waveform"]')).not.toBeNull();
  expect(dialog.textContent).not.toContain('Waveform unavailable');
  expect(dialog.querySelectorAll('.transition-frame')).toHaveLength(2);
  expect(dialog.querySelector('.mix-status')?.classList.contains('sr-only')).toBe(true);
});

it('shows current and queued track metadata in deck headers when overview is unavailable', () => {
  usePlayer.setState({
    queue: [
      {
        entryId: 'a',
        tier: 'context',
        source: null,
        track: {
          videoId: 'a',
          title: 'Current Track Title',
          artists: [{ name: 'Current Artist', id: null }],
          durationSec: 215,
          thumbnail: 'https://img.example/a.jpg',
        } as any,
      },
      {
        entryId: 'b',
        tier: 'context',
        source: null,
        track: {
          videoId: 'b',
          title: 'Queued Next Title',
          artists: [{ name: 'Next Artist', id: null }],
          durationSec: 184,
          thumbnail: 'https://img.example/b.jpg',
        } as any,
      },
    ],
    index: 0,
    nowPlaying: {
      videoId: 'a',
      title: 'Current Track Title',
      artist: 'Current Artist',
      artworkUrl: 'https://img.example/a.jpg',
      durationSec: 215,
    } as any,
    automixState: null,
  });
  app = mount(AutomixOverview, { target: document.body, props: { onClose: vi.fn() } });
  flushSync();
  const dialog = document.querySelector('[role="dialog"]')!;
  expect(dialog.textContent).toContain('Current Track Title');
  expect(dialog.textContent).toContain('Current Artist');
  expect(dialog.textContent).toContain('3:35');
  expect(dialog.textContent).toContain('Queued Next Title');
  expect(dialog.textContent).toContain('Next Artist');
  expect(dialog.textContent).toContain('3:04');
});
