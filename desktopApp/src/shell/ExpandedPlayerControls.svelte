<script lang="ts">
  import type { Snippet } from 'svelte';
  import Spinner from '@/components/common/Spinner.svelte';
  import TransportIcon from '@/components/icons/Transport.svelte';
  import { useScrubber } from './useScrubber';
  import { usePlayer } from '@/state/player';
  import { readableStore } from '@/lib/reactivity.svelte';
  import MixWindowHighlight from './MixWindowHighlight.svelte';

  let {
    quality,
    threeButton = true,
    active = true,
  }: {
    quality?: Snippet;
    threeButton?: boolean;
    active?: boolean;
  } = $props();

  const scrubber = useScrubber({ active: () => active });
  const playerStore = readableStore(usePlayer);

  const hasTrack = $derived($playerStore.nowPlaying !== null);
  const playing = $derived($playerStore.status === 'playing' || $playerStore.status === 'buffering');
  const loading = $derived($playerStore.status === 'loading' || $playerStore.status === 'buffering');
  const hasNext = $derived(
    $playerStore.index + 1 < $playerStore.queue.length ||
      $playerStore.repeat !== 'off' ||
      ($playerStore.autoplay && $playerStore.index >= 0)
  );
  const shuffle = $derived($playerStore.shuffle);
  const repeat = $derived($playerStore.repeat);

  const transportBtn =
    'grid place-items-center rounded-full transition-[background-color,color,scale] duration-100 ease-in enabled:active:scale-90 disabled:opacity-40';
  const toggleBtn = `${transportBtn} size-9 text-tertiary enabled:hover:bg-quinary aria-pressed:text-primary`;
  const transportColor = 'text-white/70 enabled:hover:text-white enabled:focus-visible:text-white';
  const skipBtn = `${transportBtn} size-12 ${transportColor}`;
</script>

<!-- Expanded Scrubber -->
<div class="group/scrub mt-1.5" data-dragging={scrubber.dragging || undefined}>
  <div
    class="group/hit flex h-4 cursor-pointer touch-none items-center"
    data-no-player-drag
    {...scrubber.handlers}
  >
    <div
      class="relative flex-1 overflow-hidden rounded-full bg-quaternary transition-[height] duration-150"
      style="height: {scrubber.active ? 8 : 6}px;"
      aria-hidden="true"
    >
      <MixWindowHighlight />
      <div
        bind:this={scrubber.bar.current}
        class="absolute inset-y-0 left-0 w-full origin-left bg-secondary [transform:scaleX(var(--progress))] transition-[background-color] duration-120 ease-in [--progress:0] group-hover/hit:bg-primary group-data-dragging/scrub:bg-primary"
      ></div>
    </div>
  </div>
  <div class="relative mt-0.5 flex justify-between type-[500_11px/14px] tabular-nums text-tertiary">
    <span bind:this={scrubber.elapsed.current}></span>
    {#if quality}
      <span bind:this={scrubber.qualityLabel.current} class="desktop-stream-quality">
        {@render quality()}
      </span>
    {/if}
    <span
      bind:this={scrubber.mixLabel.current}
      class="pointer-events-none absolute inset-x-0 text-center text-secondary opacity-0"
      aria-hidden="true"
    >
      Mixing
    </span>
    <span bind:this={scrubber.remaining.current}></span>
  </div>
</div>

<!-- Expanded Transport Controls -->
<div class={`desktop-expanded-transport${threeButton ? ' is-three-button' : ''}`}>
  {#if !threeButton}
    <button
      class={toggleBtn}
      aria-label="Shuffle"
      title="Shuffle"
      aria-pressed={shuffle}
      onclick={() => usePlayer.getState().toggleShuffle()}
    >
      <TransportIcon name="ShuffleIcon" size={30} />
    </button>
  {/if}
  <button
    class={skipBtn}
    disabled={!hasTrack}
    aria-label="Previous"
    title="Previous"
    onclick={() => usePlayer.getState().previous()}
  >
    <TransportIcon name="BackwardIcon" size={40} />
  </button>
  <button
    class={`${transportBtn} size-14 ${transportColor}`}
    disabled={!hasTrack || loading}
    aria-busy={loading}
    aria-label={loading ? 'Loading song' : playing ? 'Pause' : 'Play'}
    title={loading ? 'Loading song' : playing ? 'Pause' : 'Play'}
    onclick={() => usePlayer.getState().togglePlay()}
  >
    {#if loading}
      <Spinner size={32} aria-hidden="true" />
    {:else if playing}
      <TransportIcon name="PauseIcon" size={48} />
    {:else}
      <TransportIcon name="PlayIcon" size={48} />
    {/if}
  </button>
  <button
    class={skipBtn}
    disabled={!hasTrack || !hasNext}
    aria-label="Next"
    title="Next"
    onclick={() => usePlayer.getState().next()}
  >
    <TransportIcon name="ForwardIcon" size={40} />
  </button>
  {#if !threeButton}
    <button
      class={toggleBtn}
      aria-label={repeat === 'one' ? 'Repeat one' : repeat === 'all' ? 'Repeat all' : 'Repeat'}
      title={repeat === 'one' ? 'Repeat one' : repeat === 'all' ? 'Repeat all' : 'Repeat'}
      aria-pressed={repeat !== 'off'}
      onclick={() => usePlayer.getState().cycleRepeat()}
    >
      <TransportIcon name={repeat === 'one' ? 'RepeatOneIcon' : 'RepeatIcon'} size={30} />
    </button>
  {/if}
</div>
