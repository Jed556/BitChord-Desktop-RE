<script lang="ts">
  import { claimVideoSurface, type VideoFit } from '@/state/video';

  let {
    fit = 'cover',
    class: className = '',
  }: {
    fit?: VideoFit;
    class?: string;
  } = $props();

  let host = $state<HTMLDivElement>();

  $effect(() => {
    if (host) {
      return claimVideoSurface(host, fit);
    }
  });
</script>

<div bind:this={host} class={className} aria-hidden="true"></div>
