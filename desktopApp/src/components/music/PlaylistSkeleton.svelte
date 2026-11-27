<script lang="ts">
  const block =
    'relative shrink-0 overflow-hidden rounded-[4px] bg-skeleton after:absolute after:inset-0 after:transform-[translateX(-100%)] after:animate-shimmer after:bg-[linear-gradient(90deg,transparent_0,var(--skeleton-shimmer)_50%,transparent_100%)] motion-reduce:after:hidden motion-reduce:after:animate-none';
</script>

{#snippet line(width: string, height = 16, size = 13)}<div
    class="flex items-center"
    style:height={`${height}px`}
  >
    <div
      class={block}
      style:width
      style:height={`${Math.round(size * 0.75)}px`}
      style:border-radius="3px"
    ></div>
  </div>{/snippet}
<div aria-busy="true" aria-label="Loading playlist" role="status">
  <div
    class="mx-(--body-gutter) mb-10 grid grid-cols-[auto_1fr] items-end gap-x-[34px] pt-[52px] max-sm:grid-cols-[1fr] max-sm:justify-items-center max-sm:gap-y-4 max-sm:pt-4"
    aria-hidden="true"
  >
    <div
      class={`${block} w-[270px] max-lg:w-[220px] max-sm:w-[min(270px,70vw)] aspect-square rounded-artwork-lg`}
    ></div>
    <div class="flex flex-col pb-1 max-sm:items-center">
      {@render line('260px', 32, 26)}{@render line('180px', 32, 26)}
      <div class="mt-1">{@render line('90px', 15, 12)}</div>
      <div class="mt-[38px] w-full">
        {@render line('min(440px, 100%)', 18)}{@render line('min(380px, 90%)', 18)}
      </div>
      <div class="mt-3.5 flex gap-3">
        <div class={`${block} h-9 w-[100px] rounded-[24px]`}></div>
        <div class={`${block} h-9 w-[100px] rounded-[24px]`}></div>
      </div>
    </div>
  </div>
  <div class="mx-(--body-gutter)" aria-hidden="true">
    {#each Array(10) as _, i}<div
        class="grid h-14 grid-cols-[52px_1fr_auto] items-center border-t-[0.5px] border-t-divider last:border-b-[0.5px] last:border-b-divider"
      >
        <div class={`${block} size-10 rounded-artwork-sm`}></div>
        {@render line(`${30 + ((i * 37) % 35)}%`)}
        <div class="mr-[35px]">{@render line('30px')}</div>
      </div>{/each}
  </div>
</div>
