import { afterEach, describe, expect, it, vi } from 'vitest';
import { nativeJson } from '@/desktop/api';
import {
  clearTranslationCachesForTesting,
  extractTtmlTranslation,
  useLyricsTranslationStore,
} from '@/desktop/translatedLyrics';

vi.mock('@/desktop/api', () => ({ nativeJson: vi.fn() }));

afterEach(() => {
  clearTranslationCachesForTesting();
  useLyricsTranslationStore.setState(useLyricsTranslationStore.getInitialState());
});

describe('alternate lyric layout updates', () => {
  it.each(['translated', 'romanized'] as const)(
    'preserves line identity when enabling %s, including cached results',
    async (mode) => {
      vi.mocked(nativeJson).mockResolvedValue([[['Hello', null, null, 'Konnichiwa']], null, 'ja']);
      const element = document.createElement('div');
      const lines = [{ text: 'こんにちは' }];
      const replaceLyrics = vi.fn();
      Object.defineProperty(element, 'lyrics', { get: () => lines, set: replaceLyrics });
      Object.assign(element, { requestUpdate: vi.fn() });
      const track = `layout-${mode}`;
      useLyricsTranslationStore.getState().setTrack(track);
      const toggle = () =>
        mode === 'translated'
          ? useLyricsTranslationStore.getState().toggleTranslation(element, [], track)
          : useLyricsTranslationStore.getState().toggleRomanization(element, [], track);
      await toggle();
      expect(useLyricsTranslationStore.getState().mode).toBe(mode);
      expect(replaceLyrics).not.toHaveBeenCalled();
      expect(lines[0]).toHaveProperty(mode === 'translated' ? 'translation' : 'romanizedText');
      await toggle();
      expect(useLyricsTranslationStore.getState().mode).toBe('original');
      await toggle();
      expect(useLyricsTranslationStore.getState().mode).toBe(mode);
      expect(replaceLyrics).not.toHaveBeenCalled();
      expect(nativeJson).toHaveBeenCalledTimes(1);
    },
  );
});

describe('persistent alternate lyric choices', () => {
  it('keeps both alternates on recreated views and across tracks until each is disabled', async () => {
    const store = useLyricsTranslationStore;
    store.setState({
      currentTrackId: 'persistent',
      mode: 'romanized',
      translationEnabled: true,
      romanizationEnabled: true,
      translations: ['Hello'],
      romanizations: ['Konnichiwa'],
    });
    const element = Object.assign(document.createElement('div'), {
      lyrics: [{ text: '\u3053\u3093\u306b\u3061\u306f' }],
      requestUpdate: vi.fn(),
      showTranslation: false,
      showRomanization: false,
    });
    store.getState().applyToElement(element);
    expect(element).toMatchObject({ showTranslation: true, showRomanization: true });
    await store.getState().toggleRomanization(element, [], 'persistent');
    expect(element).toMatchObject({ showTranslation: true, showRomanization: false });
    expect(store.getState().mode).toBe('translated');
    store.getState().setTrack('next-track');
    expect(store.getState()).toMatchObject({
      translationEnabled: true,
      romanizationEnabled: false,
      mode: 'translated',
      translations: null,
      romanizations: null,
    });
    await store.getState().toggleTranslation(element, [], 'next-track');
    expect(element).toMatchObject({ showTranslation: false, showRomanization: false });
    expect(store.getState().mode).toBe('original');
  });

  it.each(['translated', 'romanized'] as const)(
    'does not let a late %s response reactivate a disabled choice',
    async (mode) => {
      let complete!: (value: unknown) => void;
      vi.mocked(nativeJson).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            complete = resolve;
          }),
      );
      const store = useLyricsTranslationStore;
      const track = `pending-${mode}`;
      store.getState().setTrack(track);
      const element = Object.assign(document.createElement('div'), {
        lyrics: [{ text: '\u3053\u3093\u306b\u3061\u306f' }],
        requestUpdate: vi.fn(),
        showTranslation: false,
        showRomanization: false,
      });
      const toggle = () =>
        mode === 'translated'
          ? store.getState().toggleTranslation(element, [], track)
          : store.getState().toggleRomanization(element, [], track);
      const pending = toggle();
      await toggle();
      expect(store.getState().mode).toBe('original');
      complete([[['Hello', null, null, 'Konnichiwa']], null, 'ja']);
      await pending;
      expect(store.getState()).toMatchObject({
        mode: 'original',
        translationEnabled: false,
        romanizationEnabled: false,
      });
      expect(element).toMatchObject({ showTranslation: false, showRomanization: false });
    },
  );

  it('preserves the latest choice when translation and romanization finish in reverse order', async () => {
    const store = useLyricsTranslationStore;
    store.getState().setTrack('parallel-choices');
    let complete!: (value: unknown) => void;
    vi.mocked(nativeJson).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    const translation = store
      .getState()
      .toggleTranslation(null, ['\u3053\u3093\u306b\u3061\u306f'], 'parallel-choices');
    vi.mocked(nativeJson).mockResolvedValueOnce([[['', null, null, 'Konnichiwa']], null, 'ja']);
    await store
      .getState()
      .toggleRomanization(null, ['\u3053\u3093\u306b\u3061\u306f'], 'parallel-choices');
    // A second lyrics view mounts while the first view's translation is pending.
    store.getState().setTrack('parallel-choices');
    complete([[['Hello']], null, 'ja']);
    await translation;
    expect(store.getState()).toMatchObject({
      mode: 'romanized',
      translationEnabled: true,
      romanizationEnabled: true,
      translations: ['Hello'],
      romanizations: ['Konnichiwa'],
    });
  });
});

