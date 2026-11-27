<script lang="ts">
  import { useArtworkCache } from '@/desktop/useArtworkCache';
  import { sizedArtwork } from '@/lib/artwork';
  import { useWindowMemory } from '@/lib/memoryManager';
  import { observe } from '@/lib/reactivity.svelte';
  import { skeletonBlock } from './skeleton';
  let {
    url = null,
    title = '',
    size = 200,
    maxPixels = 226,
    aspect = 1,
    radius = undefined,
    eager = false,
  }: {
    url?: string | null;
    title?: string;
    size?: number;
    maxPixels?: number;
    aspect?: number;
    radius?: string | number;
    eager?: boolean;
  } = $props();
  let attempt = $state(0),
    loaded = $state(false),
    failed = $state(false),
    skeletonVisible = $state(true);
  let retry: ReturnType<typeof setTimeout> | undefined;
  const memory = observe(useWindowMemory);
  const suspended = $derived(memory.current.imagesSuspended);
  const sized = $derived(url ? sizedArtwork(url, size, aspect, maxPixels) : null);
  const original = $derived(attempt >= 2 || sized === url ? url : sized);
  const cached = useArtworkCache(() => original);
  const shown = $derived(attempt > 0 ? original : cached.current);
  $effect(() => {
    url;
    size;
    aspect;
    attempt = 0;
    failed = false;
    skeletonVisible = true;
    return () => clearTimeout(retry);
  });
  $effect(() => {
    shown;
    suspended;
    loaded = false;
    skeletonVisible = true;
  });
  $effect(() => {
    if (loaded && skeletonVisible) {
      const timer = setTimeout(() => {
        skeletonVisible = false;
      }, 450);
      return () => clearTimeout(timer);
    }
  });
  function releaseImage(node: HTMLImageElement) {
    return {
      destroy() {
        node.removeAttribute('src');
      },
    };
  }
  function fail() {
    if (attempt === 0)
      retry = setTimeout(() => {
        loaded = false;
        skeletonVisible = true;
        attempt = 1;
      }, 1500);
    else if (attempt === 1 && shown !== url) {
      loaded = false;
      skeletonVisible = true;
      attempt = 2;
    } else failed = true;
  }
</script>

<div
  class="artwork relative isolate w-full overflow-hidden bg-joe artwork-stroke"
  style:aspect-ratio={aspect}
  style:border-radius={typeof radius === 'number' ? `${radius}px` : radius}
>
  {#if shown && !failed && !suspended}{#key `${shown}#${attempt}`}
      <img
        use:releaseImage
        class="absolute inset-0 size-full object-cover opacity-0 transition-opacity duration-250 ease-in data-loaded:opacity-100"
        data-loaded={loaded || undefined}
        src={shown}
        alt={title}
        width={size}
        height={size}
        loading={eager ? 'eager' : 'lazy'}
        decoding="async"
        referrerpolicy="no-referrer"
        draggable="false"
        onload={() => (loaded = true)}
        onerror={fail}
      />
    {/key}{/if}
  {#if url && skeletonVisible && !failed && !suspended}<div
      class={`${skeletonBlock} pointer-events-none absolute inset-0 rounded-[inherit] transition-opacity duration-350 ease-out ${
        loaded ? 'opacity-0' : 'opacity-100'
      }`}
      aria-hidden="true"
      ontransitionend={(event) => {
        if (event.propertyName === 'opacity' && loaded) skeletonVisible = false;
      }}
    ></div>{/if}
</div>
