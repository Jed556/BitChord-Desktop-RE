<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { get } from 'svelte/store';
  import { createVirtualizer } from '@tanstack/svelte-virtual';
  import type { Track, ArtistRef } from '@/data/music/types';
  import type { QueueSource } from '@/playback/queue/timeline';
  import TrackRow from './TrackRow.svelte';
  import { playList, playTrack } from './play';
  let {
    tracks,
    onRemove,
    variant = 'playlist',
    fallbackArtwork,
    fallbackArtists,
    onNearEnd,
    source = null,
  }: {
    tracks: Track[];
    onRemove?: (track: Track) => Promise<void>;
    variant?: 'album' | 'playlist';
    fallbackArtwork?: string | null;
    fallbackArtists?: ArtistRef[];
    onNearEnd?: () => void;
    source?: QueueSource | null;
  } = $props();
  let container = $state<HTMLDivElement>(),
    scrollElement = $state<HTMLElement | null>(null),
    scrollMargin = $state(0);
  const virtual = $derived(tracks.length >= 80);
  const virtualizer = createVirtualizer<HTMLElement, HTMLDivElement>({
    count: 0,
    getScrollElement: () => scrollElement,
    estimateSize: () => 54,
    overscan: 10,
  });
  $effect(() => {
    const count = virtual ? tracks.length : 0,
      height = variant === 'playlist' ? 54 : 46,
      margin = scrollMargin,
      scroll = scrollElement;
    untrack(() =>
      get(virtualizer).setOptions({
        count,
        getScrollElement: () => scroll,
        estimateSize: () => height,
        scrollMargin: margin,
      }),
    );
  });
  const items = $derived(virtual ? $virtualizer.getVirtualItems() : []);
  onMount(() => {
    scrollElement = document.getElementById('scrollable-page');
    const measure = () => {
      if (container && scrollElement)
        scrollMargin =
          container.getBoundingClientRect().top -
          scrollElement.getBoundingClientRect().top +
          scrollElement.scrollTop;
    };
    measure();
    const observer = new ResizeObserver(measure);
    if (container?.closest('.page-content')) observer.observe(container.closest('.page-content')!);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  });
  $effect(() => {
    const end = items.at(-1)?.index;
    if (onNearEnd && (virtual ? end !== undefined && end >= tracks.length - 20 : true)) onNearEnd();
  });
  function playRow(index: number) {
    const track = tracks[index];
    if (!track || track.unavailable) return;
    if (source) {
      const playable = tracks.filter((t) => !t.unavailable);
      playList(playable, Math.max(0, playable.indexOf(track)), {
        source,
        fallbackArtwork,
        fallbackArtists,
      });
    } else
      playTrack(
        track.artists.length || !fallbackArtists ? track : { ...track, artists: fallbackArtists },
        fallbackArtwork,
      );
  }
  const columns = 'grid-cols-[minmax(0,36.5fr)_minmax(0,25.25fr)_minmax(0,25.25fr)_minmax(0,13fr)]',
    cell = 'flex h-full min-w-0 items-center';
</script>

<div
  class="mx-(--body-gutter) type-callout text-secondary"
  data-variant={variant}
  role="table"
  aria-label="Songs"
  aria-rowcount={tracks.length + (variant === 'playlist' ? 1 : 0)}
>
  {#if variant === 'playlist'}<div
      class={`grid h-8 items-center ${columns} type-callout-emphasized text-secondary max-md:hidden`}
      role="row"
    >
      <div role="columnheader" class={`${cell} gap-3 ps-[7px]`}>Song</div>
      <div role="columnheader" class={`${cell} pe-2.5 max-md:hidden`}>Artist</div>
      <div role="columnheader" class={`${cell} pe-4 max-md:hidden`}>Album</div>
      <div
        role="columnheader"
        class={`${cell} relative justify-end pe-[18px] type-body tabular-nums`}
      >
        Time
      </div>
    </div>{/if}
  <div bind:this={container} role="rowgroup">
    {#if virtual}<div
        style:height={`${$virtualizer.getTotalSize()}px`}
        class="relative"
        role="presentation"
      >
        {#each items as item (item.key)}<div
            class="absolute inset-x-0 top-0"
            style:transform={`translateY(${item.start - scrollMargin}px)`}
            role="presentation"
          >
            <TrackRow
              track={tracks[item.index]!}
              {variant}
              {onRemove}
              position={item.index + 1}
              {fallbackArtwork}
              onPlayRow={() => playRow(item.index)}
            />
          </div>{/each}
      </div>
    {:else}{#each tracks as track, i (`${track.videoId}-${i}`)}<TrackRow
          {track}
          {variant}
          {onRemove}
          position={i + 1}
          {fallbackArtwork}
          onPlayRow={() => playRow(i)}
        />{/each}{/if}
  </div>
</div>
