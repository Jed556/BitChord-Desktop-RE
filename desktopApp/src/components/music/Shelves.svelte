<script lang="ts">
  import { onMount, untrack, type Snippet } from 'svelte';
  import { get } from 'svelte/store';
  import { createVirtualizer, defaultRangeExtractor } from '@tanstack/svelte-virtual';
  import type { Shelf as ShelfData } from '@/data/music/types';
  import Shelf from './Shelf.svelte';
  let {
    shelves,
    afterFirstShelf,
  }: {
    shelves: ShelfData[];
    afterFirstShelf?: Snippet;
  } = $props();
  let container = $state<HTMLDivElement>();
  let scrollElement = $state<HTMLElement | null>(null);
  let scrollMargin = $state(0);
  let focusedIndex = $state<number | null>(null);
  const positions = new Map<number, number>();
  const virtual = $derived(shelves.length >= 8);
  const virtualizer = createVirtualizer<HTMLElement, HTMLDivElement>({
    count: 0,
    getScrollElement: () => scrollElement,
    estimateSize: () => 330,
    overscan: 2,
  });
  $effect(() => {
    const count = virtual ? shelves.length : 0;
    const focused = focusedIndex;
    const scroll = scrollElement,
      margin = scrollMargin;
    untrack(() =>
      get(virtualizer).setOptions({
        count,
        getScrollElement: () => scroll,
        scrollMargin: margin,
        rangeExtractor: (range) => {
          const indices = defaultRangeExtractor(range);
          if (focused !== null && focused < count && !indices.includes(focused))
            indices.push(focused);
          return indices.sort((a, b) => a - b);
        },
      }),
    );
  });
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
  function measureShelf(element: HTMLDivElement, index: number) {
    const measure = () => {
      const height = element.getBoundingClientRect().height;
      if (height) get(virtualizer).resizeItem(index, height);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return { destroy: () => observer.disconnect() };
  }
</script>

<div
  bind:this={container}
  onfocusin={(event) => {
    const shelf = (event.target as HTMLElement).closest<HTMLElement>('[data-shelf-index]');
    if (shelf) focusedIndex = Number(shelf.dataset.shelfIndex);
  }}
  onfocusout={(event) => {
    if (!container?.contains(event.relatedTarget as Node | null)) focusedIndex = null;
  }}
>
  {#if virtual}
    <div class="relative" style:height={`${$virtualizer.getTotalSize()}px`} data-virtual-shelves>
      {#each $virtualizer.getVirtualItems() as item (item.key)}
        <div
          class="absolute inset-x-0 top-0"
          style:transform={`translateY(${item.start - scrollMargin}px)`}
          use:measureShelf={item.index}
          data-shelf-index={item.index}
        >
          <Shelf
            shelf={shelves[item.index]!}
            initialScrollLeft={positions.get(item.index) ?? 0}
            onScroll={(left) => positions.set(item.index, left)}
          />
          {#if item.index === 0 && afterFirstShelf}
            {@render afterFirstShelf()}
          {/if}
        </div>
      {/each}
    </div>
  {:else}
    {#each shelves as shelf, index}
      <Shelf
        {shelf}
        initialScrollLeft={positions.get(index) ?? 0}
        onScroll={(left) => positions.set(index, left)}
      />
      {#if index === 0 && afterFirstShelf}
        {@render afterFirstShelf()}
      {/if}
    {/each}
  {/if}
</div>
