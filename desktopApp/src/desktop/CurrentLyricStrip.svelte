<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
  import { ChevronRight } from 'lucide-svelte';
  import PlayerActionIcon from '@/components/icons/PlayerActionIcon.svelte';
  import { lyricPreview } from './playerLabels';
  import { useLyrics } from '@/lyrics/useLyrics';
  import { getAudio, getPlayhead, usePlayer } from '@/state/player';
  import { preferences, useDesktopPreferences } from './preferences';
  import { LyricClock } from '@/lyrics/clock';
  import { LYRIC_FONT, loadLyricFont } from '@/lyrics/font';
  import { useLyricsTranslationStore } from './translatedLyrics';
  import type { LyricLine } from '@/lyrics/model';
  import type { LyricsResult } from '@/lyrics/repository';
  import { readableStore } from '@/lib/reactivity.svelte';
  import { useDocumentVisible } from '@/lib/documentVisibility.svelte';

  import {
    buildSweptUnits,
    computeLyricLinePreview,
    isRtlText,
    type SweptUnit,
    type SlotState,
  } from './currentLyric';

  let { onOpen, paused = false }: { onOpen?: () => void; paused?: boolean } = $props();

  const playerStore = readableStore(usePlayer);
  const preferencesStore = readableStore(useDesktopPreferences);
  const translationStore = readableStore(useLyricsTranslationStore);
  const docVisible = useDocumentVisible();

  const enabled = $derived($preferencesStore.values.syncedLyrics);
  const offsetMs = $derived($preferencesStore.values.lyricsOffsetMs);
  const videoId = $derived($playerStore.nowPlaying?.videoId ?? '');
  const deck = $derived($playerStore.deck);
  const mixing = $derived($playerStore.mixing);

  const lyrics = useLyrics({ enabled: () => !paused });

  interface RegisteredUnit {
    el: HTMLSpanElement;
    startMs: number;
    endMs: number;
    isTimed: boolean;
    isFinished?: boolean;
    isActive?: boolean;
    lastBgSize?: string;
  }

  let units = $state<SweptUnit[]>([]);
  let preview = $state<{
    kind: 'loading' | 'missing' | 'instrumental' | 'lyric' | 'unsynced';
    text: string;
    lineIndex: number;
    currentLine: LyricLine | null;
    nextLineTimeMs: number | null;
    synced: boolean;
  }>({
    kind: 'loading',
    text: 'Loading lyrics…',
    lineIndex: -1,
    currentLine: null,
    nextLineTimeMs: null,
    synced: false,
  });

  const rawLines = $derived(lyrics.data?.lines.map((l) => l.text) ?? []);

  $effect(() => {
    useLyricsTranslationStore.getState().setTrack(videoId);
  });

  $effect(() => {
    const currentVideoId = videoId;
    const currentLines = rawLines;
    const trans = $translationStore.translations;
    const rom = $translationStore.romanizations;
    const transOn = $translationStore.translationEnabled;
    const romOn = $translationStore.romanizationEnabled;

    if (currentVideoId && currentLines.length > 0) {
      const store = useLyricsTranslationStore.getState();
      if (transOn && !trans && !store.isTranslating) {
        void store.ensureTranslation(null, currentLines, currentVideoId, lyrics.data?.ttml);
      }
      if (romOn && !rom && !store.isRomanizing) {
        void store.ensureRomanization(null, currentLines, currentVideoId);
      }
    }
  });

  let activeSlot = $state<SlotState>({
    key: '-1-Loading lyrics…-loading',
    kind: 'loading',
    text: 'Loading lyrics…',
    units: [],
    isRtl: false,
  });

  let outgoingSlot = $state<SlotState | null>(null);
  let viewportWidth = $state<number | null>(null);
  let incomingSlotEl = $state<HTMLElement | null>(null);
  let transitionTimer: ReturnType<typeof setTimeout> | null = null;

  const unitsMapRef = { current: [] as RegisteredUnit[] };

  function registerUnit(idx: number, el: HTMLSpanElement | null, unit: SweptUnit) {
    if (!el) return;
    const currentSongMs = lastSongMs;
    const isReduced = preferences().reduceAnimation;
    const reg: RegisteredUnit = {
      el,
      startMs: unit.startMs,
      endMs: unit.endMs,
      isTimed: unit.isTimed,
    };

    if (!unit.isTimed) {
      el.classList.add('is-untimed');
    } else if (currentSongMs >= unit.endMs) {
      reg.isFinished = true;
      reg.lastBgSize = '100% 100%';
      el.style.backgroundSize = '100% 100%';
      el.classList.add('finished');
    } else if (currentSongMs < unit.startMs) {
      reg.isFinished = false;
      reg.lastBgSize = '0% 100%';
      el.style.backgroundSize = '0% 100%';
      el.classList.remove('finished', 'active');
    } else {
      reg.isActive = true;
      el.classList.add('active');
      if (isReduced) {
        reg.lastBgSize = '100% 100%';
        el.style.backgroundSize = '100% 100%';
      } else {
        const span = Math.max(1, unit.endMs - unit.startMs);
        const progress = Math.min(1, Math.max(0, (currentSongMs - unit.startMs) / span));
        const nextBgSize = `calc(${(progress * 100).toFixed(2)}% + ${(progress * 6).toFixed(1)}px) 100%`;
        reg.lastBgSize = nextBgSize;
        el.style.backgroundSize = nextBgSize;
      }
    }

    unitsMapRef.current[idx] = reg;
  }

  function unitAction(node: HTMLSpanElement, { idx, unit }: { idx: number; unit: SweptUnit }) {
    registerUnit(idx, node, unit);
    return {
      update({ idx: newIdx, unit: newUnit }: { idx: number; unit: SweptUnit }) {
        registerUnit(newIdx, node, newUnit);
      },
    };
  }

  function updateUnitsSweep(songMs: number) {
    const list = unitsMapRef.current;
    if (!list || list.length === 0) return;
    const isReduced = preferences().reduceAnimation;

    for (let i = 0; i < list.length; i++) {
      const u = list[i];
      if (!u || !u.el || !u.isTimed) continue;

      if (songMs >= u.endMs) {
        if (!u.isFinished) {
          u.isFinished = true;
          u.isActive = false;
          if (u.lastBgSize !== '100% 100%') {
            u.lastBgSize = '100% 100%';
            u.el.style.backgroundSize = '100% 100%';
          }
          u.el.classList.add('finished');
          u.el.classList.remove('active');
        }
      } else if (songMs < u.startMs) {
        if (u.isFinished || u.isActive) {
          u.isFinished = false;
          u.isActive = false;
          if (u.lastBgSize !== '0% 100%') {
            u.lastBgSize = '0% 100%';
            u.el.style.backgroundSize = '0% 100%';
          }
          u.el.classList.remove('finished', 'active');
        }
      } else {
        u.isFinished = false;
        if (!u.isActive) {
          u.isActive = true;
          u.el.classList.add('active');
          u.el.classList.remove('finished');
        }
        const nextBgSize = isReduced
          ? '100% 100%'
          : (() => {
              const span = Math.max(1, u.endMs - u.startMs);
              const progress = Math.min(1, Math.max(0, (songMs - u.startMs) / span));
              return `calc(${(progress * 100).toFixed(2)}% + ${(progress * 6).toFixed(1)}px) 100%`;
            })();
        if (nextBgSize !== u.lastBgSize) {
          u.lastBgSize = nextBgSize;
          u.el.style.backgroundSize = nextBgSize;
        }
      }
    }
  }

  let lastSongMs = 0;
  let lastLineIdx = -1;

  function updateViewportWidth() {
    if (incomingSlotEl) {
      const rect = incomingSlotEl.getBoundingClientRect();
      const naturalWidth = Math.ceil(Math.max(rect.width, incomingSlotEl.scrollWidth)) + 2;
      if (naturalWidth > 0) {
        viewportWidth = naturalWidth;
      }
    }
  }

  onMount(() => {
    void loadLyricFont()
      .then(() => tick())
      .then(updateViewportWidth);
    void tick().then(updateViewportWidth);

    const onResize = () => updateViewportWidth();
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      if (transitionTimer) clearTimeout(transitionTimer);
    };
  });

  $effect(() => {
    // Only external playback/lyric inputs restart the clock. Slot state is
    // updated by that clock and must not subscribe this effect to itself.
    void lyrics.data;
    void lyrics.isFetching;
    void videoId;
    void deck;
    void $translationStore.mode;
    void $translationStore.translations;
    void $translationStore.romanizations;
    const visible = docVisible.current;
    const isPaused = paused;
    const isEnabled = enabled;
    const hasSynced = Boolean(lyrics.data?.synced);
    const audio = getAudio();
    const clock = new LyricClock((getPlayhead()?.sec ?? audio?.currentTime ?? 0) * 1000);
    let frame = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let discontinuity = 0;
    let lastSec = audio?.currentTime ?? 0;
    let lastTickMs = -Infinity;

    const cancelLoop = () => {
      if (frame) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };

    const scheduleLoop = () => {
      if (!visible || isPaused || !isEnabled || !hasSynced) return;
      const delay = activeSlot.kind === 'lyric' ? 33 : 150;
      timer = setTimeout(() => {
        timer = null;
        frame = requestAnimationFrame(tickFrame);
      }, delay);
    };

    const checkLine = (songMs: number) => {
      const mode = $translationStore.mode;
      const translations = $translationStore.translations;
      const romanizations = $translationStore.romanizations;

      const p = computeLyricLinePreview(
        lyrics.data,
        lyrics.isFetching,
        videoId,
        songMs,
        mode,
        translations,
        romanizations,
      );

      const isLineChanged = p.lineIndex !== lastLineIdx || p.text !== preview.text;
      const nextUnits = isLineChanged
        ? buildSweptUnits(p.currentLine, p.nextLineTimeMs, p.synced)
        : units;

      if (isLineChanged) {
        lastLineIdx = p.lineIndex;
        units = nextUnits;
        unitsMapRef.current.length = nextUnits.length;
      }

      preview = p;

      const nextKey = `${p.lineIndex}-${p.text}-${p.kind}`;
      if (nextKey !== activeSlot.key) {
        const isReduced = preferences().reduceAnimation;
        if (transitionTimer) clearTimeout(transitionTimer);

        if (!isReduced && activeSlot.text.trim()) {
          outgoingSlot = activeSlot;
        } else {
          outgoingSlot = null;
        }

        activeSlot = {
          key: nextKey,
          kind: p.kind,
          text: p.text,
          units: nextUnits,
          isRtl: isRtlText(p.text),
        };

        void tick().then(updateViewportWidth);

        if (!isReduced && outgoingSlot) {
          transitionTimer = setTimeout(() => {
            outgoingSlot = null;
            transitionTimer = null;
          }, 340);
        }
      } else {
        activeSlot.units = nextUnits;
        activeSlot.text = p.text;
        activeSlot.kind = p.kind;
      }
    };

    const startSec = getPlayhead()?.sec ?? audio?.currentTime ?? 0;
    const currentSongMs = Math.max(0, Math.trunc(startSec * 1000) - offsetMs);
    lastSongMs = currentSongMs;
    untrack(() => checkLine(currentSongMs));

    const tickFrame = () => {
      frame = 0;
      const now = performance.now();
      if (now - lastTickMs >= 24) {
        lastTickMs = now;
        let sec = 0;
        if (mixing) {
          sec = getPlayhead()?.sec ?? audio?.currentTime ?? lastSec;
          if (sec < lastSec - 0.15 || sec > lastSec + 1) discontinuity++;
          lastSec = sec;
        } else if (audio) {
          sec = audio.currentTime;
        } else {
          sec = getPlayhead()?.sec ?? lastSec;
        }

        const raw = clock.frame(now, Math.trunc(sec * 1000), now, discontinuity);
        const songMs = Math.max(0, raw - preferences().lyricsOffsetMs);
        lastSongMs = songMs;

        checkLine(songMs);
        updateUnitsSweep(songMs);
      }
      scheduleLoop();
    };

    const hold = () => {
      cancelLoop();
      const sec = audio?.currentTime ?? getPlayhead()?.sec ?? 0;
      const ms = sec * 1000;
      clock.hold(ms, performance.now());
      const songMs = Math.max(0, ms - preferences().lyricsOffsetMs);
      lastSongMs = songMs;
      checkLine(songMs);
      updateUnitsSweep(songMs);
    };

    const resume = () => {
      cancelLoop();
      clock.restart();
      lastTickMs = -Infinity;
      if (visible && !isPaused && isEnabled && hasSynced) frame = requestAnimationFrame(tickFrame);
    };

    const onSeeking = () => {
      discontinuity++;
      if (!audio || audio.paused) hold();
    };

    if (!visible || isPaused || !isEnabled || !hasSynced) return;

    if (audio) {
      audio.addEventListener('seeking', onSeeking);
      audio.addEventListener('seeked', onSeeking);
      audio.addEventListener('pause', hold);
      audio.addEventListener('play', resume);
      if (audio.paused && !mixing) untrack(hold);
      else resume();
    } else {
      const head = getPlayhead();
      if (!head || head.paused) {
        untrack(hold);
        return;
      }
      frame = requestAnimationFrame(tickFrame);
    }

    return () => {
      cancelLoop();
      if (audio) {
        audio.removeEventListener('seeking', onSeeking);
        audio.removeEventListener('seeked', onSeeking);
        audio.removeEventListener('pause', hold);
        audio.removeEventListener('play', resume);
      }
    };
  });