describe('track switching and loading resilience', () => {
  it('does not get stuck in isTranslating if translation fails on subsequent track', async () => {
    const store = useLyricsTranslationStore;
    vi.mocked(nativeJson).mockResolvedValueOnce([[['Hello', null, null, 'Konnichiwa']], null, 'ja']);
    store.getState().setTrack('track-1');
    await store.getState().toggleTranslation(null, ['こんにちは'], 'track-1');
    expect(store.getState().translationEnabled).toBe(true);
    expect(store.getState().isTranslating).toBe(false);

    // Switch to track 2 where translation fails (e.g. rate limit / network error)
    store.getState().setTrack('track-2');
    expect(store.getState().isTranslating).toBe(false);

    vi.mocked(nativeJson).mockRejectedValueOnce(new Error('Network error'));
    await store.getState().ensureTranslation(null, ['New song line'], 'track-2');

    expect(store.getState().isTranslating).toBe(false);
    expect(store.getState().translations).toBeNull();
    expect(store.getState().statusText).toBeNull();

    // Subsequent ensureTranslation call should not enter isTranslating or re-request
    await store.getState().ensureTranslation(null, ['New song line'], 'track-2');
    expect(store.getState().isTranslating).toBe(false);
  });

  it('does not get stuck in isTranslating if translation returns same-language on subsequent track', async () => {
    const store = useLyricsTranslationStore;
    vi.mocked(nativeJson).mockResolvedValueOnce([[['Hello', null, null, 'Konnichiwa']], null, 'ja']);
    store.getState().setTrack('track-1');
    await store.getState().toggleTranslation(null, ['こんにちは'], 'track-1');
    expect(store.getState().translationEnabled).toBe(true);

    // Switch to track 2 where lyrics are already English
    store.getState().setTrack('track-2');
    vi.mocked(nativeJson).mockResolvedValueOnce([[['Hello there']], null, 'en']);
    await store.getState().ensureTranslation(null, ['Hello there'], 'track-2');

    expect(store.getState().isTranslating).toBe(false);
    expect(store.getState().translations).toBeNull();
    expect(store.getState().statusText).toBeNull();

    // Subsequent ensureTranslation call should also not enter isTranslating
    await store.getState().ensureTranslation(null, ['Hello there'], 'track-2');
    expect(store.getState().isTranslating).toBe(false);
  });

  it('cancels in-flight translation when track changes and does not leave new track stuck', async () => {
    const store = useLyricsTranslationStore;
    let completeTrack1!: (value: unknown) => void;
    vi.mocked(nativeJson).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          completeTrack1 = resolve;
        }),
    );

    store.getState().setTrack('track-1');
    const inFlightTrack1 = store.getState().toggleTranslation(null, ['こんにちは'], 'track-1');
    expect(store.getState().isTranslating).toBe(true);

    // User skips to track 2 while track 1 is translating
    store.getState().setTrack('track-2');
    expect(store.getState().isTranslating).toBe(false);
    expect(store.getState().currentTrackId).toBe('track-2');

    // Late resolution from track 1 arrives
    completeTrack1([[['Hello']], null, 'ja']);
    await inFlightTrack1;

    // Track 2 must not have been contaminated by track 1
    expect(store.getState().isTranslating).toBe(false);
    expect(store.getState().translations).toBeNull();
    expect(store.getState().currentTrackId).toBe('track-2');
  });

  it('prefers rawLines of current track over stale element.lyrics from previous track', async () => {
    const store = useLyricsTranslationStore;
    let requestedQuery = '';
    vi.mocked(nativeJson).mockImplementationOnce(async (url) => {
      requestedQuery = String(url);
      return [[['Translated']], null, 'es'];
    });

    const element = Object.assign(document.createElement('div'), {
      lyrics: [{ text: 'Stale previous song line' }],
      requestUpdate: vi.fn(),
    });

    store.getState().setTrack('track-new');
    store.setState({ translationEnabled: true });
    await store.getState().ensureTranslation(element, ['Fresh current song line'], 'track-new');

    expect(requestedQuery).toContain(encodeURIComponent('Fresh current song line'));
    expect(requestedQuery).not.toContain(encodeURIComponent('Stale previous song line'));
    expect(store.getState().isTranslating).toBe(false);
    expect(store.getState().translations).toEqual(['Translated']);
  });
});

