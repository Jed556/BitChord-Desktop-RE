<script lang="ts">
  import { onMount, tick } from 'svelte';
  import type { Snippet } from 'svelte';
  import { ChevronLeft, ChevronRight } from 'lucide-svelte';
  import { shelfHeader, shelfKinds, shelfList, shelfSection } from '@/components/shelf';
  import { playingItemMatcher } from '@/data/music/home';
  import type { MusicItem, Shelf, Track } from '@/data/music/types';
  import { useDesktopPreferences } from '@/desktop/preferences';
  import { observe } from '@/lib/reactivity.svelte';
  import { navigate } from '@/routes';
  import { usePlayer } from '@/state/player';
  import { horizontalScroll } from '@/lib/useHorizontalScroll';
  import { horizontalFade } from '@/lib/horizontalFade';
  import { shelfWindow } from '@/lib/shelfWindow';
  import Artwork from './Artwork.svelte';
  import MusicItemMenu from './MusicItemMenu.svelte';
  import PlayingBars from './PlayingBars.svelte';
  import { contextMenuPoint, type MusicMenuState } from './trackMenuContext';
  let {
    shelf,
    initialScrollLeft = 0,
    onScroll,
    onSelect,
    toolbar,
    leadingItem,
    showAllHref,
  }: {
    shelf: Shelf;
    onSelect?: (index: number) => void;
    initialScrollLeft?: number;
    onScroll?: (left: number) => void;
    toolbar?: Snippet;
    leadingItem?: Snippet;
    showAllHref?: string;
  } = $props();
  const player = observe(usePlayer);
  const prefs = observe(useDesktopPreferences);
  const effectiveLayout = $derived(
    shelf.layout === 'video' && prefs.current.values.squareVideoThumbnails ? 'square' : shelf.layout,
  );
  const matchesPlaying = $derived(playingItemMatcher(shelf.items, player.current.nowPlaying));
  const isAudioPlaying = $derived(
    player.current.status === 'playing' ||
      player.current.status === 'buffering' ||
      player.current.status === 'loading',
  );
  let list = $state<HTMLUListElement>(),
    edges = $state({ start: true, end: true });
  let window = $state({ start: 0, end: 16, rows: 1, columns: 0 });
  let restoring = true;
  let focusedIndex = $state<number | null>(null);
  let contextMenu = $state<MusicMenuState | null>(null);
  const offset = $derived(leadingItem ? 1 : 0);
  const totalCount = $derived(shelf.items.length + offset);
  const visible = $derived.by(() => {
    const start = Math.min(window.start, Math.max(0, totalCount - 1));
    const indices = Array.from(
      { length: Math.max(0, Math.min(totalCount, window.end) - start) },
      (_, i) => start + i - offset,
    ).filter((i) => i >= 0);
    if (
      focusedIndex !== null &&
      focusedIndex < shelf.items.length &&
      !indices.includes(focusedIndex)
    )
      indices.push(focusedIndex);
    return indices.sort((a, b) => a - b);
  });
  const arrow =
    'absolute top-1/2 z-3 hidden h-13 w-7 -translate-y-1/2 place-items-center rounded-pill bg-thin-material text-secondary opacity-0 transition-[opacity,background-color,color] duration-(--duration-arrow) ease-linear [backdrop-filter:saturate(180%)_blur(60px)] hover:text-primary disabled:pointer-events-none lg:grid lg:enabled:group-hover/shelf:opacity-100';
  function measure() {
    if (list) {
      if (!totalCount) window = { start: 0, end: 16, rows: 1, columns: 0 };
      edges = {
        start: list.scrollLeft <= 2,
        end: list.scrollLeft + list.clientWidth >= list.scrollWidth - 2,
      };
      const style = getComputedStyle(list);
      const width = list
        .querySelector<HTMLElement>('[data-shelf-item]')
        ?.getBoundingClientRect().width;
      if (width)
        window = shelfWindow(
          totalCount,
          parseInt(style.getPropertyValue('--rows')) || 1,
          width,
          parseFloat(style.columnGap) || 0,
          restoring ? initialScrollLeft : list.scrollLeft,
          list.clientWidth,
          parseFloat(style.paddingInlineStart) || 0,
        );
      if (!restoring) onScroll?.(list.scrollLeft);
    }
  }
  $effect(() => {
    totalCount;
    effectiveLayout;
    const element = list;
    if (!element) return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return () => observer.disconnect();
  });
  onMount(() => {
    let active = true;
    // Mount the restored columns and full scroll range before asking the browser
    // to scroll. Otherwise scroll snapping clamps to the first mounted cards.
    void tick().then(() => {
      if (!active || !list) return;
      list.scrollTo({ left: initialScrollLeft, behavior: 'instant' });
      restoring = false;
      measure();
    });
    return () => {
      active = false;
    };
  });
  function page(direction: number) {
    if (list) {
      const gutter = parseFloat(getComputedStyle(list).paddingInlineStart) || 0;
      list.scrollBy({ left: direction * (list.clientWidth - gutter * 2), behavior: 'smooth' });
    }
  }
  function open(item: MusicItem) {
    if (['song', 'video', 'episode'].includes(item.kind)) {
      const track: Track = {
        videoId: item.id,
        title: item.title,
        artists: item.artists,
        album: item.album,
        durationSec: item.durationSec,
        explicit: item.explicit,
        thumbnail: item.thumbnail,
        index: null,
        plays: null,
      };
      usePlayer.getState().playTrack(track, { title: shelf.title, type: 'home' });
    } else navigate(`/${item.kind}/${encodeURIComponent(item.id)}`);
  }
  function openContextMenu(event: MouseEvent, item: MusicItem) {
    if (item.kind === 'unknown') return;
    event.preventDefault();
    const opener = event.currentTarget as HTMLElement;
    contextMenu = {
      target: { kind: 'item', item },
      point: contextMenuPoint(event, opener),
      opener,
    };
  }