</script>

{#if enabled}
  <button
    type="button"
    class="desktop-current-lyric"
    style="font-family: {LYRIC_FONT};"
    data-state={activeSlot.kind}
    data-reduced-motion={$preferencesStore.values.reduceAnimation || undefined}
    onclick={onOpen}
    aria-label="Open lyrics"
    title="Open lyrics"
  >
    {#if activeSlot.kind === 'instrumental' || activeSlot.kind === 'unsynced'}
      <span class="desktop-current-lyric-icon" aria-hidden="true">
        <PlayerActionIcon name="music-note" size={16} />
      </span>
    {/if}

    <div
      class="desktop-lyric-viewport"
      class:has-transition={Boolean(outgoingSlot) && !preferences().reduceAnimation}
      style:width={viewportWidth !== null ? `${viewportWidth}px` : 'auto'}
    >
      {#if outgoingSlot}
        {#key outgoingSlot.key}
          <div
            class="desktop-lyric-slot is-outgoing"
            aria-hidden="true"
            dir={outgoingSlot.isRtl ? 'rtl' : undefined}
          >
            {#if (outgoingSlot.kind === 'lyric' || outgoingSlot.kind === 'unsynced') && outgoingSlot.units.length > 0}{#each outgoingSlot.units as unit (unit.key)}<span
                  class="desktop-lyric-unit{!unit.isTimed ? ' is-untimed' : ''}">{unit.text}</span
                >{/each}{:else}<span
                class="desktop-lyric-placeholder"
                class:desktop-text-shimmer={outgoingSlot.kind === 'loading'}
                >{outgoingSlot.text}</span
              >{/if}
          </div>
        {/key}
      {/if}

      {#key activeSlot.key}
        <div
          bind:this={incomingSlotEl}
          class="desktop-lyric-slot is-incoming"
          dir={activeSlot.isRtl ? 'rtl' : undefined}
        >
          {#if (activeSlot.kind === 'lyric' || activeSlot.kind === 'unsynced') && activeSlot.units.length > 0}{#each activeSlot.units as unit, idx (unit.key)}<span
                use:unitAction={{ idx, unit }}
                class="desktop-lyric-unit{!unit.isTimed ? ' is-untimed' : ''}"
                data-start={unit.startMs}
                data-end={unit.endMs}>{unit.text}</span
              >{/each}{:else}<span
              class="desktop-lyric-placeholder"
              class:desktop-text-shimmer={activeSlot.kind === 'loading'}>{activeSlot.text}</span
            >{/if}
        </div>
      {/key}
    </div>

    <span class="desktop-current-lyric-chevron" aria-hidden="true">
      <ChevronRight size={14} />
    </span>
  </button>
{/if}
