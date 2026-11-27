<script lang="ts">
  import {
    shelfHeader,
    shelfKinds,
    shelfList,
    shelfSection,
    type ShelfKind,
  } from '@/components/shelf';
  import { skeletonBlock as block } from './skeleton';
  import { horizontalFade } from '@/lib/horizontalFade';

  let { kind = 'square', title = true }: { kind?: ShelfKind; title?: boolean } = $props();

  const ITEMS: Record<ShelfKind, number> = {
    editorial: 3,
    square: 6,
    tracks: 16,
    horizontal: 8,
    video: 5,
    circle: 10,
  };
</script>

{#snippet line(width: string, height = 15, size = 12)}
  <div class="flex items-center" style:height={`${height}px`}>
    <div
      class={block}
      style:width
      style:height={`${Math.round(size * 0.75)}px`}
      style:border-radius="3px"
    ></div>
  </div>
{/snippet}

<section class={shelfSection} aria-hidden="true">
  {#if title}
    <div class={shelfHeader}>
      <div class={`${block} h-4 w-[180px] rounded-[3px]`}></div>
    </div>
  {/if}
  <div class="relative">
    <div class={`${shelfList} ${shelfKinds[kind]}`} use:horizontalFade>
      {#each Array(ITEMS[kind]) as _}
        {#if kind === 'tracks'}
          <div class="grid h-[55px] grid-cols-[40px_minmax(0,1fr)] items-center gap-3">
            <div class={`${block} size-10 rounded-artwork-sm`}></div>
            <div class="min-w-0">{@render line('80%')}{@render line('55%')}</div>
          </div>
        {:else if kind === 'square'}
          <div class="flex flex-col">
            <div class={`${block} aspect-square w-full rounded-artwork-md`}></div>
            <div class="mt-2 flex flex-col gap-px">
              {@render line('80%')}
              {@render line('55%')}
            </div>
          </div>
        {:else if kind === 'video'}
          <div class="flex flex-col">
            <div class={`${block} aspect-video w-full rounded-artwork-md`}></div>
            <div class="mt-2 flex flex-col gap-px">
              {@render line('75%')}
              {@render line('45%')}
            </div>
          </div>
        {:else if kind === 'circle'}
          <div class="flex flex-col">
            <div class={`${block} aspect-square w-full rounded-full`}></div>
            <div class="mt-2 flex flex-col gap-px">
              {@render line('80%')}{@render line('55%')}
            </div>
          </div>
        {:else}
          <div class="flex flex-col">
            <div class={`${block} aspect-square w-full rounded-artwork-md`}></div>
            <div class="mt-2 flex flex-col gap-px">
              {@render line('80%')}
              {@render line('55%')}
            </div>
          </div>
        {/if}
      {/each}
    </div>
  </div>
</section>
