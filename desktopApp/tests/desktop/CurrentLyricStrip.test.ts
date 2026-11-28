import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import CurrentLyricStrip from '@/desktop/CurrentLyricStrip.svelte';
import { DEFAULT_PREFERENCES, useDesktopPreferences } from '@/desktop/preferences';
import { useLyricsTranslationStore } from '@/desktop/translatedLyrics';

const playback = vi.hoisted(() => ({ sec: 1.5, paused: false }));
vi.mock('@/state/player', async () => {
  const { createStore } = await import('zustand/vanilla');
  return {
    usePlayer: createStore(() => ({ nowPlaying: { videoId: 'test' }, deck: 0, mixing: false })),
    getAudio: () => null,
    getPlayhead: () => ({ sec: playback.sec, paused: playback.paused }),
  };
});
const defaultLyrics = {
  synced: true,
  lines: [
    { timeMs: 1000, text: 'First original', sungUntilMs: 3000, words: [] },
    { timeMs: 4000, text: 'Second original', sungUntilMs: 7000, words: [] },
  ],
};
const lyricsState = vi.hoisted(() => ({
  current: {
    isFetching: false,
    data: {
      synced: true,
      lines: [
        { timeMs: 1000, text: 'First original', sungUntilMs: 3000, words: [] },
        { timeMs: 4000, text: 'Second original', sungUntilMs: 7000, words: [] },
      ],
    },
  },
}));
vi.mock('@/lyrics/font', () => ({ LYRIC_FONT: 'sans-serif', loadLyricFont: async () => {} }));
vi.mock('@/lyrics/useLyrics', () => ({
  useLyrics: () => lyricsState.current,
}));

let app: ReturnType<typeof mount> | undefined;
let target: HTMLDivElement;
afterEach(async () => {
  if (app) await unmount(app);
  app = undefined;
  target?.remove();
  lyricsState.current = {
    isFetching: false,
    data: defaultLyrics,
  };
  useLyricsTranslationStore.setState({
    mode: 'original',
    translationEnabled: false,
    romanizationEnabled: false,
    translations: null,
    romanizations: null,
  });
  playback.sec = 1.5;
  playback.paused = false;
  useDesktopPreferences.setState({ values: { ...DEFAULT_PREFERENCES } });
  vi.restoreAllMocks();
});

describe('current lyric strip transitions', () => {
  it('restarts entry on each line and replaces the sweep immediately when language changes', async () => {
    target = document.createElement('div');
    document.body.append(target);
    app = mount(CurrentLyricStrip, { target });
    const incoming = () => target.querySelector('.is-incoming');
    await vi.waitFor(() => expect(incoming()?.textContent?.trim()).toBe('First original'));
    const first = incoming();
    playback.sec = 4.5;
    await vi.waitFor(() => expect(incoming()?.textContent?.trim()).toBe('Second original'));
    expect(incoming()).not.toBe(first);
    expect(target.querySelector('.is-outgoing')?.textContent?.trim()).toBe('First original');
    useLyricsTranslationStore.setState({
      mode: 'translated',
      translationEnabled: true,
      translations: ['Premier', 'Deuxième'],
    });
    await vi.waitFor(() => expect(incoming()?.textContent?.trim()).toBe('Deuxième'));
    useLyricsTranslationStore.setState({
      mode: 'romanized',
      romanizationEnabled: true,
      romanizations: ['First romanized', 'Second romanized'],
    });
    await vi.waitFor(() => expect(incoming()?.textContent?.trim()).toBe('Second romanized'));
    useLyricsTranslationStore.setState({
      mode: 'original',
      translationEnabled: false,
      romanizationEnabled: false,
    });
    await vi.waitFor(() => expect(incoming()?.textContent?.trim()).toBe('Second original'));
  });

  it('reverts single strip display to active choice when one mode is turned off', async () => {
    target = document.createElement('div');
    document.body.append(target);
    playback.sec = 1.5;
    app = mount(CurrentLyricStrip, { target });
    const incoming = () => target.querySelector('.is-incoming');
    await vi.waitFor(() => expect(incoming()?.textContent?.trim()).toBe('First original'));

    // Both translation and romanization active; translation was active choice
    useLyricsTranslationStore.setState({
      translationEnabled: true,
      romanizationEnabled: true,
      mode: 'translated',
      translations: ['Premier', 'Deuxième'],
      romanizations: ['First romanized', 'Second romanized'],
    });
    await vi.waitFor(() => expect(incoming()?.textContent?.trim()).toBe('Premier'));

    // Turn off translation -> should revert single strip to romanized
    await useLyricsTranslationStore
      .getState()
      .toggleTranslation(null, ['First original', 'Second original'], 'test');
    expect(useLyricsTranslationStore.getState().translationEnabled).toBe(false);
    expect(useLyricsTranslationStore.getState().romanizationEnabled).toBe(true);
    expect(useLyricsTranslationStore.getState().mode).toBe('romanized');
    await vi.waitFor(() => expect(incoming()?.textContent?.trim()).toBe('First romanized'));

    // Turn off romanization -> should revert single strip to original
    await useLyricsTranslationStore
      .getState()
      .toggleRomanization(null, ['First original', 'Second original'], 'test');
    expect(useLyricsTranslationStore.getState().romanizationEnabled).toBe(false);
    expect(useLyricsTranslationStore.getState().mode).toBe('original');
    await vi.waitFor(() => expect(incoming()?.textContent?.trim()).toBe('First original'));
  });

  it('renders "Lyrics" text with music note icon when lyrics have no timings', async () => {
    lyricsState.current = {
      isFetching: false,
      data: {
        synced: false,
        lines: [
          { timeMs: 0, text: 'Untimed line 1', sungUntilMs: 0, words: [] },
          { timeMs: 0, text: 'Untimed line 2', sungUntilMs: 0, words: [] },
        ],
      },
    };
    target = document.createElement('div');
    document.body.append(target);
    app = mount(CurrentLyricStrip, { target });
    const incoming = () => target.querySelector('.is-incoming');
    await vi.waitFor(() => expect(incoming()?.textContent?.trim()).toBe('Lyrics'));
    expect(target.querySelector('.desktop-current-lyric-icon')).not.toBeNull();
    expect(target.querySelector('.desktop-current-lyric-chevron')).not.toBeNull();
  });

  it('skips animation frames when paused prop is true, syncedLyrics is disabled, lyrics are unsynced, or playback is paused', () => {
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1);
    target = document.createElement('div');
    document.body.append(target);

    app = mount(CurrentLyricStrip, { target, props: { paused: true } });
    flushSync();
    expect(raf).not.toHaveBeenCalled();
    void unmount(app);
    app = undefined;

    useDesktopPreferences.setState({ values: { ...DEFAULT_PREFERENCES, syncedLyrics: false } });
    app = mount(CurrentLyricStrip, { target });
    flushSync();
    expect(raf).not.toHaveBeenCalled();
    void unmount(app);
    app = undefined;
    useDesktopPreferences.setState({ values: { ...DEFAULT_PREFERENCES, syncedLyrics: true } });

    lyricsState.current = {
      isFetching: false,
      data: { synced: false, lines: [{ timeMs: 0, text: 'Untimed', sungUntilMs: 0, words: [] }] },
    };
    app = mount(CurrentLyricStrip, { target });
    flushSync();
    expect(raf).not.toHaveBeenCalled();
    void unmount(app);
    app = undefined;

    lyricsState.current = { isFetching: false, data: defaultLyrics };
    playback.paused = true;
    app = mount(CurrentLyricStrip, { target });
    flushSync();
    expect(raf).not.toHaveBeenCalled();
  });
});
