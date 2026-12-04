<script lang="ts">
  import { skeletonBlock as block } from './skeleton';
  import TrackSkeleton from './TrackSkeleton.svelte';
  import ShelfSkeleton from './ShelfSkeleton.svelte';
  let { artist = false }: { artist?: boolean } = $props();
</script>

<div aria-busy="true" aria-label={artist ? 'Loading artist' : 'Loading playlist'} role="status">
  <div class="music-detail-header" aria-hidden="true">
    <div class={`${block} aspect-square w-full rounded-artwork-lg [grid-area:artwork]`}></div>
    <div class="detail-titles flex flex-col gap-2 [grid-area:headings]">
      <div class={`${block} h-7 w-full max-w-64`}></div>
      <div class={`${block} h-3 w-2/3 max-w-40`}></div>
    </div>
    <div class={`${block} mt-2 h-3 w-3/4 max-w-72 [grid-area:description]`}></div>
    <div class="detail-actions mt-3.5 flex flex-wrap gap-2 [grid-area:actions]">
      <div class={`${block} size-9 rounded-full`}></div>
      <div class={`${block} h-9 w-[min(110px,100%)] rounded-pill`}></div>
    </div>
  </div>
  {#if artist}
    <ShelfSkeleton kind="tracks" />
    <ShelfSkeleton kind="square" />
  {:else}
    <div class="h-8 max-md:hidden" aria-hidden="true"></div>
    <TrackSkeleton count={8} />
  {/if}
</div>
