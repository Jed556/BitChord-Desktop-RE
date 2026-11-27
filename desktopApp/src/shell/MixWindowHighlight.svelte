<script lang="ts">
  import { untrack } from 'svelte';
  import { usePlayer } from '@/state/player';
  import { readableStore } from '@/lib/reactivity.svelte';

  const playerStore = readableStore(usePlayer);

  const automix = $derived($playerStore.automix);
  const mix = $derived($playerStore.automixState?.window ?? null);
  const startsIn = $derived($playerStore.automixState?.startsInSec ?? null);
  const videoId = $derived($playerStore.nowPlaying?.videoId);
  const duration = $derived($playerStore.nowPlaying?.durationSec ?? 0);

  let shown = $state(untrack(() => mix));
  $effect(() => {
    if (mix) shown = mix;
  });

  const visible = $derived(automix && Boolean(mix) && mix?.videoId === videoId && duration > 0);
  const left = $derived(shown && duration > 0 ? Math.max(0, Math.min(1, shown.startSec / duration)) : 0);
  const right = $derived(shown && duration > 0 ? Math.max(left, Math.min(1, shown.endSec / duration)) : 0);
  const blending = $derived(startsIn !== null && startsIn <= 0);
</script>

{#if shown && duration > 0}
  <div
    class="pointer-events-none absolute inset-y-0 transition-opacity duration-500"
    style="left: {left * 100}%; width: {(right - left) * 100}%; opacity: {visible && !blending ? 1 : 0};"
    aria-hidden="true"
  >
    <div
      class="size-full bg-tertiary"
      style="-webkit-mask-image: linear-gradient(to right, transparent, #000 30%, #000 70%, transparent); mask-image: linear-gradient(to right, transparent, #000 30%, #000 70%, transparent);"
    ></div>
  </div>
{/if}
