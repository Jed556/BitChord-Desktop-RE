<script lang="ts">
  import { onDestroy, onMount, untrack } from 'svelte';
  import { Music2 } from 'lucide-svelte';
  import Transport from '@/components/icons/Transport.svelte';
  import AutoMixCover from '@/components/music/AutoMixCover.svelte';
  import ExplicitBadge from '@/components/music/ExplicitBadge.svelte';
  import FavoriteButton from '@/components/music/FavoriteButton.svelte';
  import DislikeButton from '@/components/music/DislikeButton.svelte';
  import TrackMenu from '@/components/music/TrackMenu.svelte';
  import PlayerArtworkSurface from '@/components/music/PlayerArtworkSurface.svelte';
  import { albumHref } from '@/components/music/links';
  import { artworkAtPixels, sizedArtwork } from '@/lib/artwork';
  import { getPlayhead, usePlayer } from '@/state/player';
  import { useUi } from '@/state/ui';
  import { useHasVideo } from '@/state/video';
  import { BACK_RESTARTS_AFTER_SEC } from '@/playback/queue/timeline';
  import { useAutoMixVisual } from '@/playback/automix/visualFeed';
  import Credits from '@/shell/Credits.svelte';
  import PageLink from '@/shell/PageLink.svelte';
  import { pageLink } from '@/shell/pageLink';
  import LyricsPanel from '@/shell/LyricsPanel.svelte';
  import MeshBackdrop from '@/shell/MeshBackdrop.svelte';
  import SpotifyCanvasBackdrop from '@/shell/SpotifyCanvasBackdrop.svelte';
  import NerdStats from '@/shell/NerdStats.svelte';
  import { albumPageFor } from '@/shell/nowPlayingLinks';
  import UpNext from '@/shell/UpNext.svelte';
  import ExpandedPlayerControls from '@/shell/ExpandedPlayerControls.svelte';
  import VideoQuality from '@/shell/VideoQuality.svelte';
  import DesktopPlayerActions, { type PlayerPane } from './DesktopPlayerActions.svelte';
  import PlayerPaneTransition from './PlayerPaneTransition.svelte';
  import AudioOutputDialog from './AudioOutputDialog.svelte';
  import AudioPipelineDialog from './AudioPipelineDialog.svelte';
  import CurrentLyricStrip from './CurrentLyricStrip.svelte';
  import StreamQualityLabel from './StreamQualityLabel.svelte';
  import PlayerOverlay from './PlayerOverlay.svelte';
  import PlayerDragHandle from './PlayerDragHandle.svelte';
  import { playerDrag } from './playerDrag';
  import ListenTogetherPage from '@/pages/ListenTogetherPage.svelte';
  import { useDesktopPreferences } from './preferences';
  import { readableStore } from '@/lib/reactivity.svelte';
  import { useReducedMotion } from '@/data/spotify/canvas';
  import { useSpotifyCanvas } from '@/data/canvas/useCanvas';
  import { playerTint } from '@/lib/meshPalette';
  import { route, navigate } from '@/routes';
  import { tooltipManager } from '@/tooltip/tooltipManager';
  import {
    cancelArtworkFlight,
    dragArtwork,
    flyArtworkClose,
    flyArtworkOpen,
    settleArtworkDrag,
  } from './artworkFlight';
  import {
    ARTWORK_DRAG_DAMPING,
    ARTWORK_RUBBERBAND_DAMPING,
    ARTWORK_SLIDE_MS,
    CANCEL_SLIDE_MS,
    SONG_INFO_SLIDE_MS,
    SWIPE_THRESHOLD_PX,
    queueEntryToSlideItem,
    resolveSlideDirection,
    trackSlideNeighbor,
    type TrackSlideItem,
  } from './trackSlideTransition';
  import './desktop.css';

  const preferencesStore = readableStore(useDesktopPreferences);
  const playerStore = readableStore(usePlayer);
  const osReduced = useReducedMotion();

  const p = $derived($preferencesStore.values);
  const reduced = $derived(Boolean(p.reduceAnimation || osReduced.current));

  const nowPlaying = $derived($playerStore.nowPlaying);
  const index = $derived($playerStore.index);
  const queue = $derived($playerStore.queue);
  const entry = $derived(queue[index]);
  const playing = $derived(
    $playerStore.status === 'playing' || $playerStore.status === 'buffering',
  );
  const track = $derived(entry?.track && entry.track.videoId === nowPlaying?.videoId ? entry.track : null);
  const volume = $derived($playerStore.volume);
  const muted = $derived($playerStore.muted);
  const level = $derived(muted ? 0 : volume);

  let pane = $state<PlayerPane>('main');
  let overlay = $state<'output' | 'party' | 'pipeline' | null>(null);

  const switchingVersion = $derived($playerStore.switchingVersion);
  const targetVideoId = $derived(
    switchingVersion?.musicVideo ? switchingVersion.videoId : nowPlaying?.videoId,
  );
  const hasVideoQuery = useHasVideo(() => targetVideoId);
  const video = $derived(
    switchingVersion?.musicVideo === false && switchingVersion.fading
      ? false
      : hasVideoQuery.current,
  );

  let isClosing = $state(false);
  let collapseBtn = $state<HTMLButtonElement | null>(null);
  let playerModalEl = $state<HTMLDivElement | null>(null);

  // Close player helper
  const closePlayer = async (destination?: string) => {
    if (isClosing) return;
    isClosing = true;
    tooltipManager.hide(true);
    const finish = () => {
      useUi.getState().setFullScreen(false);
      if (destination) navigate(destination);
    };
    if (reduced || !playerModalEl) {
      finish();
    } else {
      await flyArtworkClose(playerModalEl, { artworkUrl, video, reduced }, finish);
    }
  };

  function handleDrag(distance: number) {
    tooltipManager.hide(true);
    if (playerModalEl) dragArtwork(playerModalEl, distance, { artworkUrl, video, reduced });
  }

  function releaseDrag(dismiss: boolean) {
    if (dismiss) closePlayer();
    else if (playerModalEl) void settleArtworkDrag(playerModalEl, { reduced });
  }

  function handleKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.stopPropagation();
      if (overlay) overlay = null;
      else if (pane !== 'main') pane = 'main';
      else closePlayer();
    }
  }

  // Initial focus and entrance animation
  onMount(() => {
    const opener = document.activeElement as HTMLElement | null;
    tooltipManager.focusWithoutTooltip(collapseBtn);

    if (playerModalEl) {
      void flyArtworkOpen(playerModalEl, { artworkUrl, video, reduced });
    }

    return () => {
      cancelArtworkFlight();
      tooltipManager.focusWithoutTooltip(opener);
    };
  });

  // Track initial path to close player if navigation occurs
  let openedPath = location.hash;
  $effect(() => {
    if ($route.path && location.hash !== openedPath) {
      void closePlayer();
    }
    if (!nowPlaying) {
      useUi.getState().setFullScreen(false);
    }
  });

  const videoId = $derived(nowPlaying?.videoId ?? '');
  const slideKey = $derived(entry?.entryId ?? videoId);
  const title = $derived(nowPlaying?.title ?? '');
  const artist = $derived(nowPlaying?.artist ?? '');
  const artworkUrl = $derived(
    switchingVersion?.fading && switchingVersion.musicVideo === false && switchingVersion.thumbnail
      ? sizedArtwork(switchingVersion.thumbnail, 540, 1)
      : nowPlaying?.artworkUrl
        ? sizedArtwork(nowPlaying.artworkUrl, 540, 1)
        : null,
  );
  const album = $derived(track?.album ?? null);
  const source = $derived(entry?.source?.title);

  const backgroundCanvas = useSpotifyCanvas(
    () => title,
    () => artist,
    () => track?.album?.name,
    () => videoId,
    () => nowPlaying?.durationSec,
    { enabled: () => !video },
  );
  const activeSpotifyCanvas = $derived(
    !video && backgroundCanvas.current ? backgroundCanvas.current : null,
  );
  let readyCanvasUrl = $state<string | null>(null);
  const spotifyCanvasReady = $derived(
    Boolean(activeSpotifyCanvas && readyCanvasUrl === activeSpotifyCanvas.url),
  );
  let artworkTint = $state('#ffffff');
  $effect(() => {
    const url = artworkUrl;
    if (!url) {
      artworkTint = '#ffffff';
      return;
    }
    let cancelled = false;
    void playerTint(url)
      .then((tint) => {
        if (!cancelled) artworkTint = tint;
      })
      .catch(() => {
        if (!cancelled) artworkTint = '#ffffff';
      });
    return () => {
      cancelled = true;
    };
  });
  const effectiveTint = $derived(
    spotifyCanvasReady || p.disableBlendEffects ? '#ffffff' : artworkTint,
  );

  const lastTransition = $derived($playerStore.lastTransition);
  const currentItem = $derived<TrackSlideItem>({
    key: slideKey,
    videoId,
    title,
    artist,
    explicit: Boolean(track?.explicit),
    album: album ?? null,
    artists: track?.artists ?? [],
    artworkUrl,
  });

  let outgoingItem = $state<TrackSlideItem | null>(null);
  let slideDirection = $state<-1 | 0 | 1>(0);
  let slideSeq = $state(0);
  let dragMode = $state<'idle' | 'dragging' | 'settling' | 'cancelling'>('idle');
  let dragInfoX = $state(0);
  let dragArtX = $state(0);
  let dragNeighbor = $state<TrackSlideItem | null>(null);
  let dragSide = $state<-1 | 0 | 1>(0);
  let automixDissolveActive = $state(false);
  let artTrackEl = $state<HTMLDivElement | null>(null);
  let infoViewportEl = $state<HTMLDivElement | null>(null);

  let prevSlideKey: string | null = untrack(() => (nowPlaying ? slideKey : null));
  let prevIndex: number = untrack(() => index);
  let prevItem: TrackSlideItem | null = untrack(() => (nowPlaying ? currentItem : null));
  let seenTransitionSeq: number = untrack(() => lastTransition.seq);
  let committedTargetKey: string | null = null;
  let dragNextNeighbor: TrackSlideItem | null = null;
  let dragPrevNeighbor: TrackSlideItem | null = null;
  let dragCanPrev = false;
  let slideTimer: ReturnType<typeof setTimeout> | null = null;
  let settleTimer: ReturnType<typeof setTimeout> | null = null;

  function clearSlideTimer() {
    if (slideTimer) {
      clearTimeout(slideTimer);
      slideTimer = null;
    }
  }

  function resetDragState() {
    if (settleTimer) {
      clearTimeout(settleTimer);
      settleTimer = null;
    }
    dragMode = 'idle';
    dragInfoX = 0;
    dragArtX = 0;
    dragNeighbor = null;
    dragSide = 0;
  }

  onDestroy(() => {
    clearSlideTimer();
    resetDragState();
  });

  $effect(() => {
    const activeNow = Boolean(nowPlaying);
    const nextKey = activeNow ? slideKey : null;
    const nextIndex = index;
    const nextItem = activeNow ? currentItem : null;
    const transition = lastTransition;

    if (!activeNow || !nextKey || !nextItem) {
      clearSlideTimer();
      resetDragState();
      committedTargetKey = null;
      outgoingItem = null;
      slideDirection = 0;
      prevSlideKey = null;
      prevItem = null;
      prevIndex = nextIndex;
      seenTransitionSeq = transition.seq;
      return;
    }

    if (nextKey !== prevSlideKey) {
      if (committedTargetKey && committedTargetKey === nextKey) {
        committedTargetKey = null;
        clearSlideTimer();
        outgoingItem = null;
        slideDirection = 0;
      } else {
        committedTargetKey = null;
        resetDragState();
        const transitionChanged = transition.seq !== seenTransitionSeq;
        const visualState = useAutoMixVisual.getState().state;
        const matchesVisualPair = Boolean(
          visualState &&
            (visualState.phase === 'mixing' || visualState.phase === 'completed') &&
            prevSlideKey &&
            (visualState.outgoing.entryId === prevSlideKey ||
              visualState.outgoing.videoId === prevItem?.videoId) &&
            (visualState.incoming.entryId === nextKey ||
              visualState.incoming.videoId === nextItem.videoId),
        );
        const dir = resolveSlideDirection({
          prevKey: prevSlideKey,
          nextKey,
          prevIndex,
          nextIndex,
          transitionKind: transition.kind,
          transitionChanged,
          isAutoMixPair: transition.kind === 'automix' || matchesVisualPair,
        });

        clearSlideTimer();
        if (dir !== 0 && !reduced && prevItem) {
          outgoingItem = prevItem;
          slideDirection = dir;
          slideSeq++;
          slideTimer = setTimeout(() => {
            slideTimer = null;
            outgoingItem = null;
            slideDirection = 0;
          }, ARTWORK_SLIDE_MS + 30);
        } else {
          outgoingItem = null;
          slideDirection = 0;
        }
      }
      prevSlideKey = nextKey;
      prevIndex = nextIndex;
      prevItem = nextItem;
      seenTransitionSeq = transition.seq;
    } else {
      prevItem = nextItem;
      seenTransitionSeq = transition.seq;
    }
  });

  function startHorizontalSwipe(target: Element | null): boolean {
    if (reduced || pane !== 'main' || overlay || isClosing || dragMode !== 'idle') return false;
    if (!target?.closest('[data-player-swipe-skip]')) return false;
    clearSlideTimer();
    outgoingItem = null;
    slideDirection = 0;

    const st = usePlayer.getState();
    dragCanPrev = (getPlayhead()?.sec ?? 0) <= BACK_RESTARTS_AFTER_SEC;
    const nextEntry = trackSlideNeighbor(st.queue, st.index, st.repeat, true, true);
    const prevEntry = trackSlideNeighbor(st.queue, st.index, st.repeat, false, dragCanPrev);
    dragNextNeighbor = nextEntry ? queueEntryToSlideItem(nextEntry) : null;
    dragPrevNeighbor = prevEntry ? queueEntryToSlideItem(prevEntry) : null;
    return true;
  }

  function moveHorizontalSwipe(deltaX: number) {
    if (reduced) return;
    const side: -1 | 1 = deltaX < 0 ? 1 : -1;
    const neighbor = side === 1 ? dragNextNeighbor : dragPrevNeighbor;
    const infoWidth = Math.max(120, infoViewportEl?.clientWidth || 320);
    const artWidth = Math.max(160, artTrackEl?.clientWidth || 360);
    dragMode = 'dragging';

    if (neighbor) {
      dragSide = side;
      dragNeighbor = neighbor;
      dragInfoX = Math.max(-1, Math.min(1, deltaX / infoWidth));
      dragArtX = Math.max(-1, Math.min(1, (deltaX * ARTWORK_DRAG_DAMPING) / artWidth));
    } else {
      dragSide = 0;
      dragNeighbor = null;
      dragInfoX = 0;
      dragArtX = Math.max(
        -0.25,
        Math.min(0.25, (deltaX * ARTWORK_RUBBERBAND_DAMPING) / artWidth),
      );
    }
  }

  function releaseHorizontalSwipe(deltaX: number, cancelled: boolean) {
    if (dragMode !== 'dragging') return;
    const cancelSwipe = () => {
      dragMode = 'cancelling';
      dragInfoX = 0;
      dragArtX = 0;
      if (settleTimer) clearTimeout(settleTimer);
      settleTimer = setTimeout(() => {
        resetDragState();
      }, CANCEL_SLIDE_MS);
    };

    if (cancelled) {
      cancelSwipe();
      return;
    }

    if (deltaX <= -SWIPE_THRESHOLD_PX && dragNextNeighbor) {
      const targetKey = dragNextNeighbor.key;
      dragMode = 'settling';
      dragSide = 1;
      dragNeighbor = dragNextNeighbor;
      dragInfoX = -1;
      dragArtX = -1;
      committedTargetKey = targetKey;
      if (settleTimer) clearTimeout(settleTimer);
      settleTimer = setTimeout(() => {
        resetDragState();
        usePlayer.getState().next();
      }, SONG_INFO_SLIDE_MS);
      return;
    }

    if (deltaX >= SWIPE_THRESHOLD_PX) {
      const canStillGoPrev = (getPlayhead()?.sec ?? 0) <= BACK_RESTARTS_AFTER_SEC;
      if (dragPrevNeighbor && canStillGoPrev) {
        const targetKey = dragPrevNeighbor.key;
        dragMode = 'settling';
        dragSide = -1;
        dragNeighbor = dragPrevNeighbor;
        dragInfoX = 1;
        dragArtX = 1;
        committedTargetKey = targetKey;
        if (settleTimer) clearTimeout(settleTimer);
        settleTimer = setTimeout(() => {
          resetDragState();
          usePlayer.getState().previous();
        }, SONG_INFO_SLIDE_MS);
      } else {
        cancelSwipe();
        usePlayer.getState().previous();
      }
      return;
    }

    cancelSwipe();
  }

  const hasProgrammaticSlide = $derived(!reduced && Boolean(outgoingItem && slideDirection !== 0));
  const hasInteractiveSlide = $derived(
    !reduced &&
      dragMode !== 'idle' &&
      (dragMode !== 'dragging' || Math.abs(dragArtX) > 0.001 || Math.abs(dragInfoX) > 0.001),
  );
  const artMaskActive = $derived(hasProgrammaticSlide || hasInteractiveSlide);
  const infoMaskActive = $derived(hasProgrammaticSlide || hasInteractiveSlide);
