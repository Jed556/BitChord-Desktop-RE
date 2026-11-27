<script lang="ts">
  import { Infinity as InfinityIcon, X } from 'lucide-svelte';
  import Artwork from '@/components/music/Artwork.svelte';
  import TrackMenu from '@/components/music/TrackMenu.svelte';
  import { openRowTrackMenu } from '@/components/music/trackMenuContext';
  import { formatDuration } from '@/components/music/links';
  import { autoplaySectionStart } from '@/playback/queue/timeline';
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

  const canClear = $derived(queue.length > 1 && index < queue.length - 1);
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

  function handleDragStart(e: DragEvent, at: number) {
    if (!e.dataTransfer) return;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', String(at));
    e.dataTransfer.setData('application/x-bitchord-queue', String(at));
    dragFrom = at;
  }

  function handleDragOver(e: DragEvent, at: number) {
    if (dragFrom === null) return;
    e.preventDefault();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = 'move';
    }
    if (at === index) {
      dragOverIndex = index;
      dragOverPos = 'after';
      return;
    }
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const midY = rect.top + rect.height / 2;
    const pos = e.clientY < midY ? 'before' : 'after';
    dragOverIndex = at;
    dragOverPos = pos;
  }

  function handleDragLeave(e: DragEvent, at: number) {
    if (dragOverIndex === at) {
      const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
      if (
        e.clientY < rect.top ||
        e.clientY >= rect.bottom ||
        e.clientX < rect.left ||
        e.clientX >= rect.right
      ) {
        dragOverIndex = null;
        dragOverPos = null;
      }
    }
  }

  function handleDragEnd() {
    dragFrom = null;
    dragOverIndex = null;
    dragOverPos = null;
  }

  function handleDrop(at: number) {
    if (dragFrom !== null) {
      let targetIndex: number;
      if (at === index) {
        targetIndex = index + 1;
      } else {
        const pos = dragOverPos ?? 'before';
        if (dragFrom < at) {
          targetIndex = pos === 'before' ? at - 1 : at;
        } else {
          targetIndex = pos === 'before' ? at : at + 1;
        }
      }
      if (targetIndex > index && targetIndex < queue.length && targetIndex !== dragFrom) {
        usePlayer.getState().move(dragFrom, targetIndex);
      }
    }
    handleDragEnd();
  }

  function handleContextMenu(event: MouseEvent) {
    openRowTrackMenu(event);
  }
</script>

