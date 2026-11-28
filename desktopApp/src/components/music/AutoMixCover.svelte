<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import { sizedArtwork } from '@/lib/artwork';
  import { usePlayer } from '@/state/player';
  import { useUi } from '@/state/ui';
  import { useDesktopPreferences } from '@/desktop/preferences';
  import { useDocumentVisible } from '@/lib/documentVisibility.svelte';
  import { readableStore } from '@/lib/reactivity.svelte';
  import {
    autoMixVisualFeed,
    blurRadiusPx,
    buildMottledNoiseField,
    computeArtworkProgress,
    fillMottledAlphaBuffer,
    revealProgress,
    useAutoMixVisual,
    type AutoMixVisualState,
  } from '@/playback/automix/visualFeed';

  let {
    entryId = null,
    videoId,
    artworkUrl,
    alt = '',
    pixelSize,
    blur = true,
    mini = false,
    reduced = false,
    imgClass = '',
    imgStyle = '',
    onDissolveActiveChange,
  }: {
    entryId?: string | null;
    videoId: string;
    artworkUrl: string | null;
    alt?: string;
    pixelSize: number;
    blur?: boolean;
    mini?: boolean;
    reduced?: boolean;
    imgClass?: string;
    imgStyle?: string;
    onDissolveActiveChange?: (active: boolean) => void;
  } = $props();

  const MASK_GRID = 64;

  const visualStore = readableStore(useAutoMixVisual);
  const playerStore = readableStore(usePlayer);
  const prefsStore = readableStore(useDesktopPreferences);
  const uiStore = readableStore(useUi);
  const docVisible = useDocumentVisible();

  const automixEnabled = $derived($playerStore.automix);
  const prefEnabled = $derived(
    mini ? $prefsStore.values.automixMiniArtTransition : $prefsStore.values.automixArtTransition,
  );
  const visual = $derived($visualStore.state);
  const skipThrough = $derived(
    mini ? $visualStore.skipMiniThrough : $visualStore.skipArtworkThrough,
  );

  const matchedVisual = $derived.by((): AutoMixVisualState | null => {
    if (!visual || (visual.phase !== 'mixing' && visual.phase !== 'completed')) return null;
    if (visual.generation <= skipThrough) return null;
    if (
      !autoMixVisualFeed.isAllowed(
        visual,
        automixEnabled,
        prefEnabled,
        mini ? 'mini' : 'main',
      )
    ) {
      return null;
    }
    if (visual.swapSec === null || visual.artworkWindow === null) return null;
    const matchesIncoming =
      (entryId && visual.incoming.entryId === entryId) || visual.incoming.videoId === videoId;
    if (!matchesIncoming) return null;
    if (!visual.outgoing.artworkUrl || !visual.incoming.artworkUrl) return null;
    return visual;
  });

  let frameProgress = $state<{ generation: number; value: number } | null>(null);
  let lastGen = -1;
  let lastShown = 0;

  $effect(() => {
    const current = matchedVisual;
    if (!current || current.phase !== 'mixing' || !current.artworkWindow) {
      if (!current) {
        lastGen = -1;
        lastShown = 0;
        frameProgress = null;
      }
      return;
    }
    if (!docVisible.current || (mini && $uiStore.fullScreen)) return;
    if (current.generation !== lastGen) {
      lastGen = current.generation;
      lastShown = 0;
    }
    let rafId = 0;
    let live = true;
    const step = () => {
      if (!live) return;
      const at = Math.max(
        current.artworkProgress,
        computeArtworkProgress(current, autoMixVisualFeed.readAudioSeconds(current)),
      );
      if (at > lastShown) {
        lastShown = at;
        frameProgress = { generation: current.generation, value: at };
      }
      if (lastShown < 1) {
        rafId = requestAnimationFrame(step);
      }
    };
    step();
    return () => {
      live = false;
      if (rafId) cancelAnimationFrame(rafId);
    };
  });

  const currentProgress = $derived.by(() => {
    if (!matchedVisual) return 1;
    if (matchedVisual.phase === 'completed') return 1;
    const sampled = matchedVisual.artworkProgress;
    const framed =
      frameProgress && frameProgress.generation === matchedVisual.generation
        ? frameProgress.value
        : 0;
    return Math.max(sampled, framed);
  });

  const plainUrl = $derived(
    artworkUrl
      ? mini
        ? sizedArtwork(artworkUrl, pixelSize, 1, 226)
        : sizedArtwork(artworkUrl, pixelSize, 1)
      : null,
  );
  const candidateLowRes = $derived(
    !mini && artworkUrl ? sizedArtwork(artworkUrl, 64, 1, 226) : null,
  );
  const lowResUrl = $derived(
    candidateLowRes && candidateLowRes !== plainUrl ? candidateLowRes : null,
  );

  let plainImgEl = $state<HTMLImageElement | null>(null);
  let loadedPlainUrl = $state<string | null>(null);
  let erroredPlainUrl = $state<string | null>(null);
  let fadeDoneUrl = $state<string | null>(null);
  let instantPlainUrl = $state<string | null>(null);

  const plainLoaded = $derived(Boolean(plainUrl && loadedPlainUrl === plainUrl));
  const plainErrored = $derived(Boolean(plainUrl && erroredPlainUrl === plainUrl));
  const isInstant = $derived(Boolean(plainUrl && instantPlainUrl === plainUrl));

  $effect(() => {
    const url = plainUrl;
    const el = plainImgEl;
    if (!url || !el) return;
    if (el.complete && el.naturalWidth > 0) {
      loadedPlainUrl = url;
      erroredPlainUrl = null;
      fadeDoneUrl = url;
      instantPlainUrl = url;
    } else if (untrack(() => instantPlainUrl !== null && instantPlainUrl !== url)) {
      instantPlainUrl = null;
    }
  });

  $effect(() => {
    const url = plainUrl;
    if (!url || loadedPlainUrl !== url || fadeDoneUrl === url) return;
    if (reduced || !lowResUrl || instantPlainUrl === url) {
      fadeDoneUrl = url;
      return;
    }
    const timer = setTimeout(() => {
      if (loadedPlainUrl === url) fadeDoneUrl = url;
    }, 260);
    return () => clearTimeout(timer);
  });

  const outgoingSizedUrl = $derived(
    matchedVisual?.outgoing.artworkUrl
      ? mini
        ? sizedArtwork(matchedVisual.outgoing.artworkUrl, pixelSize, 1, 226)
        : sizedArtwork(matchedVisual.outgoing.artworkUrl, pixelSize, 1)
      : null,
  );
  const incomingSizedUrl = $derived(
    matchedVisual?.incoming.artworkUrl
      ? mini
        ? sizedArtwork(matchedVisual.incoming.artworkUrl, pixelSize, 1, 226)
        : sizedArtwork(matchedVisual.incoming.artworkUrl, pixelSize, 1)
      : plainUrl,
  );

  let canvasEl = $state<HTMLCanvasElement | null>(null);
  let incomingImg = $state<HTMLImageElement | null>(null);
  let incomingReadyUrl = $state<string | null>(null);

  const canvasSupported =
    typeof document !== 'undefined' &&
    Boolean(document.createElement('canvas').getContext?.('2d'));

  const incomingImgReady = $derived(
    Boolean(incomingImg && incomingSizedUrl && incomingReadyUrl === incomingSizedUrl),
  );

  // Keep the final revealed dissolve frame mounted only while the underlying
  // destination <img> finishes decoding, preventing a 1-frame flash at handoff.
  let holdTimedOut = $state(false);
  const holdRelease = $derived(
    Boolean(
      matchedVisual &&
        currentProgress >= 1 &&
        incomingImgReady &&
        plainUrl &&
        !plainLoaded &&
        !plainErrored &&
        !holdTimedOut,
    ),
  );

  $effect(() => {
    const holding = holdRelease;
    if (!holding) {
      holdTimedOut = false;
      return;
    }
    const timer = setTimeout(() => {
      holdTimedOut = true;
    }, 450);
    return () => clearTimeout(timer);
  });

  const dissolveActive = $derived(
    Boolean(
      matchedVisual && ((matchedVisual.phase === 'mixing' && currentProgress < 1) || holdRelease),
    ),
  );
  const eased = $derived(revealProgress(currentProgress));
  const blurPx = $derived(blur && !reduced ? blurRadiusPx(eased) : 0);

  $effect(() => {
    const url = dissolveActive ? incomingSizedUrl : null;
    if (!url || typeof Image === 'undefined' || reduced || !canvasSupported) {
      incomingImg = null;
      incomingReadyUrl = null;
      return;
    }
    let live = true;
    const img = new Image();
    img.referrerPolicy = 'no-referrer';
    img.decoding = 'async';
    img.onload = () => {
      if (!live) return;
      incomingImg = img;
      incomingReadyUrl = url;
    };
    img.onerror = () => {
      if (!live) return;
      incomingImg = null;
      incomingReadyUrl = null;
    };
    img.src = url;
    if (img.complete && img.naturalWidth > 0) {
      incomingImg = img;
      incomingReadyUrl = url;
    }
    return () => {
      live = false;
    };
  });

  let cachedFieldGen = -1;
  let cachedField: Float32Array | null = null;
  let maskCanvas: HTMLCanvasElement | null = null;
  let maskCtx: CanvasRenderingContext2D | null = null;
  let maskImageData: ImageData | null = null;

  $effect(() => {
    if (!dissolveActive || reduced || !incomingImgReady || !canvasEl || !matchedVisual) return;
    const img = incomingImg;
    if (!img || !img.naturalWidth || !img.naturalHeight) return;
    const ctx = canvasEl.getContext('2d');
    if (!ctx) return;

    const gen = matchedVisual.generation;
    if (cachedFieldGen !== gen || !cachedField) {
      cachedFieldGen = gen;
      cachedField = buildMottledNoiseField(MASK_GRID, gen);
    }
    if (!maskCanvas) {
      maskCanvas = document.createElement('canvas');
      maskCanvas.width = MASK_GRID;
      maskCanvas.height = MASK_GRID;
      maskCtx = maskCanvas.getContext('2d');
      maskImageData = maskCtx ? maskCtx.createImageData(MASK_GRID, MASK_GRID) : null;
    }
    if (!maskCanvas || !maskCtx || !maskImageData) return;

    const dpr = Math.min(typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1, 2);
    const targetSize = Math.min(
      512,
      Math.max(128, Math.round((canvasEl.clientWidth || pixelSize) * dpr)),
    );
    if (canvasEl.width !== targetSize) canvasEl.width = targetSize;
    if (canvasEl.height !== targetSize) canvasEl.height = targetSize;

    const w = canvasEl.width;
    const h = canvasEl.height;
    ctx.clearRect(0, 0, w, h);
    if (eased <= 0) return;

    const iw = img.naturalWidth;
    const ih = img.naturalHeight;
    const scale = Math.max(w / iw, h / ih);
    const sw = w / scale;
    const sh = h / scale;
    const sx = (iw - sw) / 2;
    const sy = (ih - sh) / 2;

    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);

    if (eased < 1) {
      fillMottledAlphaBuffer(cachedField, eased, maskImageData.data);
      maskCtx.putImageData(maskImageData, 0, 0);
      ctx.globalCompositeOperation = 'destination-in';
      ctx.drawImage(maskCanvas, 0, 0, w, h);
    }
    ctx.restore();
  });

  $effect(() => {
    onDissolveActiveChange?.(dissolveActive);
  });

  onDestroy(() => {
    onDissolveActiveChange?.(false);
  });

  const revealStyle = $derived(
    blurPx > 0.1
      ? `filter: blur(${blurPx.toFixed(2)}px); transform: scale(${(1 + blurPx * 0.004).toFixed(4)});`
      : undefined,
  );
