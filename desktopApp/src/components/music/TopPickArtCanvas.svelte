<script lang="ts">
  import { onMount } from 'svelte';
  import type { TopPickMoodId } from '@/data/music/topPicks';
  import { useReducedMotion } from '@/data/spotify/canvas';
  import { useDesktopPreferences } from '@/desktop/preferences';
  import { observe } from '@/lib/reactivity.svelte';
  import { useWindowMemory } from '@/lib/memoryManager';
  import { useUi } from '@/state/ui';
  import {
    drawDiscoveryStation,
    drawMoodArt,
    drawPersonalStation,
    moodPeriodMs,
  } from './topPicksArt';

  let {
    kind,
    mood = 'FEEL_GOOD',
    still = false,
    class: className = '',
  }: {
    kind: 'personal' | 'discovery' | 'mood';
    mood?: TopPickMoodId;
    still?: boolean;
    class?: string;
  } = $props();

  const ui = observe(useUi);
  const memory = observe(useWindowMemory);
  const prefs = observe(useDesktopPreferences);
  const reducedMotion = useReducedMotion();

  let canvas = $state<HTMLCanvasElement>();
  let visible = $state(true);
  let scrolling = $state(false);
  let docHidden = $state(typeof document !== 'undefined' ? document.hidden : false);
  const suspended = $derived(memory.current.imagesSuspended);

  const periodMs = $derived(
    kind === 'personal' ? 12_000 : kind === 'discovery' ? 14_000 : moodPeriodMs(mood),
  );

  const shouldAnimate = $derived(
    !still &&
      visible &&
      !scrolling &&
      !docHidden &&
      !suspended &&
      !ui.current.fullScreen &&
      !prefs.current.values.reduceAnimation &&
      !reducedMotion.current,
  );

  let phase = 0;
  let width = 0;
  let height = 0;
  let dpr = 1;

  function renderFrame() {
    const el = canvas;
    if (!el || width <= 0 || height <= 0) return;
    const ctx = el.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const t = still ? 0 : phase;
    if (kind === 'personal') {
      drawPersonalStation(ctx, width, height, t);
    } else if (kind === 'discovery') {
      drawDiscoveryStation(ctx, width, height, t);
    } else {
      drawMoodArt(ctx, width, height, mood, t, still);
    }
    ctx.restore();
  }

  function updateSize() {
    const el = canvas;
    if (!el || suspended) return;
    const rect = el.getBoundingClientRect();
    const nextW = Math.max(1, Math.round(rect.width));
    const nextH = Math.max(1, Math.round(rect.height));
    const nextDpr = 1;
    if (nextW === width && nextH === height && nextDpr === dpr) return;
    width = nextW;
    height = nextH;
    dpr = nextDpr;
    el.width = Math.round(width * dpr);
    el.height = Math.round(height * dpr);
    renderFrame();
  }

  onMount(() => {
    const el = canvas;
    if (!el) return;

    updateSize();
    const resizeObserver = new ResizeObserver(updateSize);
    resizeObserver.observe(el);

    const root = document.getElementById('scrollable-page');
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry) visible = entry.isIntersecting;
      },
      { root, threshold: 0.01 },
    );
    io.observe(el);

    let scrollTimer: ReturnType<typeof setTimeout> | undefined;
    const onScroll = () => {
      scrolling = true;
      clearTimeout(scrollTimer);
      scrollTimer = setTimeout(() => {
        scrolling = false;
      }, 180);
    };

    const horizScroll = el.closest('[data-shelf-scroll], ul');
    root?.addEventListener('scroll', onScroll, { passive: true });
    horizScroll?.addEventListener('scroll', onScroll, { passive: true });

    let nativeHidden = false;
    const syncDocHidden = () => {
      docHidden = document.hidden || nativeHidden;
    };
    const onNativeVisibility = (event: Event) => {
      const detail = (event as CustomEvent<{ hidden?: boolean }>).detail;
      if (typeof detail?.hidden === 'boolean') {
        nativeHidden = detail.hidden;
        syncDocHidden();
      }
    };
    document.addEventListener('visibilitychange', syncDocHidden);
    window.addEventListener('bitchord:window-visibility', onNativeVisibility);

    return () => {
      clearTimeout(scrollTimer);
      resizeObserver.disconnect();
      io.disconnect();
      root?.removeEventListener('scroll', onScroll);
      horizScroll?.removeEventListener('scroll', onScroll);
      document.removeEventListener('visibilitychange', syncDocHidden);
      window.removeEventListener('bitchord:window-visibility', onNativeVisibility);
    };
  });

  $effect(() => {
    const el = canvas;
    if (!el) return;
    if (suspended) {
      width = 0;
      height = 0;
      el.width = 0;
      el.height = 0;
      return;
    }
    updateSize();
  });

  // Always draw at least one frame when props change even if animation is paused.
  $effect(() => {
    kind;
    mood;
    still;
    renderFrame();
  });

  $effect(() => {
    if (!shouldAnimate) return;
    let rafId = 0;
    let lastTime: number | null = null;
    let lastPaint = 0;
    const FRAME_INTERVAL_MS = 1000 / 24;
    const p = Math.max(1000, periodMs);

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      if (lastPaint !== 0 && now - lastPaint < FRAME_INTERVAL_MS) return;
      lastPaint = now;
      if (lastTime !== null) {
        const dt = Math.min(200, Math.max(0, now - lastTime));
        phase = (phase + dt / p) % 1;
      }
      lastTime = now;
      renderFrame();
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  });
</script>

<canvas
  bind:this={canvas}
  class={` pointer-events-none block size-full ${className}`}
  aria-hidden="true"
></canvas>
