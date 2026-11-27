<script lang="ts">
  import { fade } from 'svelte/transition';
  import MotionArtwork from '@/components/music/MotionArtwork.svelte';

  let {
    url,
    playing = true,
    reduced = false,
    dimmed = false,
    onReadyChange,
  }: {
    url: string;
    playing?: boolean;
    reduced?: boolean;
    dimmed?: boolean;
    onReadyChange?: (ready: boolean) => void;
  } = $props();

  let ready = $state(false);

  $effect(() => {
    void url;
    ready = false;
  });

  $effect(() => {
    onReadyChange?.(ready);
    return () => onReadyChange?.(false);
  });
</script>

<div
  class="pointer-events-none absolute inset-0 -z-1 overflow-hidden opacity-0 transition-opacity {reduced
    ? 'duration-0'
    : 'duration-700'} ease-out data-ready:opacity-100"
  data-ready={ready || undefined}
  data-spotify-canvas-backdrop
  aria-hidden="true"
  out:fade={{ duration: reduced ? 0 : 400 }}
>
  <MotionArtwork
    motion={{ url }}
    {playing}
    onReadyChange={(next) => (ready = next)}
    class="size-full object-cover"
  />
  <div
    class="absolute inset-0 transition-colors duration-300 ease-out {dimmed
      ? 'bg-black/60'
      : 'bg-black/45'}"
  ></div>
</div>