</script>

<section class={shelfSection}>
  {#if shelf.strapline}<p class="mx-(--body-gutter) mb-1 type-callout text-secondary">
      {shelf.strapline}
    </p>{/if}
  <div class={shelfHeader}>
    <h2 class="type-title-2-emphasized">
      {#if shelf.seeAll}<a
          href={`#/browse/${encodeURIComponent(shelf.seeAll.browseId)}?params=${encodeURIComponent(shelf.seeAll.params ?? '')}`}
          class="group/title inline-flex items-center gap-0.5"
          >{shelf.title}<ChevronRight
            size={18}
            strokeWidth={2.6}
            class="text-secondary group-hover/title:text-primary"
          /></a
        >{:else}{shelf.title}{/if}
    </h2>
    {#if toolbar}<div class="ml-auto">{@render toolbar()}</div>{:else if showAllHref}<a
        href={showAllHref}
        class="ml-auto type-callout-emphasized text-secondary hover:text-primary">Show all</a
      >{/if}
  </div>
  <div class="group/shelf relative">
    <button
      class={`${arrow} left-1.5`}
      aria-label="Previous Page"
      title="Previous Page"
      disabled={edges.start}
      onclick={() => page(-1)}><ChevronLeft size={20} strokeWidth={2.4} /></button
    >
    <ul
      bind:this={list}
      class={`${shelfList} ${shelfKinds[effectiveLayout]}`}
      onscroll={measure}
      use:horizontalScroll
      use:horizontalFade
      onfocusin={(event) => {
        const item = (event.target as HTMLElement).closest<HTMLElement>('[data-shelf-item]');
        if (item && item.dataset.shelfItem !== 'leading')
          focusedIndex = Number(item.dataset.shelfItem);
      }}
      onfocusout={(event) => {
        if (!list?.contains(event.relatedTarget as Node | null)) focusedIndex = null;
      }}
    >
      {#if leadingItem}<li
          data-shelf-item="leading"
          style:grid-column={1}
          style:grid-row={1}
        >
          {@render leadingItem()}
        </li>{/if}
      {#each visible as index (`${shelf.items[index]!.id}-${index}`)}{@const item =
          shelf.items[index]!}
        {@const isCurrent = matchesPlaying(item)}
        {@const isPlaying = isCurrent && isAudioPlaying}
        <li
          data-shelf-item={index}
          data-playing={isCurrent || undefined}
          aria-posinset={index + 1}
          aria-setsize={shelf.items.length}
          style:grid-column={Math.floor((index + offset) / window.rows) + 1}
          style:grid-row={((index + offset) % window.rows) + 1}
        >
          <button
            class={effectiveLayout === 'tracks'
              ? `grid h-[55px] w-full grid-cols-[40px_minmax(0,1fr)] items-center gap-3 rounded-lg px-1.5 -mx-1.5 text-start transition-colors ${
                  isCurrent ? 'bg-key/10' : 'hover:bg-black/4 dark:hover:bg-white/6'
                }`
              : 'flex w-full min-w-0 flex-col text-start'}
            onclick={() => onSelect ? onSelect(index) : open(item)}
            oncontextmenu={(event) => openContextMenu(event, item)}
            aria-label={item.title}
          >
            <div
              class:round={effectiveLayout === 'circle'}
              class="relative w-full"
              style:aspect-ratio={effectiveLayout === 'video' ? '16 / 9' : '1'}
            >
              <Artwork
                url={item.thumbnail}
                title=""
                size={effectiveLayout === 'tracks' ? 40 : effectiveLayout === 'circle' ? 140 : effectiveLayout === 'video' ? 220 : 180}
                maxPixels={effectiveLayout === 'tracks' ? 120 : effectiveLayout === 'video' ? 320 : 226}
                aspect={effectiveLayout === 'video' ? 16 / 9 : 1}
              />
              {#if isPlaying}
                <div
                  class="pointer-events-none absolute inset-0 grid place-items-center rounded-[inherit]"
                  aria-hidden="true"
                >
                  <PlayingBars />
                </div>
              {/if}
            </div>
            <div
              class={effectiveLayout === 'tracks'
                ? 'min-w-0 overflow-hidden'
                : 'mt-2 flex min-w-0 w-full flex-col gap-px'}
              use:horizontalFade
            >
              <span
                class={`${
                  effectiveLayout === 'tracks'
                    ? 'block whitespace-nowrap type-callout'
                    : 'flex min-w-0 items-center type-callout'
                } ${isCurrent ? 'text-key font-medium' : ''}`}
                ><span class:truncate={effectiveLayout !== 'tracks'}>{item.title}</span></span
              ><span
                class={effectiveLayout === 'tracks'
                  ? 'block whitespace-nowrap type-callout text-secondary'
                  : 'truncate type-callout text-secondary'}
                >{item.subtitle || item.artists.map((artist) => artist.name).join(', ')}</span
              >
            </div>
          </button>
        </li>{/each}
      {#if window.columns > 0}<li
          aria-hidden="true"
          class="pointer-events-none h-0"
          style:grid-column={window.columns}
          style:grid-row="1"
        ></li>{/if}
    </ul>
    <button
      class={`${arrow} right-1.5`}
      aria-label="Next Page"
      title="Next Page"
      disabled={edges.end}
      onclick={() => page(1)}><ChevronRight size={20} strokeWidth={2.4} /></button
    >
  </div>
</section>
<MusicItemMenu menu={contextMenu} onClose={() => (contextMenu = null)} />
