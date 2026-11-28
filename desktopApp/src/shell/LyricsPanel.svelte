<script lang="ts">
  import { onMount } from 'svelte';
  import '@uimaxbai/am-lyrics/am-lyrics.js';
  import { Check, Minus } from 'lucide-svelte';
  import Spinner from '@/components/common/Spinner.svelte';
  import LyricsToggle from '@/components/music/LyricsToggle.svelte';
  import LyricsSettings from './LyricsSettings.svelte';
  import Menu from '@/components/Menu.svelte';
  import MenuItem from '@/components/MenuItem.svelte';
  import MenuHeader from '@/components/MenuHeader.svelte';
  import MenuSeparator from '@/components/MenuSeparator.svelte';
  import { getBridge } from '@/extension/bridge';
  import { LyricClock } from '@/lyrics/clock';
  import { mountLyricsAt } from '@/lyrics/opening';
  import { LYRIC_FONT, useLyricFont } from '@/lyrics/font';
  import { onUngrantedChange, ungrantedOrigins } from '@/lyrics/http';
  import type { SourceState } from '@/lyrics/repository';
  import { enabledSources } from '@/lyrics/settings';
  import { sourceById, type LyricsSourceId } from '@/lyrics/sources';
  import { useLyrics, useLyricsUi } from '@/lyrics/useLyrics';
  import { getAudio, getPlayhead, usePlayer } from '@/state/player';
  import { preferences, useDesktopPreferences } from '@/desktop/preferences';
  import { useLyricsTranslationStore } from '@/desktop/translatedLyrics';
  import { lyricPreview } from '@/desktop/playerLabels';
  import { readableStore } from '@/lib/reactivity.svelte';
  import { useDocumentVisible } from '@/lib/documentVisibility.svelte';

  type AmLyricsElement = HTMLElement & {
    currentTime: number;
    ttml?: string;
    interpolate: boolean;
    autoScroll: boolean;
    lineMotion: 'staggered' | 'uniform' | 'instant';
    highlightColor: string;
    fontFamily?: string;
    updateComplete?: Promise<unknown>;
  };

  let {
    variant = 'panel',
    paused = false,
  }: {
    variant?: 'panel' | 'full';
    paused?: boolean;
  } = $props();

  const full = $derived(variant === 'full');

  const HIDE_FOOTER =
    '.lyrics-footer { visibility: hidden !important; pointer-events: none !important; }';

  const FAR_LINES =
    '.lyrics-line:not(.active):not(.pre-active):not(.lyrics-activest):not(.post-active-line):not(.next-active-line)' +
    ':not(.prev-2):not(.prev-3):not(.next-2):not(.next-3):not(.lyrics-gap) { opacity: 0.46; }';

  const FULL_SIZE =
    ':host([data-full]) .lyrics-container { --lyplus-font-size-base: var(--bitchord-lyric-size, 34px);' +
    ' --am-lyrics-line-height: 1.2; --am-lyrics-line-spacing: calc(var(--bitchord-lyric-size, 34px) * 0.7);' +
    ' --lyrics-scroll-padding-top: 30%; --am-lyrics-inline-padding: 0px; }';

  const SUB_LYRICS_STYLES =
    '@keyframes lyric-sub-reveal {' +
    ' 0% { opacity: 0; transform: translateY(-8px); }' +
    ' 100% { opacity: 1; transform: translateY(0); }' +
    '}' +
    '@keyframes lyric-sub-collapse {' +
    ' 0% { opacity: 1; transform: translateY(0); }' +
    ' 100% { opacity: 0; transform: translateY(-8px); }' +
    '}' +
    '.lyrics-translation-container, .lyrics-romanization-container {' +
    ' overflow: hidden; opacity: 0.65; transition: opacity 0.3s ease; animation: lyric-sub-reveal 460ms cubic-bezier(0.16, 1, 0.3, 1);' +
    '}' +
    '.lyrics-line.active .lyrics-translation-container, .lyrics-line.active .lyrics-romanization-container,' +
    '.lyrics-line.lyrics-activest .lyrics-translation-container, .lyrics-line.lyrics-activest .lyrics-romanization-container {' +
    ' opacity: 0.85;' +
    '}' +
    '.lyrics-translation-container.collapsing, .lyrics-romanization-container.collapsing {' +
    ' animation: lyric-sub-collapse 260ms cubic-bezier(0.4, 0, 0.2, 1) forwards;' +
    '}' +
    '@media (prefers-reduced-motion: reduce) {' +
    ' .lyrics-translation-container, .lyrics-romanization-container, .lyrics-translation-container.collapsing, .lyrics-romanization-container.collapsing {' +
    '  animation: none !important; max-height: none !important; transform: none !important;' +
    ' }' +
    '}';

  const playerStore = readableStore(usePlayer);
  const preferencesStore = readableStore(useDesktopPreferences);
  const lyricsUiStore = readableStore(useLyricsUi);
  const translationStore = readableStore(useLyricsTranslationStore);

  const fontReady = useLyricFont();
  const docVisible = useDocumentVisible();

  let amElement = $state<AmLyricsElement | null>(null);
  let hostDiv = $state<HTMLDivElement | null>(null);

  const videoId = $derived($playerStore.nowPlaying?.videoId ?? '');
  const hasTrack = $derived($playerStore.nowPlaying !== null);
  const deck = $derived($playerStore.deck);
  const mixing = $derived($playerStore.mixing);

  const enabled = $derived($preferencesStore.values.syncedLyrics);
  const lyricsBlur = $derived($preferencesStore.values.lyricsBlur);
  const lyricsOffsetMs = $derived($preferencesStore.values.lyricsOffsetMs);

  const lyricsQuery = useLyrics({ enabled: () => !paused });

  const result = $derived(lyricsQuery.data);
  const ttml = $derived(result?.ttml ?? '');

  const picked = $derived($lyricsUiStore.picked[videoId]);
  const states = $derived($lyricsUiStore.states[videoId] ?? {});

  const mode = $derived($translationStore.mode);
  const translationEnabled = $derived($translationStore.translationEnabled);
  const romanizationEnabled = $derived($translationStore.romanizationEnabled);
  const isTranslating = $derived($translationStore.isTranslating);
  const isRomanizing = $derived($translationStore.isRomanizing);
  const statusText = $derived($translationStore.statusText);
  const toastMessage = $derived($translationStore.toastMessage);

  // Sync track with translation store
  $effect(() => {
    useLyricsTranslationStore.getState().setTrack(videoId);
  });

  // Ungranted permissions tracking
  let ungranted = $state<string[]>([]);
  onMount(() => {
    const updateUngranted = () => {
      ungranted = [...ungrantedOrigins];
    };
    updateUngranted();
    return onUngrantedChange(updateUngranted);
  });

  // Create and manage <am-lyrics> element
  $effect(() => {
    if (!hostDiv || !ttml) return;

    const el = document.createElement('am-lyrics') as AmLyricsElement;
    (el as any).noAutoAlternates = true;
    el.ttml = ttml;
    el.interpolate = true;
    el.autoScroll = true;
    el.highlightColor = '#ffffff';
    el.fontFamily = LYRIC_FONT;
    el.className = 'block min-h-0 flex-1 overflow-hidden [--am-lyrics-highlight-color:#fff]';
    el.toggleAttribute('data-full', full);
    el.toggleAttribute('no-blur', !lyricsBlur);

    const onLineClick = (event: Event) => {
      const timestamp = (event as CustomEvent<{ timestamp: number }>).detail?.timestamp;
      if (typeof timestamp === 'number') {
        const offset = useDesktopPreferences.getState().values.lyricsOffsetMs;
        usePlayer.getState().seek(Math.max(0, timestamp + offset) / 1000);
      }
    };

    el.addEventListener('line-click', onLineClick);
    hostDiv.innerHTML = '';
    const opening = mountLyricsAt(
      hostDiv,
      el,
      (getPlayhead()?.sec ?? getAudio()?.currentTime ?? 0) * 1000 - preferences().lyricsOffsetMs,
    );
    amElement = el;

    // Install sizing before the first render measures the scroll destination.
    {
      const root = el.shadowRoot;
      if (root) {
        try {
          const sheet = new CSSStyleSheet();
          sheet.replaceSync(
            HIDE_FOOTER +
              FAR_LINES +
              FULL_SIZE +
              '.lyrics-header { display: none !important; }' +
              SUB_LYRICS_STYLES,
          );
          root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
        } catch {
          // Fallback for environments where adoptedStyleSheets is restricted
        }
      }
    }
    void opening.ready.then(() => {
      if (el.isConnected) useLyricsTranslationStore.getState().applyToElement(el);
    });

    return () => {
      opening.dispose();
      el.removeEventListener('line-click', onLineClick);
      el.remove();
      amElement = null;
    };
  });

  // Keep translations and romanizations synced with am-lyrics element and auto-ensure them for active track
  $effect(() => {
    const el = amElement;
    const currentVideoId = videoId;
    const currentLines = lines;
    const trans = $translationStore.translations;
    const rom = $translationStore.romanizations;
    const transOn = $translationStore.translationEnabled;
    const romOn = $translationStore.romanizationEnabled;

    if (el) {
      void Promise.resolve(el.updateComplete).then(() => {
        useLyricsTranslationStore.getState().applyToElement(el);
      });
    }

    if (currentVideoId && currentLines.length > 0) {
      const store = useLyricsTranslationStore.getState();
      if (transOn && !trans && !store.isTranslating) {
        void store.ensureTranslation(el, currentLines, currentVideoId, ttml);
      }
      if (romOn && !rom && !store.isRomanizing) {
        void store.ensureRomanization(el, currentLines, currentVideoId);
      }
    }
  });

  // Sync TTML updates if changed without element recreation
  $effect(() => {
    if (amElement && ttml && amElement.ttml !== ttml) {
      amElement.ttml = ttml;
    }
  });

  // Sync blur preference
  $effect(() => {
    if (amElement) {
      amElement.toggleAttribute('no-blur', !lyricsBlur);
    }
  });

  // Steered LyricClock sync loop
  $effect(() => {
    const audio = getAudio();
    const el = amElement;
    const visible = docVisible.current;
    if (!visible || paused || !enabled || !audio || !el || !ttml) {
      if (el) el.interpolate = false;
      return;
    }

    void deck;
    void videoId;

    if (mixing) {
      const pausedNow = $playerStore.status === 'paused' || Boolean(getPlayhead()?.paused);
      const start = getPlayhead()?.sec ?? audio.currentTime;
      if (pausedNow) {
        el.interpolate = false;
        el.currentTime = Math.max(0, start * 1000 - preferences().lyricsOffsetMs);
        return;
      }
      el.interpolate = true;
      const clock = new LyricClock(start * 1000);
      let discontinuity = 0;
      let last = start;
      let frame = 0;
      let timer: ReturnType<typeof setTimeout> | null = null;

      const clearLoop = () => {
        if (frame) {
          cancelAnimationFrame(frame);
          frame = 0;
        }
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
      };

      const tick = () => {
        frame = 0;
        const head = getPlayhead();
        if (head?.paused) {
          el.interpolate = false;
          el.currentTime = Math.max(0, head.sec * 1000 - preferences().lyricsOffsetMs);
          return;
        }
        const now = performance.now();
        const sec = head?.sec ?? last;
        if (sec < last - 0.15 || sec > last + 1) discontinuity++;
        last = sec;
        const raw = clock.frame(now, Math.trunc(sec * 1000), now, discontinuity);
        el.currentTime = Math.max(0, raw - preferences().lyricsOffsetMs);
        timer = setTimeout(() => {
          timer = null;
          frame = requestAnimationFrame(tick);
        }, 32);
      };

      frame = requestAnimationFrame(tick);
      return clearLoop;
    }

    const clock = new LyricClock(audio.currentTime * 1000);
    let discontinuity = 0;
    let frame = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const clearLoop = () => {
      if (frame) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };

    const tick = () => {
      frame = 0;
      const now = performance.now();
      const raw = clock.frame(now, Math.trunc(audio.currentTime * 1000), now, discontinuity);
      el.currentTime = Math.max(0, raw - preferences().lyricsOffsetMs);
      timer = setTimeout(() => {
        timer = null;
        frame = requestAnimationFrame(tick);
      }, 32);
    };

    const hold = () => {
      clearLoop();
      el.interpolate = false;
      const ms = audio.currentTime * 1000;
      clock.hold(ms, performance.now());
      el.currentTime = Math.max(0, ms - preferences().lyricsOffsetMs);
    };

    const resume = () => {
      clearLoop();
      el.interpolate = true;
      clock.restart();
      frame = requestAnimationFrame(tick);
    };

    const onSeeking = () => {
      discontinuity++;
      if (audio.paused) hold();
    };

    audio.addEventListener('seeking', onSeeking);
    audio.addEventListener('seeked', onSeeking);
    audio.addEventListener('pause', hold);
    audio.addEventListener('play', resume);

    if (audio.paused) hold();
    else resume();

    return () => {
      clearLoop();
      audio.removeEventListener('seeking', onSeeking);
      audio.removeEventListener('seeked', onSeeking);
      audio.removeEventListener('pause', hold);
      audio.removeEventListener('play', resume);
    };
  });

  // When paused and offset changes, update currentTime immediately
  $effect(() => {
    const audio = getAudio();
    if (audio && amElement && audio.paused) {
      amElement.currentTime = Math.max(0, audio.currentTime * 1000 - lyricsOffsetMs);
    }
  });

  // UI state for Provider menu and Settings dialog
  let menuAnchor = $state<HTMLElement | null>(null);
  let showSettings = $state(false);

  const closeMenu = () => {
    menuAnchor = null;
  };

  const handlePickSource = (sourceId: LyricsSourceId | null) => {
    closeMenu();
    useLyricsUi.getState().pick(videoId, sourceId);
  };

  const setOffset = (step: number) => {
    const current = preferences().lyricsOffsetMs;
    const next = step === 0 ? 0 : Math.max(-5000, Math.min(5000, current + step));
    useDesktopPreferences.getState().set({ lyricsOffsetMs: next });
  };

  const lines = $derived(result?.lines.map((l) => l.text) ?? []);
  const currentLabel = $derived(
    result?.label ?? (result?.source ? sourceById(result.source)?.label : 'Lyrics'),
  );
  const pickerButtonLabel = $derived(
    statusText || (result?.source ? `Lyrics by ${currentLabel}` : 'Lyrics source'),
  );

  const panelClass = 'group/panel relative isolate flex min-h-0 flex-1 flex-col overflow-hidden';
  const fullSizes =
    '[--bitchord-lyric-size:26px] min-[980px]:[--bitchord-lyric-size:30px] min-[1320px]:[--bitchord-lyric-size:36px] min-[1680px]:[--bitchord-lyric-size:42px]';
  const empty = $derived(
    full
      ? 'flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center type-title-3 text-secondary'
      : 'flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center type-[400_12px/16px] text-secondary',
  );
  const emptyTitle = $derived(
    full ? 'type-title-1-emphasized text-primary' : 'type-[600_12px/16px]',
  );
