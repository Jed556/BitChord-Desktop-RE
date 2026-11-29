<script lang="ts">
  import { useScrubber, clock } from './useScrubber';
  import { usePlayer, getPlayhead } from '@/state/player';
  import { useUi } from '@/state/ui';
  import { readableStore } from '@/lib/reactivity.svelte';
  import MixWindowHighlight from './MixWindowHighlight.svelte';

  const ui = readableStore(useUi),
    scrubber = useScrubber({ active: () => !$ui.fullScreen }),
    player = readableStore(usePlayer);
  const time =
    'pointer-events-none absolute bottom-[9px] type-[600_11px/13px] tabular-nums text-primary opacity-0 transition-opacity group-hover/scrub:opacity-100 group-data-dragging/scrub:opacity-100';
  function key(event: KeyboardEvent) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const duration = $player.nowPlaying?.durationSec ?? 0,
      current = getPlayhead()?.sec ?? 0;
    usePlayer
      .getState()
      .seek(
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? duration
            : Math.max(0, Math.min(duration, current + (event.key === 'ArrowLeft' ? -5 : 5))),
      );
  }
</script>

<div
  class="group/scrub absolute inset-x-0 bottom-0 h-3.5 cursor-pointer touch-none"
  data-scrubber
  data-dragging={scrubber.dragging || undefined}
  {...scrubber.handlers}
  role="slider"
  tabindex="0"
  aria-label="Seek"
  aria-valuemin="0"
  aria-valuemax={$player.nowPlaying?.durationSec ?? 0}
  aria-valuenow={getPlayhead()?.sec ?? 0}
  onkeydown={key}
>
  <span bind:this={scrubber.elapsed.current} class={`${time} left-0`}>0:00</span><span
    bind:this={scrubber.remaining.current}
    class={`${time} right-0`}>-{clock($player.nowPlaying?.durationSec ?? 0)}</span
  >
  <div
    class="absolute inset-x-0 overflow-hidden rounded-full bg-quaternary transition-[height,bottom] duration-150"
    style:height={scrubber.active ? '4px' : '2px'}
    style:bottom={scrubber.active ? '1px' : '2px'}
    aria-hidden="true"
  >
    <MixWindowHighlight />
    <div
      bind:this={scrubber.bar.current}
      class="absolute inset-y-0 left-0 w-full origin-left bg-secondary [transform:scaleX(var(--progress))] transition-[background-color] duration-100 ease-in [--progress:0] group-hover/scrub:bg-primary group-data-dragging/scrub:bg-primary"
    ></div>
  </div>
</div>
