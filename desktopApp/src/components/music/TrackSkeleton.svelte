<script lang="ts">
  import { skeletonBlock as block } from './skeleton';
  let { variant = 'playlist', count = 10 }: { variant?: 'album' | 'playlist'; count?: number } =
    $props();
</script>

<div class="mx-(--body-gutter)" role="status" aria-label="Loading songs" aria-busy="true">
  {#each Array(count) as _, i}
    <div
      class="grid grid-cols-[minmax(0,36.5fr)_minmax(0,25.25fr)_minmax(0,25.25fr)_minmax(0,13fr)] items-center border-b-[0.5px] border-divider max-md:grid-cols-[1fr_auto]"
      style:height={variant === 'album' ? '46px' : '54px'}
      aria-hidden="true"
    >
      <div class="flex min-w-0 items-center gap-3 ps-[7px] pe-5">
        {#if variant === 'playlist'}<div class={`${block} size-10 rounded-artwork-sm`}></div>
        {:else}<div class={`${block} h-2.5 w-3`}></div>{/if}
        <div class="flex min-w-0 flex-1 flex-col gap-2">
          <div class={`${block} h-2.5`} style:width={`${50 + ((i * 17) % 35)}%`}></div>
          {#if variant === 'playlist'}<div class={`${block} h-2 w-2/5`}></div>{/if}
        </div>
      </div>
      <div class={`${block} h-2.5 w-3/5 max-md:hidden`}></div>
      <div class={`${block} h-2.5 w-2/3 max-md:hidden`}></div>
      <div class={`${block} me-[18px] h-2.5 w-7 justify-self-end`}></div>
    </div>
  {/each}
</div>