</script>

{#if plainUrl}
  {#if lowResUrl && fadeDoneUrl !== plainUrl && !plainErrored}
    <img
      src={lowResUrl}
      alt=""
      aria-hidden="true"
      referrerpolicy="no-referrer"
      decoding="sync"
      draggable="false"
      class={`${imgClass} automix-lowres-img`}
      style={imgStyle}
      data-automix-lowres
    />
  {/if}
  <img
    bind:this={plainImgEl}
    src={plainUrl}
    {alt}
    referrerpolicy="no-referrer"
    decoding={dissolveActive ? 'sync' : 'async'}
    draggable="false"
    class={`${imgClass} automix-plain-img`}
    style={imgStyle}
    style:opacity={!lowResUrl || plainLoaded ? 1 : 0}
    style:transition={lowResUrl && !isInstant && !reduced ? 'opacity 220ms ease-out' : 'none'}
    data-automix-plain
    data-loaded={plainLoaded ? 'true' : undefined}
    data-instant={isInstant ? 'true' : undefined}
    onload={() => {
      loadedPlainUrl = plainUrl;
      erroredPlainUrl = null;
      if (reduced || !lowResUrl) fadeDoneUrl = plainUrl;
    }}
    onerror={() => {
      erroredPlainUrl = plainUrl;
    }}
    ontransitionend={(event) => {
      if (event.propertyName === 'opacity' && loadedPlainUrl === plainUrl) {
        fadeDoneUrl = plainUrl;
      }
    }}
  />
{/if}

{#if dissolveActive && outgoingSizedUrl && incomingSizedUrl}
  <img
    src={outgoingSizedUrl}
    alt=""
    referrerpolicy="no-referrer"
    decoding="sync"
    draggable="false"
    class="automix-cover-layer"
    data-automix-outgoing
  />
  {#if !reduced && incomingImgReady && canvasSupported}
    <canvas
      bind:this={canvasEl}
      class="automix-reveal-canvas"
      data-automix-reveal="mottled"
      style={revealStyle}
      aria-label={alt || undefined}
    ></canvas>
  {:else}
    <img
      src={incomingSizedUrl}
      {alt}
      referrerpolicy="no-referrer"
      decoding="async"
      draggable="false"
      class="automix-reveal-img"
      data-automix-reveal="alpha"
      style:opacity={eased}
      style:filter={blurPx > 0.1 ? `blur(${blurPx.toFixed(2)}px)` : undefined}
      style:transform={blurPx > 0.1 ? `scale(${(1 + blurPx * 0.004).toFixed(4)})` : undefined}
    />
  {/if}
{/if}