</script>

{#if nowPlaying}
  <div
    bind:this={playerModalEl}
    class="desktop-now-playing fixed inset-0 z-[calc(var(--z-contextual-menus)-2)] isolate overflow-hidden text-primary"
    style:--player-tint={effectiveTint}
    data-full-screen
    data-tooltip-disabled={isClosing ? 'true' : undefined}
    role="dialog"
    aria-modal="true"
    aria-label="Now Playing"
    tabindex="-1"
    onkeydown={handleKeyDown}
    use:playerDrag={{
      disabled: Boolean(overlay) || isClosing,
      ondrag: handleDrag,
      onrelease: releaseDrag,
      onhorizontalstart: startHorizontalSwipe,
      onhorizontaldrag: moveHorizontalSwipe,
      onhorizontalrelease: releaseHorizontalSwipe,
    }}
  >
    <!-- Fluid Mesh Backdrop -->
    {#if p.playerTheme === 'simple'}
      <div
        class="desktop-simple-backdrop"
        aria-hidden="true"
        style:background-image={artworkUrl
          ? `url(${JSON.stringify(artworkAtPixels(artworkUrl, 120))})`
          : undefined}
      ></div>
    {:else}<MeshBackdrop
        {artworkUrl}
        playing={playing && !spotifyCanvasReady}
        hidden={spotifyCanvasReady || Boolean(overlay)}
      />{/if}

    <!-- Optional full bleed artwork behind backdrop -->
    {#if p.fullBleedArtwork && p.playerTheme !== 'simple' && artworkUrl}
      <img src={sizedArtwork(artworkUrl, 226, 1, 226)} alt="" class="desktop-full-bleed-art" />
    {/if}

    <!-- Spotify Canvas full-screen background (fades in when fetched and ready) -->
    {#if activeSpotifyCanvas}
      {#key activeSpotifyCanvas.url}
        {@const canvasUrl = activeSpotifyCanvas.url}
        <SpotifyCanvasBackdrop
          url={canvasUrl}
          playing={playing && !overlay}
          {reduced}
          dimmed={pane !== 'main'}
          onReadyChange={(ready) => {
            if (ready) readyCanvasUrl = canvasUrl;
            else if (readyCanvasUrl === canvasUrl) readyCanvasUrl = null;
          }}
        />
      {/key}
    {/if}

    <div class="pointer-events-none absolute inset-0 -z-1 bg-black/10"></div>

    <PlayerDragHandle
      bind:button={collapseBtn}
      disabled={Boolean(overlay) || isClosing}
      ondrag={handleDrag}
      onrelease={releaseDrag}
      onclose={closePlayer}
    />

    <!-- Two-column landscape player layout -->
    <div class="desktop-now-layout">
      <!-- Left column: Artwork stage and action capsule -->
      <div class="desktop-now-left">
        <div class="desktop-art-stage" data-player-swipe-skip>
          <div class="desktop-art-viewport">
            <div
              bind:this={artTrackEl}
              class="desktop-art-track"
              data-sliding={artMaskActive ? 'true' : undefined}
              data-dragging={dragMode === 'dragging' ? 'true' : undefined}
            >
              {#if !reduced && outgoingItem && slideDirection !== 0}
                {#key slideSeq}
                  <div
                    class="desktop-art-slide is-outgoing"
                    class:is-next={slideDirection === 1}
                    class:is-prev={slideDirection === -1}
                    aria-hidden="true"
                  >
                    <div
                      class="desktop-now-art is-transition-layer"
                      style:transform="scale({playing ? 1 : 0.88})"
                    >
                      {#if outgoingItem.artworkUrl}
                        <img
                          src={outgoingItem.artworkUrl}
                          alt=""
                          referrerpolicy="no-referrer"
                          decoding="async"
                          draggable="false"
                          style="border-radius: 10px;"
                        />
                      {:else}
                        <div class="desktop-now-art-placeholder">
                          <Music2 size={64} />
                        </div>
                      {/if}
                    </div>
                  </div>
                {/key}
              {/if}

              {#if !reduced && dragMode !== 'idle' && dragNeighbor && dragSide !== 0}
                <div
                  class="desktop-art-slide is-drag-layer"
                  aria-hidden="true"
                  style:--slide-x={dragSide + dragArtX}
                >
                  <div
                    class="desktop-now-art is-transition-layer"
                    style:transform="scale({playing ? 1 : 0.88})"
                  >
                    {#if dragNeighbor.artworkUrl}
                      <img
                        src={dragNeighbor.artworkUrl}
                        alt=""
                        referrerpolicy="no-referrer"
                        decoding="async"
                        draggable="false"
                        style="border-radius: 10px;"
                      />
                    {:else}
                      <div class="desktop-now-art-placeholder">
                        <Music2 size={64} />
                      </div>
                    {/if}
                  </div>
                </div>
              {/if}

              {#key slideSeq}
                <div
                  class="desktop-art-slide is-current"
                  class:is-anim-in={!reduced && Boolean(outgoingItem && slideDirection !== 0)}
                  class:is-next={!reduced && slideDirection === 1}
                  class:is-prev={!reduced && slideDirection === -1}
                  class:is-drag-layer={!reduced && dragMode !== 'idle'}
                  style:--slide-x={!reduced && dragMode !== 'idle' ? dragArtX : undefined}
                >
                  <div
                    data-player-artwork="expanded"
                    class="desktop-now-art{video ? ' is-video' : ''}"
                    style:transform="scale({playing ? 1 : 0.88})"
                    style:transition={reduced
                      ? 'none'
                      : 'transform 400ms cubic-bezier(0.16, 1, 0.3, 1), aspect-ratio 500ms cubic-bezier(0.16, 1, 0.3, 1), width 500ms cubic-bezier(0.16, 1, 0.3, 1), max-width 500ms cubic-bezier(0.16, 1, 0.3, 1)'}
                  >
                    {#if artworkUrl}
                      <AutoMixCover
                        entryId={entry?.entryId ?? null}
                        {videoId}
                        {artworkUrl}
                        alt={`${title} artwork`}
                        pixelSize={540}
                        blur={!reduced}
                        {reduced}
                        imgStyle="border-radius: 10px;"
                        onDissolveActiveChange={(active) => (automixDissolveActive = active)}
                      />
                    {:else}
                      <div class="desktop-now-art-placeholder">
                        <Music2 size={64} />
                      </div>
                    {/if}

                    <div
                      class="pointer-events-none absolute inset-0 rounded-[inherit] transition-opacity duration-200 {automixDissolveActive &&
                      !video
                        ? 'opacity-0'
                        : ''}"
                    >
                      <PlayerArtworkSurface priority={1} />
                    </div>
                  </div>
                </div>
              {/key}
            </div>
            {#if video}
              <div class="desktop-video-quality">
                <VideoQuality placement="below-center" />
              </div>
            {/if}
          </div>
        </div>

        <DesktopPlayerActions
          {pane}
          {reduced}
          onPane={(next) => (pane = next)}
          onOutput={() => (overlay = 'output')}
          onParty={() => (overlay = 'party')}
        />
      </div>

      <!-- Right column: Main Controls / Lyrics / UpNext pane -->
      <div class="desktop-now-right">
        <PlayerPaneTransition {pane} {reduced}>
          {#snippet children(displayedPane)}
            {#if displayedPane === 'main'}
              <section class="desktop-now-pane is-main" data-player-pane="main" aria-label="Player">
                <div class="desktop-now-controls">
                  <div class="desktop-playing-from">
                    {source ? `Playing from ${source}` : 'Now Playing'}
                  </div>

                  <div class="desktop-track-heading">
                    <div
                      bind:this={infoViewportEl}
                      class="desktop-track-info-viewport"
                      data-sliding={infoMaskActive ? 'true' : undefined}
                      data-dragging={dragMode === 'dragging' ? 'true' : undefined}
                    >
                      {#if !reduced && outgoingItem && slideDirection !== 0}
                        {#key slideSeq}
                          <div
                            class="desktop-track-info-slide is-outgoing"
                            class:is-next={slideDirection === 1}
                            class:is-prev={slideDirection === -1}
                            aria-hidden="true"
                          >
                            <div class="flex items-center gap-1">
                              <span class="desktop-now-title">{outgoingItem.title}</span>
                              {#if outgoingItem.explicit}
                                <ExplicitBadge size={14} />
                              {/if}
                            </div>
                            <div class="desktop-now-artist">
                              {outgoingItem.artist}
                            </div>
                          </div>
                        {/key}
                      {/if}

                      {#if !reduced && dragMode !== 'idle' && dragNeighbor && dragSide !== 0}
                        <div
                          class="desktop-track-info-slide is-drag-layer"
                          aria-hidden="true"
                          style:--slide-x={dragSide + dragInfoX}
                        >
                          <div class="flex items-center gap-1">
                            <span class="desktop-now-title">{dragNeighbor.title}</span>
                            {#if dragNeighbor.explicit}
                              <ExplicitBadge size={14} />
                            {/if}
                          </div>
                          <div class="desktop-now-artist">
                            {dragNeighbor.artist}
                          </div>
                        </div>
                      {/if}

                      {#key slideKey}
                        <div
                          class="desktop-track-info-slide is-current"
                          class:is-anim-in={!reduced && Boolean(outgoingItem && slideDirection !== 0)}
                          class:is-next={!reduced && slideDirection === 1}
                          class:is-prev={!reduced && slideDirection === -1}
                          class:is-drag-layer={!reduced && dragMode !== 'idle'}
                          style:--slide-x={!reduced && dragMode !== 'idle' ? dragInfoX : undefined}
                        >
                          <div class="flex items-center gap-1">
                            <PageLink
                              onNavigate={closePlayer}
                              class="desktop-now-title {pageLink}"
                              href={albumHref(album?.id ?? null)}
                              resolve={() =>
                                albumPageFor(
                                  videoId,
                                  album,
                                  [title, artist].filter(Boolean).join(' '),
                                )}
                            >
                              {title}
                            </PageLink>
                            {#if track?.explicit}
                              <ExplicitBadge size={14} />
                            {/if}
                          </div>
                          <div class="desktop-now-artist">
                            {#if artist}
                              <Credits
                                onNavigate={closePlayer}
                                {videoId}
                                line={artist}
                                artists={track?.artists ?? []}
                                class={pageLink}
                              />
                            {/if}
                          </div>
                        </div>
                      {/key}
                    </div>

                    <FavoriteButton
                      {videoId}
                      class="desktop-round-action"
                      size={19}
                      shape="heart"
                    />
                    <DislikeButton {videoId} class="desktop-round-action" size={18} />
                    {#if track}
                      <TrackMenu {track} class="desktop-round-action" />
                    {/if}
                  </div>

                  <!-- Real-time sweeping word-by-word lyric preview -->
                  <CurrentLyricStrip paused={Boolean(overlay)} onOpen={() => (pane = 'lyrics')} />

                  <!-- Expanded Scrubber & Transport -->
                  <ExpandedPlayerControls threeButton={true} active={!overlay}>
                    {#snippet quality()}
                      <StreamQualityLabel
                        playing={playing && !overlay}
                        onClick={() => (overlay = 'pipeline')}
                      />
                    {/snippet}
                  </ExpandedPlayerControls>

                  <!-- Expanded Volume slider with mute and 100% controls -->
                  <div class="desktop-expanded-volume">
                    <button
                      type="button"
                      aria-label={muted ? 'Unmute' : 'Mute'}
                      title={muted ? 'Unmute' : 'Mute'}
                      aria-pressed={muted}
                      onclick={() => usePlayer.getState().toggleMute()}
                    >
                      <Transport name="VolumeIcon" {level} size={16} />
                    </button>
                    <input
                      type="range"
                      aria-label="Volume"
                      title="Volume"
                      min="0"
                      max="1"
                      step="0.01"
                      value={level}
                      style="--fill: {level * 100}%;"
                      oninput={(e) => usePlayer.getState().setVolume(Number(e.currentTarget.value))}
                    />
                    <button
                      type="button"
                      aria-label="Set volume to 100%"
                      title="Set volume to 100%"
                      onclick={() => usePlayer.getState().setVolume(1)}
                    >
                      <Transport name="VolumeIcon" level={1} size={18} />
                    </button>
                  </div>
                </div>
              </section>
            {:else if displayedPane === 'lyrics'}
              <section
                class="desktop-now-pane is-panel"
                data-player-pane="lyrics"
                aria-label="Lyrics"
              >
                <LyricsPanel variant="full" paused={Boolean(overlay)} />
              </section>
            {:else}
              <section
                class="desktop-now-pane is-panel"
                data-player-pane="queue"
                aria-label="Queue"
              >
                <UpNext variant="desktop" />
              </section>
            {/if}
          {/snippet}
        </PlayerPaneTransition>
      </div>
    </div>

    <!-- Bottom right corner controls -->
    {#if pane === 'main'}
      <div class="desktop-corner-stats">
        <NerdStats onOpenPipeline={() => (overlay = 'pipeline')} align="right" />
      </div>
    {/if}

    <!-- Overlays -->
    {#if overlay === 'output'}
      <AudioOutputDialog
        onClose={() => (overlay = null)}
        onOpenPipeline={() => (overlay = 'pipeline')}
      />
    {/if}
    {#if overlay === 'pipeline'}
      <AudioPipelineDialog onClose={() => (overlay = null)} />
    {/if}
    {#if overlay === 'party'}
      <PlayerOverlay title="Listen Together" onClose={() => (overlay = null)}>
        <ListenTogetherPage />
      </PlayerOverlay>
    {/if}
  </div>
{/if}
