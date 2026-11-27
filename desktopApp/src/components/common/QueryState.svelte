<script lang="ts">
  import MusicSkeleton from '@/components/music/MusicSkeleton.svelte';
  let {
    pending = false,
    error = null,
    empty = false,
    retry = undefined,
    layout = 'shelves',
    circle = false,
  }: {
    pending?: boolean;
    error?: unknown;
    empty?: boolean;
    retry?: () => unknown;
    layout?: 'shelves' | 'tracks' | 'album' | 'artist';
    circle?: boolean;
  } = $props();
</script>

{#if pending}<MusicSkeleton {layout} {circle} />
{:else if error}<div class="empty-state" role="alert">
    <h2>Couldn’t load this music</h2>
    <p>{error instanceof Error ? error.message : String(error)}</p>
    {#if retry}<button class="primary" onclick={retry}>Try again</button>{/if}
  </div>
{:else if empty}<div class="empty-state">
    <h2>No music here yet</h2>
    <p>Search for a song or connect an account to get started.</p>
    <a href="#/search">Search music</a>
  </div>{/if}
