<script lang="ts">
  import PlaylistSkeleton from './PlaylistSkeleton.svelte';
  import ShelfSkeleton from './ShelfSkeleton.svelte';
  import TrackSkeleton from './TrackSkeleton.svelte';
  import { skeletonBlock as block } from './skeleton';
  let {
    layout = 'shelves',
    circle = false,
  }: {
    layout?: 'shelves' | 'tracks' | 'album' | 'artist';
    circle?: boolean;
  } = $props();
</script>

{#if layout === 'artist'}<PlaylistSkeleton artist />
{:else}<div role="status" aria-label="Loading music" aria-busy="true">
  {#if layout === 'album'}
    <div class="detail-heading mx-(--body-gutter) mt-8!" aria-hidden="true">
      <div
        class={`${block} aspect-square w-[clamp(140px,20vw,230px)] max-[760px]:w-[110px] rounded-artwork-md`}
      ></div>
      <div class="flex min-w-0 flex-col gap-3">
        <div class={`${block} h-3 w-16`}></div>
        <div class={`${block} h-8 w-[min(260px,40vw)]`}></div>
        <div class={`${block} h-3 w-28`}></div>
        <div class={`${block} mt-3 h-9 w-20 rounded-pill`}></div>
      </div>
    </div>
    <TrackSkeleton variant="album" />
  {:else if layout === 'tracks'}
    <TrackSkeleton />
  {:else}
    <ShelfSkeleton kind={circle ? 'circle' : 'square'} />
    <ShelfSkeleton kind="tracks" />
    <ShelfSkeleton kind="video" />
  {/if}
</div>
{/if}
