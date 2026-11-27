<script lang="ts">
  import MotionArtwork from './MotionArtwork.svelte';
  import VideoSurface from './VideoSurface.svelte';
  import { claimPlayerArtwork, providePlayerArtwork } from './playerArtwork';

  let {
    motion = null,
    playing = true,
    priority = 0,
    source = false,
    video = false,
    requestVideo = false,
  }: {
    motion?: { url: string; fallbackUrl?: string | null } | null;
    playing?: boolean;
    priority?: number;
    source?: boolean;
    video?: boolean;
    requestVideo?: boolean;
  } = $props();

  let host = $state<HTMLDivElement>();
  let content = $state<HTMLDivElement>();

  $effect(() => {
    if (host) return claimPlayerArtwork(host, priority);
  });
  $effect(() => {
    if (content) return providePlayerArtwork(content);
  });
</script>

<div
  bind:this={host}
  class="pointer-events-none absolute inset-0 rounded-[inherit]"
  aria-hidden="true"
>
  {#if source}
    <div bind:this={content} class="absolute inset-0 overflow-hidden rounded-[inherit]">
      {#if motion && !video}
        <MotionArtwork
          {motion}
          {playing}
          class="absolute inset-0 size-full rounded-[inherit] object-cover opacity-0 transition-opacity duration-600 ease-in data-ready:opacity-100"
        />
      {/if}
      {#if requestVideo || video}
        <VideoSurface
          class="absolute inset-0 rounded-[inherit] transition-opacity duration-500 ease-out {video
            ? ''
            : 'opacity-0'}"
        />
      {/if}
    </div>
  {/if}
</div>