{#if desktop}
  <div class="desktop-queue-header">
    <h3 class="flex-1 type-title-2-emphasized">Queue</h3>
    {#if canClear}
      <button class="mr-0 type-title-3 text-key" onclick={() => usePlayer.getState().clearUpNext()}>
        Clear
      </button>
    {/if}
  </div>
{/if}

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
    class={`min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto [scrollbar-width:thin] ${desktop ? 'px-2.5 pb-5' : 'px-2 pb-[120px]'}`}
    use:scrollFade={{ enabled: true, fadeHeight: 28 }}
  >
    {#if history.length > 0}
      <h4 class="mx-2.5 my-3 text-sm font-semibold text-secondary">Previously Played</h4>
      <ol class="flex flex-col">
        {#each history as { entry, at } (entry.entryId)}
          <li
            class="queue-row group/row relative grid w-full h-[55px] grid-cols-[40px_minmax(0,1fr)_48px] items-center gap-x-3 rounded-row px-2.5 hover:bg-quinary"
            ondblclick={() => usePlayer.getState().jumpTo(at)}
            oncontextmenu={handleContextMenu}
          >
            <div class="relative size-10">
              <Artwork url={entry.track.thumbnail} title={entry.track.title} size={40} />
              <button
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
            </div>
            <button
              class="flex min-w-0 flex-col text-start"
              onclick={() => usePlayer.getState().jumpTo(at)}
              aria-label={`Play ${entry.track.title}`}
            >
              <span class="truncate type-body text-primary">{entry.track.title}</span>
              <span class="truncate type-body text-secondary">
                {entry.track.artists.map((a) => a.name).join(', ')}
              </span>
            </button>
            <div class="relative grid h-full items-center justify-items-end pe-0.5">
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
          </li>
        {/each}
      </ol>
    {/if}

    {#if showNowPlaying}
      {@const curEntry = queue[index]!}
      <h4 class="mx-2.5 my-3 text-sm font-semibold text-secondary">Now Playing</h4>
      <ol class="flex flex-col">
        <li
          class="queue-row group/row relative grid w-full h-[55px] grid-cols-[40px_minmax(0,1fr)_48px] items-center gap-x-3 rounded-row px-2.5 hover:bg-quinary"
          class:is-over-bottom={dragOverIndex === index &&
            dragOverPos === 'after' &&
            dragFrom !== null &&
            dragFrom !== index}
          ondragover={(e) => handleDragOver(e, index)}
          ondragleave={(e) => handleDragLeave(e, index)}
          ondrop={(e) => {
            e.preventDefault();
            handleDrop(index);
          }}
          ondblclick={() => usePlayer.getState().jumpTo(index)}
          oncontextmenu={handleContextMenu}
        >
          <div class="relative size-10">
            <Artwork url={curEntry.track.thumbnail} title={curEntry.track.title} size={40} />
          </div>
          <button
            class="flex min-w-0 flex-col text-start"
            onclick={() => usePlayer.getState().jumpTo(index)}
            aria-label={`Play ${curEntry.track.title}`}
          >
            <span class="truncate type-body text-primary">{curEntry.track.title}</span>
            <span class="truncate type-body text-secondary">
              {curEntry.track.artists.map((a) => a.name).join(', ')}
            </span>
          </button>
          <div class="relative grid h-full items-center justify-items-end pe-0.5">
            <span
              class="type-body tabular-nums text-secondary text-right group-focus-within/row:invisible group-hover/row:invisible group-has-[[data-open]]/row:invisible"
            >
              {formatDuration(curEntry.track.durationSec)}
            </span>
            <TrackMenu
              track={curEntry.track}
              queueIndex={index}
              class="absolute inset-y-0 right-0 my-auto hidden size-7 place-items-center rounded-full text-key group-focus-within/row:grid group-hover/row:grid hover:bg-quinary data-open:grid"
            />
          </div>
        </li>
      </ol>
      {#if upcoming.length > 0}
        <h4 class="mx-2.5 my-3 text-sm font-semibold">Up Next</h4>
      {/if}
    {/if}

    <ol class="flex flex-col">
      {#each beforeAutoplay as { entry, at } (entry.entryId)}
        <li
          class="queue-row group/row relative grid w-full h-[55px] grid-cols-[40px_minmax(0,1fr)_48px] items-center gap-x-3 rounded-row px-2.5 hover:bg-quinary cursor-grab active:cursor-grabbing"
          class:is-dragging={dragFrom === at}
          class:is-over-top={dragOverIndex === at &&
            dragOverPos === 'before' &&
            dragFrom !== null &&
            dragFrom !== at}
          class:is-over-bottom={dragOverIndex === at &&
            dragOverPos === 'after' &&
            dragFrom !== null &&
            dragFrom !== at}
          draggable="true"
          ondragstart={(e) => handleDragStart(e, at)}
          ondragover={(e) => handleDragOver(e, at)}
          ondragleave={(e) => handleDragLeave(e, at)}
          ondrop={(e) => {
            e.preventDefault();
            handleDrop(at);
          }}
          ondragend={handleDragEnd}
          ondblclick={() => usePlayer.getState().jumpTo(at)}
          oncontextmenu={handleContextMenu}
        >
          <div class="relative size-10">
            <Artwork url={entry.track.thumbnail} title={entry.track.title} size={40} />
            <button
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
          </div>
          <button
            class="flex min-w-0 flex-col text-start"
            onclick={() => usePlayer.getState().jumpTo(at)}
            aria-label={`Play ${entry.track.title}`}
          >
            <span class="truncate type-body text-primary">{entry.track.title}</span>
            <span class="truncate type-body text-secondary">
              {entry.track.artists.map((a) => a.name).join(', ')}
            </span>
          </button>
          <div class="relative grid h-full items-center justify-items-end pe-0.5">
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
        </li>
      {/each}
    </ol>

    {#if afterAutoplay.length > 0}
      <h4 class="mx-2.5 mt-[18px] mb-0.5 flex items-center gap-1.5 type-callout-emphasized">
        <InfinityIcon size={14} strokeWidth={2.4} /> AutoPlay
      </h4>
      <p class="mx-2.5 mb-2 type-callout text-secondary">
        Similar music, from YouTube Music’s radio.
      </p>
      <ol class="flex flex-col">
        {#each afterAutoplay as { entry, at } (entry.entryId)}
          <li
            class="queue-row group/row relative grid w-full h-[55px] grid-cols-[40px_minmax(0,1fr)_48px] items-center gap-x-3 rounded-row px-2.5 hover:bg-quinary cursor-grab active:cursor-grabbing"
            class:is-dragging={dragFrom === at}
            class:is-over-top={dragOverIndex === at &&
              dragOverPos === 'before' &&
              dragFrom !== null &&
              dragFrom !== at}
            class:is-over-bottom={dragOverIndex === at &&
              dragOverPos === 'after' &&
              dragFrom !== null &&
              dragFrom !== at}
            draggable="true"
            ondragstart={(e) => handleDragStart(e, at)}
            ondragover={(e) => handleDragOver(e, at)}
            ondragleave={(e) => handleDragLeave(e, at)}
            ondrop={(e) => {
              e.preventDefault();
              handleDrop(at);
            }}
            ondragend={handleDragEnd}
            ondblclick={() => usePlayer.getState().jumpTo(at)}
            oncontextmenu={handleContextMenu}
          >
            <div class="relative size-10">
              <Artwork url={entry.track.thumbnail} title={entry.track.title} size={40} />
            </div>
            <button
              class="flex min-w-0 flex-col text-start"
              onclick={() => usePlayer.getState().jumpTo(at)}
              aria-label={`Play ${entry.track.title}`}
            >
              <span class="truncate type-body text-primary">{entry.track.title}</span>
              <span class="truncate type-body text-secondary">
                {entry.track.artists.map((a) => a.name).join(', ')}
              </span>
            </button>
            <div class="relative grid h-full items-center justify-items-end pe-0.5">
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
          </li>
        {/each}
      </ol>
    {/if}
  </div>
{/if}

<style>
  .queue-row {
    display: grid !important;
    width: 100%;
    grid-template-columns: 40px minmax(0, 1fr) 48px;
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