</script>

<div class={full ? `${panelClass} ${fullSizes}` : panelClass}>
  <!-- Shared footer controls for the drawer and main lyrics view. -->
  <div class="order-last flex shrink-0 items-center justify-between gap-3 pt-2 pb-1">
    <LyricsToggle
      element={amElement}
      kind="romanization"
      onToggle={() =>
        void useLyricsTranslationStore.getState().toggleRomanization(amElement, lines, videoId)}
      loading={isRomanizing}
      active={romanizationEnabled}
    />

    <button
      type="button"
      class="min-w-0 truncate rounded-[8px] px-2 py-1 text-center text-xs font-semibold text-secondary underline underline-offset-2 hover:text-primary"
      aria-haspopup="menu"
      aria-label="Lyrics provider"
      title="Lyrics provider"
      onclick={(e) => (menuAnchor = e.currentTarget)}
    >
      {pickerButtonLabel}
    </button>

    <LyricsToggle
      element={amElement}
      kind="translation"
      onToggle={() =>
        void useLyricsTranslationStore
          .getState()
          .toggleTranslation(amElement, lines, videoId, ttml)}
      loading={isTranslating}
      active={translationEnabled}
    />

    {#if menuAnchor}
      <Menu anchor={menuAnchor} placement="below-end" onClose={closeMenu} label="Lyrics provider">
        <MenuItem checked={!picked} onSelect={() => handlePickSource(null)}>
          Best available
        </MenuItem>
        <MenuSeparator />
        <MenuItem
          checked={translationEnabled}
          onSelect={() => {
            closeMenu();
            void useLyricsTranslationStore
              .getState()
              .toggleTranslation(amElement, lines, videoId, ttml);
          }}
        >
          {#snippet trailing()}
            {#if isTranslating}
              <Spinner size={13} />
            {/if}
          {/snippet}
          {translationEnabled ? 'Show Original Lyrics' : 'Translate Lyrics'}
        </MenuItem>
        <MenuItem
          checked={romanizationEnabled}
          onSelect={() => {
            closeMenu();
            void useLyricsTranslationStore.getState().toggleRomanization(amElement, lines, videoId);
          }}
        >
          {#snippet trailing()}
            {#if isRomanizing}
              <Spinner size={13} />
            {/if}
          {/snippet}
          {romanizationEnabled ? 'Show Original Lyrics' : 'Romanize Lyrics'}
        </MenuItem>
        <MenuSeparator />
        <MenuHeader>Providers</MenuHeader>
        {#each enabledSources() as id (id)}
          {@const state = states[id]}
          <MenuItem checked={picked === id} onSelect={() => handlePickSource(id)}>
            {#snippet trailing()}
              {#if state === 'pending'}
                <Spinner size={13} />
              {:else if state === 'found'}
                <Check size={13} />
              {:else if state === 'missing'}
                <Minus size={13} />
              {/if}
            {/snippet}
            {sourceById(id)?.label ?? id}
          </MenuItem>
        {/each}
        <MenuSeparator />
        <MenuHeader>
          Timing Offset ({lyricsOffsetMs === 0
            ? '0.0s'
            : `${lyricsOffsetMs > 0 ? '+' : ''}${(lyricsOffsetMs / 1000).toFixed(1)}s`})
        </MenuHeader>
        <div class="flex items-center gap-1 px-2 py-1">
          {#each [-500, -100, 0, 100, 500] as step}
            <button
              type="button"
              class="flex-1 rounded-[6px] bg-quinary px-1.5 py-1 text-center type-caption-1-emphasized text-secondary hover:bg-quaternary hover:text-primary"
              onclick={() => setOffset(step)}
            >
              {step === 0 ? 'Reset' : `${step > 0 ? '+' : ''}${step / 1000}s`}
            </button>
          {/each}
        </div>
        <MenuSeparator />
        <MenuItem
          onSelect={() => {
            closeMenu();
            showSettings = true;
          }}
        >
          Lyric Settings…
        </MenuItem>
      </Menu>
    {/if}

    {#if showSettings}
      <LyricsSettings onClose={() => (showSettings = false)} />
    {/if}
  </div>

  <!-- Ungranted Origins Permission Banner -->
  {#if ungranted.length > 0 && !result && !lyricsQuery.isFetching}
    {@const names = ungranted.map((o) => {
      try {
        return new URL(o).host.replace(/^www\./, '');
      } catch {
        return o;
      }
    })}
    <div
      class="mx-4 my-1.5 flex items-center gap-2.5 rounded-[10px] bg-quinary px-2.5 py-2 type-callout text-secondary"
    >
      <span>
        {names.slice(0, 2).join(', ')}
        {names.length > 2 ? ` and ${names.length - 2} more` : ''} need the extension’s permission.
      </span>
      <button
        type="button"
        class="flex-none type-callout-emphasized text-key"
        onclick={() => void getBridge()?.call('lyrics.requestPermissions', { origins: ungranted })}
      >
        Allow
      </button>
    </div>
  {/if}

  <!-- Lyrics Content View / Empty States -->
  {#if !enabled}
    <div class={empty}>
      <p>Synced lyrics are off.</p>
    </div>
  {:else if !hasTrack}
    <div class={empty}>
      <p class={emptyTitle}>No lyrics available</p>
      <p>Play a song to see its lyrics here.</p>
    </div>
  {:else if (lyricsQuery.isPending && lyricsQuery.fetchStatus !== 'idle') || (result && !fontReady.current)}
    <div class={empty}>
      <p
        style="font-family: {LYRIC_FONT}; font-weight: 700;"
        class={full ? 'desktop-text-shimmer' : undefined}
      >
        {lyricPreview(null, 0, true, videoId).text}
      </p>
    </div>
  {:else if result}
    <div
      bind:this={hostDiv}
      class="flex min-h-0 flex-1 [mask-image:linear-gradient(180deg,transparent,#000_60px,#000_calc(100%_-_70px),transparent)]"
    ></div>
  {:else if picked}
    <div class={empty}>
      <p class={emptyTitle}>Not on {sourceById(picked)?.label ?? 'this provider'}</p>
      <p>
        This provider hasn’t got this song. Pick another, or Best available, in the source menu.
      </p>
    </div>
  {:else}
    <div class={empty}>
      <p class={emptyTitle}>No lyrics available</p>
      <p>None of the lyric providers has this song. Try another in the source menu.</p>
    </div>
  {/if}

  <!-- Toast for translation status notifications -->
  {#if toastMessage}
    <div
      role="status"
      aria-live="polite"
      class="pointer-events-none absolute bottom-8 left-1/2 z-20 -translate-x-1/2 rounded-full bg-quaternary/90 px-4 py-1.5 text-xs font-semibold text-primary shadow-lg backdrop-blur-md"
    >
      {toastMessage}
    </div>
  {/if}
</div>