describe('unavailable translation and TTML-embedded alternates', () => {
  const ttmlWithTranslation = (langAttr: string) =>
    `<tt xmlns="http://www.w3.org/ns/ttml" xmlns:itunes="http://music.apple.com/lyric-ttml-internal">` +
    `<head><metadata><iTunesMetadata><translations>` +
    `<translation${langAttr}><text for="L1">Hello world</text><text for="L2">Second line</text></translation>` +
    `</translations></iTunesMetadata></metadata></head>` +
    `<body><div><p begin="5.0" end="7.0" itunes:key="L1">こんにちは</p>` +
    `<p begin="8.0" end="10.0" itunes:key="L2">二行目</p></div></body></tt>`;

  it('does not show TTML-embedded translation on element when translation fails as unavailable', async () => {
    const store = useLyricsTranslationStore;
    vi.mocked(nativeJson).mockRejectedValueOnce(new Error('Network error'));

    const elementLines = [
      { text: 'こんにちは', translation: 'Embedded TTML line 1' },
      { text: '二行目', translation: 'Embedded TTML line 2' },
    ];
    const element = Object.assign(document.createElement('div'), {
      lyrics: elementLines,
      showTranslation: false,
      requestUpdate: vi.fn(),
    });

    store.getState().setTrack('ttml-fail');
    await store
      .getState()
      .toggleTranslation(
        element,
        ['', 'こんにちは', '二行目'],
        'ttml-fail',
        ttmlWithTranslation(' xml:lang="zh-Hans"'),
      );

    expect(store.getState().toastMessage).toBe('Lyrics translation unavailable');
    expect(store.getState().translationEnabled).toBe(false);
    expect(store.getState().mode).toBe('original');
    expect(store.getState().translations).toBeNull();
    expect(element.showTranslation).toBe(false);
    expect(elementLines[0]!.translation).toBeUndefined();
    expect(elementLines[1]!.translation).toBeUndefined();
  });

  it('falls back to matching-language TTML translation when remote translation fails so strip and view stay synced', async () => {
    const store = useLyricsTranslationStore;
    vi.mocked(nativeJson).mockRejectedValueOnce(new Error('Network error'));

    const elementLines: { text: string; translation?: string }[] = [
      { text: 'こんにちは' },
      { text: '二行目' },
    ];
    const element = Object.assign(document.createElement('div'), {
      lyrics: elementLines,
      showTranslation: false,
      requestUpdate: vi.fn(),
    });

    store.getState().setTrack('ttml-match');
    await store
      .getState()
      .toggleTranslation(
        element,
        ['', 'こんにちは', '二行目'],
        'ttml-match',
        ttmlWithTranslation(' xml:lang="en"'),
      );

    expect(store.getState().toastMessage).toBeNull();
    expect(store.getState().translationEnabled).toBe(true);
    expect(store.getState().mode).toBe('translated');
    expect(store.getState().translations).toEqual(['', 'Hello world', 'Second line']);
    expect(element.showTranslation).toBe(true);
    expect(elementLines.map((l) => l.translation)).toEqual(['Hello world', 'Second line']);
  });

  it('ignores TTML translation when language tag is missing or mismatched', () => {
    const rawLines = ['', 'こんにちは', '二行目'];
    expect(extractTtmlTranslation(ttmlWithTranslation(''), rawLines, 'en')).toBeNull();
    expect(
      extractTtmlTranslation(ttmlWithTranslation(' xml:lang="es"'), rawLines, 'en'),
    ).toBeNull();
    expect(extractTtmlTranslation(ttmlWithTranslation(' xml:lang="en-US"'), rawLines, 'en')).toEqual(
      ['', 'Hello world', 'Second line'],
    );
  });

  it('aligns translations containing instrumental gaps onto gapless element lines', async () => {
    const store = useLyricsTranslationStore;
    vi.mocked(nativeJson).mockResolvedValueOnce([[['Hello\nWorld']], null, 'ja']);

    const elementLines: { text: string; translation?: string }[] = [
      { text: 'こんにちは' },
      { text: '世界' },
    ];
    const element = Object.assign(document.createElement('div'), {
      lyrics: elementLines,
      showTranslation: false,
      requestUpdate: vi.fn(),
    });

    store.getState().setTrack('gap-align');
    await store.getState().toggleTranslation(element, ['', 'こんにちは', '世界'], 'gap-align');

    expect(store.getState().translations).toEqual(['', 'Hello', 'World']);
    expect(elementLines.map((l) => l.translation)).toEqual(['Hello', 'World']);
  });
});
