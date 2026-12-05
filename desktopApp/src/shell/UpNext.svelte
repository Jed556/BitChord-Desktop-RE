<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import { get } from 'svelte/store';
  import { createVirtualizer } from '@tanstack/svelte-virtual';
  import { Infinity as InfinityIcon, X } from 'lucide-svelte';
  import Artwork from '@/components/music/Artwork.svelte';
  import TrackMenu from '@/components/music/TrackMenu.svelte';
  import { openRowTrackMenu } from '@/components/music/trackMenuContext';
  import { formatDuration } from '@/components/music/links';
  import { autoplaySectionStart, type QueueEntry } from '@/playback/queue/timeline';
  import { usePlayer } from '@/state/player';
  import { useDesktopPreferences } from '@/desktop/preferences';
  import { readableStore } from '@/lib/reactivity.svelte';
  import { scrollFade } from '@/desktop/useScrollFade';

  let {
    variant = 'drawer',
  }: {
    variant?: 'drawer' | 'desktop';
  } = $props();

  const playerStore = readableStore(usePlayer);
  const preferencesStore = readableStore(useDesktopPreferences);

  const desktop = $derived(variant === 'desktop');
  const showQueueHistory = $derived($preferencesStore.values.showQueueHistory);
  const queue = $derived($playerStore.queue);
  const index = $derived($playerStore.index);
  const autoplay = $derived($playerStore.autoplay);
  const repeat = $derived($playerStore.repeat);

  let dragFrom = $state<number | null>(null);
  let dragOverIndex = $state<number | null>(null);
  let dragOverPos = $state<'before' | 'after' | null>(null);
  let dragPreview = $state<{
    entry: QueueEntry;
    width: number;
    height: number;
    left: number;
    top: number;
  } | null>(null);
  let scrollEl = $state<HTMLDivElement | null>(null);

  const autoplayAt = $derived(
    autoplaySectionStart(
      queue.map((e) => e.tier),
      index,
    ),
  );
  const historyStart = $derived(Math.max(0, index - 25));
  const history = $derived(
    showQueueHistory && index > 0
      ? queue
          .slice(historyStart, index)
          .map((entry, offset) => ({ entry, at: historyStart + offset }))
      : [],
  );
  const upcoming = $derived(
    queue.map((entry, at) => ({ entry, at })).filter(({ at }) => at > index),
  );
  const beforeAutoplay = $derived(upcoming.filter(({ at }) => at < autoplayAt));
  const afterAutoplay = $derived(upcoming.filter(({ at }) => at >= autoplayAt));
  const showNowPlaying = $derived((desktop || history.length > 0) && Boolean(queue[index]));
  const showContent = $derived(upcoming.length > 0 || showNowPlaying || history.length > 0);
  const rowCount = $derived(history.length + (showNowPlaying ? 1 : 0) + upcoming.length);
  const virtual = $derived(rowCount > 30);

  type QueueRowSection = 'history' | 'now-playing' | 'up-next' | 'autoplay';
  type QueueItem =
    | { kind: 'heading'; key: string; label: string; secondary: boolean; height: number }
    | { kind: 'autoplay-header'; key: string; height: number }
    | {
        kind: 'row';
        key: string;
        section: QueueRowSection;
        entry: QueueEntry;
        at: number;
        height: number;
      };

  const flatItems = $derived.by<QueueItem[]>(() => {
    const list: QueueItem[] = [];
    if (history.length > 0) {
      list.push({
        kind: 'heading',
        key: 'heading-history',
        label: 'Previously Played',
        secondary: true,
        height: 44,
      });
      for (const { entry, at } of history) {
        list.push({
          kind: 'row',
          key: `row-${entry.entryId}`,
          section: 'history',
          entry,
          at,
          height: 55,
        });
      }
    }
    if (showNowPlaying) {
      const curEntry = queue[index]!;
      list.push({
        kind: 'heading',
        key: 'heading-now-playing',
        label: 'Now Playing',
        secondary: true,
        height: 44,
      });
      list.push({
        kind: 'row',
        key: `row-${curEntry.entryId}`,
        section: 'now-playing',
        entry: curEntry,
        at: index,
        height: 55,
      });
      if (upcoming.length > 0) {
        list.push({
          kind: 'heading',
          key: 'heading-up-next',
          label: 'Up Next',
          secondary: false,
          height: 44,
        });
      }
    }
    for (const { entry, at } of beforeAutoplay) {
      list.push({
        kind: 'row',
        key: `row-${entry.entryId}`,
        section: 'up-next',
        entry,
        at,
        height: 55,
      });
    }
    if (afterAutoplay.length > 0) {
      list.push({
        kind: 'autoplay-header',
        key: 'autoplay-header',
        height: 64,
      });
      for (const { entry, at } of afterAutoplay) {
        list.push({
          kind: 'row',
          key: `row-${entry.entryId}`,
          section: 'autoplay',
          entry,
          at,
          height: 55,
        });
      }
    }
    return list;
  });

  const virtualizer = createVirtualizer<HTMLElement, HTMLElement>({
    count: 0,
    getScrollElement: () => null,
    estimateSize: () => 55,
    overscan: 4,
    initialRect: { width: 400, height: 600 },
  });

  $effect(() => {
    const list = flatItems;
    const enabled = virtual;
    const el = scrollEl;
    untrack(() => {
      const inst = get(virtualizer);
      inst.setOptions({
        count: enabled ? list.length : 0,
        getScrollElement: () => (enabled ? el : null),
        estimateSize: (i) => list[i]?.height ?? 55,
        getItemKey: (i) => list[i]?.key ?? i,
        overscan: 4,
        initialRect: { width: 400, height: 600 },
      });
      inst.measure();
    });
  });

  const virtualItems = $derived(virtual ? $virtualizer.getVirtualItems() : []);

  $effect(() => {
    const el = scrollEl;
    if (!el) return;
    // Wait for the virtual list's spacer to render. Later queue edits should
    // preserve the listener's scroll position until the panel opens again.
    const frame = requestAnimationFrame(() => {
      let offset = 0;
      for (const item of flatItems) {
        if (item.key === 'heading-now-playing') {
          el.scrollTop = offset;
          break;
        }
        offset += item.height;
      }
    });
    return () => cancelAnimationFrame(frame);
  });

  interface PendingDrag {
    at: number;
    entry: QueueEntry;
    startX: number;
    startY: number;
    offsetY: number;
    width: number;
    height: number;
    left: number;
    threshold: number;
  }

  let pendingDrag: PendingDrag | null = null;
  let activePointerId: number | null = null;
  let lastClientY = 0;
  let autoScrollRaf = 0;
  let lastScrollFrame = 0;
  let suppressClickUntil = 0;
  let savedUserSelect = '';
  let savedCursor = '';

  function updateDropTarget(clientY: number) {
    if (!scrollEl || dragFrom === null) return;
    const nodes = Array.from(scrollEl.querySelectorAll<HTMLElement>('[data-queue-drop-index]'));
    const targets = nodes
      .map((el) => ({
        at: Number(el.dataset.queueDropIndex),
        rect: el.getBoundingClientRect(),
      }))
      .filter((item) => Number.isFinite(item.at))
      .sort((a, b) => a.rect.top - b.rect.top);
    if (!targets.length) return;

    const first = targets[0]!;
    const last = targets[targets.length - 1]!;
    if (clientY < first.rect.top) {
      dragOverIndex = first.at;
      dragOverPos = first.at === index ? 'after' : 'before';
      return;
    }
    if (clientY > last.rect.bottom) {
      dragOverIndex = last.at;
      dragOverPos = 'after';
      return;
    }
    for (const target of targets) {
      if (clientY <= target.rect.bottom) {
        if (target.at === index) {
          dragOverIndex = index;
          dragOverPos = 'after';
        } else {
          const midY = target.rect.top + target.rect.height / 2;
          dragOverIndex = target.at;
          dragOverPos = clientY < midY ? 'before' : 'after';
        }
        return;
      }
    }
  }

  function startAutoScroll() {
    if (autoScrollRaf) return;
    lastScrollFrame = performance.now();
    const step = (now: number) => {
      autoScrollRaf = 0;
      if (dragFrom === null || !scrollEl) return;
      const dt = Math.min(1 / 30, Math.max(0, (now - lastScrollFrame) / 1000));
      lastScrollFrame = now;
      const rect = scrollEl.getBoundingClientRect();
      const zone = 44;
      let speed = 0;
      if (lastClientY < rect.top + zone) {
        const ratio = Math.min(1, Math.max(0.15, (rect.top + zone - lastClientY) / zone));
        speed = -360 * ratio;
      } else if (lastClientY > rect.bottom - zone) {
        const ratio = Math.min(1, Math.max(0.15, (lastClientY - (rect.bottom - zone)) / zone));
        speed = 360 * ratio;
      }
      if (speed !== 0) {
        scrollEl.scrollTop += speed * dt;
        updateDropTarget(lastClientY);
      }
      autoScrollRaf = requestAnimationFrame(step);
    };
    autoScrollRaf = requestAnimationFrame(step);
  }

  function stopAutoScroll() {
    if (autoScrollRaf) {
      cancelAnimationFrame(autoScrollRaf);
      autoScrollRaf = 0;
    }
  }

  function stopPointerDrag() {
    window.removeEventListener('pointermove', onWindowPointerMove);
    window.removeEventListener('pointerup', onWindowPointerUp);
    window.removeEventListener('pointercancel', onWindowPointerCancel);
    stopAutoScroll();
    if (dragFrom !== null) {
      document.body.style.userSelect = savedUserSelect;
      document.body.style.cursor = savedCursor;
    }
    pendingDrag = null;
    activePointerId = null;
    dragFrom = null;
    dragOverIndex = null;
    dragOverPos = null;
    dragPreview = null;
  }

  function onWindowPointerMove(e: PointerEvent) {
    if (e.pointerId !== activePointerId || !pendingDrag) return;
    lastClientY = e.clientY;
    if (dragFrom === null) {
      const dist = Math.hypot(e.clientX - pendingDrag.startX, e.clientY - pendingDrag.startY);
      if (dist < pendingDrag.threshold) return;
      dragFrom = pendingDrag.at;
      dragPreview = {
        entry: pendingDrag.entry,
        width: pendingDrag.width,
        height: pendingDrag.height,
        left: pendingDrag.left,
        top: e.clientY - pendingDrag.offsetY,
      };
      savedUserSelect = document.body.style.userSelect;
      savedCursor = document.body.style.cursor;
      document.body.style.userSelect = 'none';
      document.body.style.cursor = 'grabbing';
      startAutoScroll();
    } else if (dragPreview) {
      dragPreview = { ...dragPreview, top: e.clientY - pendingDrag.offsetY };
    }
    e.preventDefault();
    updateDropTarget(e.clientY);
  }

  function onWindowPointerUp(e: PointerEvent) {
    if (e.pointerId !== activePointerId) return;
    if (dragFrom !== null) {
      suppressClickUntil = performance.now() + 250;
      if (dragOverIndex !== null && dragOverPos !== null) {
        let targetIndex: number;
        if (dragOverIndex === index) {
          targetIndex = index + 1;
        } else if (dragFrom < dragOverIndex) {
          targetIndex = dragOverPos === 'before' ? dragOverIndex - 1 : dragOverIndex;
        } else {
          targetIndex = dragOverPos === 'before' ? dragOverIndex : dragOverIndex + 1;
        }
        if (targetIndex > index && targetIndex < queue.length && targetIndex !== dragFrom) {
          usePlayer.getState().move(dragFrom, targetIndex);
        }
      }
    }
    stopPointerDrag();
  }

  function onWindowPointerCancel(e: PointerEvent) {
    if (e.pointerId !== activePointerId) return;
    stopPointerDrag();
  }

  function handleRowPointerDown(
    e: PointerEvent,
    at: number,
    entry: QueueEntry,
    fromHandle = false,
  ) {
    if (e.button !== 0 || !e.isPrimary || activePointerId !== null) return;
    if (!fromHandle && (e.target as Element | null)?.closest('[data-queue-no-drag]')) return;
    const targetEl = e.currentTarget as HTMLElement;
    const rowEl = (targetEl.closest('.queue-row') as HTMLElement | null) ?? targetEl;
    const rect = rowEl.getBoundingClientRect();
    pendingDrag = {
      at,
      entry,
      startX: e.clientX,
      startY: e.clientY,
      offsetY: e.clientY - rect.top,
      width: rect.width,
      height: rect.height,
      left: rect.left,
      threshold: fromHandle ? 3 : 6,
    };
    activePointerId = e.pointerId;
    lastClientY = e.clientY;
    window.addEventListener('pointermove', onWindowPointerMove);
    window.addEventListener('pointerup', onWindowPointerUp);
    window.addEventListener('pointercancel', onWindowPointerCancel);
  }

  onDestroy(stopPointerDrag);

  function handleContextMenu(event: MouseEvent) {
    openRowTrackMenu(event);
  }
