<script lang="ts">
  import { LayoutGrid, List } from 'lucide-svelte';
  import type { Track } from '@/data/music/types';
  import { recentsShelf } from '@/data/music/home';
  import Shelf from './Shelf.svelte';
  import ShelfSkeleton from './ShelfSkeleton.svelte';

  let { tracks, loading = false }: { tracks: Track[]; loading?: boolean } = $props();
  const key = 'bitchord.homeRecentsViewType';
  let grid = $state(readGrid());
  let scrollLeft = $state(0);
  function readGrid() {
    try {
      return localStorage.getItem(key) === 'grid';
    } catch {
      return false;
    }
  }
  function toggle() {
    grid = !grid;
    scrollLeft = 0;
    try {
      localStorage.setItem(key, grid ? 'grid' : 'list');
    } catch {
      /* Storage can be unavailable. */
    }
  }
</script>

{#if loading && !tracks.length}
  <ShelfSkeleton kind={grid ? 'square' : 'tracks'} />
{:else if tracks.length}
  <Shelf
    shelf={recentsShelf(tracks, grid)}
    initialScrollLeft={scrollLeft}
    onScroll={(left) => (scrollLeft = left)}
  >
    {#snippet toolbar()}
      <button
        class="grid size-8 place-items-center rounded-md text-secondary hover:bg-black/5 hover:text-primary dark:hover:bg-white/10"
        aria-label={grid ? 'Show Recents as list' : 'Show Recents as grid'}
        title={grid ? 'Show as list' : 'Show as grid'}
        onclick={toggle}
      >
        {#if grid}<List size={18} />{:else}<LayoutGrid size={18} />{/if}
      </button>
    {/snippet}
  </Shelf>
{/if}