</script>

{#if desktop}
  <div class="desktop-queue-header">
    <h3 class="flex-1 type-title-2-emphasized">Queue</h3>
  </div>
{/if}

{#snippet renderQueueItem(item: QueueItem)}
  {#if item.kind === 'heading'}
    <h4
      style:height={`${item.height}px`}
      class={`m-0 flex items-center px-2.5 text-sm font-semibold ${item.secondary ? 'text-secondary' : ''}`}
    >
      {item.label}
    </h4>
  {:else if item.kind === 'autoplay-header'}
    <div style:height={`${item.height}px`} class="flex flex-col justify-end px-2.5 pb-2">
      <h4 class="m-0 mb-0.5 flex items-center gap-1.5 type-callout-emphasized">
        <InfinityIcon size={14} strokeWidth={2.4} /> AutoPlay
      </h4>
      <p class="type-callout text-secondary">Similar music, from YouTube Music’s radio.</p>
    </div>
  {:else}
    {@const entry = item.entry}
    {@const at = item.at}
    {@const isNowPlaying = item.section === 'now-playing'}
    {@const isDraggable = item.section === 'up-next' || item.section === 'autoplay'}
    {@const isDropTarget = isNowPlaying || isDraggable}
    {@const canRemove = item.section === 'history' || item.section === 'up-next'}
    <div
      role="listitem"
      data-queue-drop-index={isDropTarget ? at : undefined}
      style:height={`${item.height}px`}
      class={`queue-row group/row relative grid w-full grid-cols-[40px_minmax(0,1fr)_48px_20px] items-center gap-x-2.5 rounded-row px-2.5 hover:bg-quinary${isDraggable ? ' cursor-grab select-none active:cursor-grabbing' : ''}`}
      class:is-dragging={isDraggable && dragFrom === at}
      class:is-over-top={isDraggable &&
        dragOverIndex === at &&
        dragOverPos === 'before' &&
        dragFrom !== null &&
        dragFrom !== at}
      class:is-over-bottom={isDropTarget &&
        dragOverIndex === at &&
        dragOverPos === 'after' &&
        dragFrom !== null &&
        dragFrom !== at}
      onpointerdown={isDraggable ? (e) => handleRowPointerDown(e, at, entry, false) : undefined}
      ondblclick={() => {
        if (performance.now() < suppressClickUntil) return;
        usePlayer.getState().jumpTo(at);
      }}
      oncontextmenu={handleContextMenu}
    >
      <div class="relative size-10">
        <Artwork url={entry.track.thumbnail} title={entry.track.title} size={40} maxPixels={120} />
        {#if canRemove}
          <button
            data-queue-no-drag
            class="absolute -top-1.5 -left-1.5 hidden size-[22px] place-items-center rounded-full bg-thick-material text-primary shadow-[0_1px_3px_#0004] [backdrop-filter:blur(10px)] group-hover/row:grid"
            aria-label={`Remove ${entry.track.title}`}
            title={`Remove ${entry.track.title}`}
            onclick={(e) => {
              e.stopPropagation();
              usePlayer.getState().removeAt(at);
            }}
          >
            <X size={12} strokeWidth={3} />
          </button>
        {/if}
      </div>
      <button
        class="flex min-w-0 flex-col text-start"
        onclick={() => {
          if (performance.now() < suppressClickUntil) return;
          usePlayer.getState().jumpTo(at);
        }}
        aria-label={`Play ${entry.track.title}`}
      >
        <span class="truncate type-body text-primary">{entry.track.title}</span>
        <span class="truncate type-body text-secondary">
          {entry.track.artists.map((a) => a.name).join(', ')}
        </span>
      </button>
      <div data-queue-no-drag class="relative grid h-full items-center justify-items-end pe-0.5">
        <span
          class="type-body tabular-nums text-secondary text-right group-focus-within/row:invisible group-hover/row:invisible group-has-[[data-open]]/row:invisible"
        >
          {formatDuration(entry.track.durationSec)}
        </span>
        <TrackMenu
          track={entry.track}
          queueIndex={at}
          class="absolute inset-y-0 right-0 my-auto hidden size-7 place-items-center rounded-full text-key group-focus-within/row:grid group-hover/row:grid hover:bg-quinary data-open:grid"
        />
      </div>
      {#if isDraggable}
        <span
          data-queue-drag-handle
          class="grid size-5 cursor-grab touch-none place-items-center text-secondary/70 hover:text-primary active:cursor-grabbing"
          aria-hidden="true"
          onpointerdown={(e) => {
            e.stopPropagation();
            handleRowPointerDown(e, at, entry, true);
          }}
        >
          <svg width="14" height="10" viewBox="0 0 14 10" fill="none">
            <path d="M1 3H13M1 7H13" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
          </svg>
        </span>
      {:else}
        <span aria-hidden="true"></span>
      {/if}
    </div>
  {/if}
{/snippet}

{#if !showContent}
  <div
    class="flex flex-1 flex-col items-center justify-center gap-3 px-6 pb-20 text-center type-callout text-secondary"
  >
    <p class="type-callout-emphasized">Nothing in Up Next</p>
    <p>
      {autoplay && repeat === 'off' && index >= 0
        ? 'AutoPlay is finding similar music.'
        : 'Songs you play next appear here.'}
    </p>
  </div>
{:else}
  <div
    bind:this={scrollEl}
    data-player-drag-ignore
    class={`min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto [scrollbar-width:thin] ${desktop ? 'px-2.5 pb-5' : 'px-2 pb-[120px]'}`}
    use:scrollFade={{ enabled: true, fadeHeight: 28 }}
  >
    {#if virtual}
      <div style:height={`${$virtualizer.getTotalSize()}px`} class="relative" role="list">
        {#each virtualItems as vItem (vItem.key)}
          {@const item = flatItems[vItem.index]}
          {#if item}
            <div class="absolute inset-x-0 top-0" style:transform={`translateY(${vItem.start}px)`}>
              {@render renderQueueItem(item)}
            </div>
          {/if}
        {/each}
      </div>
    {:else}
      <div class="flex flex-col" role="list">
        {#each flatItems as item (item.key)}
          {@render renderQueueItem(item)}
        {/each}
      </div>
    {/if}
  </div>
{/if}

{#if dragPreview}
  <div
    class="queue-row queue-row-floating pointer-events-none fixed z-[10005] grid items-center gap-x-2.5 rounded-row px-2.5"
    style:left={`${dragPreview.left}px`}
    style:top={`${dragPreview.top}px`}
    style:width={`${dragPreview.width}px`}
    style:height={`${dragPreview.height}px`}
    aria-hidden="true"
  >
    <div class="relative size-10">
      <Artwork url={dragPreview.entry.track.thumbnail} title="" size={40} maxPixels={120} />
    </div>
    <div class="flex min-w-0 flex-col text-start">
      <span class="truncate type-body text-primary">{dragPreview.entry.track.title}</span>
      <span class="truncate type-body text-secondary">
        {dragPreview.entry.track.artists.map((a) => a.name).join(', ')}
      </span>
    </div>
    <span class="type-body tabular-nums text-secondary text-right pe-0.5">
      {formatDuration(dragPreview.entry.track.durationSec)}
    </span>
    <span class="grid size-5 place-items-center text-secondary/70">
      <svg width="14" height="10" viewBox="0 0 14 10" fill="none">
        <path d="M1 3H13M1 7H13" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
      </svg>
    </span>
  </div>
{/if}

<style>
  .queue-row {
    display: grid !important;
    width: 100%;
    grid-template-columns: 40px minmax(0, 1fr) 48px 20px;
  }
  .queue-row-floating {
    background: rgba(38, 38, 40, 0.9);
    backdrop-filter: blur(12px);
    -webkit-backdrop-filter: blur(12px);
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.45);
  }
  .queue-row.is-over-top::before {
    content: '';
    position: absolute;
    left: 10px;
    right: 10px;
    top: -1px;
    border-top: 2px solid var(--keyColor, #fa586a);
    z-index: 10;
    pointer-events: none;
  }
  .queue-row.is-over-bottom::after {
    content: '';
    position: absolute;
    left: 10px;
    right: 10px;
    bottom: -1px;
    border-bottom: 2px solid var(--keyColor, #fa586a);
    z-index: 10;
    pointer-events: none;
  }
  .queue-row.is-dragging {
    opacity: 0.4;
  }
</style>
