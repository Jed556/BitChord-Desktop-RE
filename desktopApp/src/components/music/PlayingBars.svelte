<script lang="ts">
  import { useDocumentVisible, useWindowFocused } from '@/lib/documentVisibility.svelte';
  import { observe } from '@/lib/reactivity.svelte';
  import { useUi } from '@/state/ui';

  let {
    playing = true,
    class: className = '',
  }: {
    playing?: boolean;
    class?: string;
  } = $props();

  const docVisible = useDocumentVisible();
  const windowFocused = useWindowFocused();
  const ui = observe(useUi);
  const paused = $derived(
    !playing || !docVisible.current || !windowFocused.current || ui.current.fullScreen,
  );
</script>

<div
  class={`playing-bars-plate ${className}`}
  role="img"
  aria-label="Now playing"
  aria-hidden="true"
>
  <div class="playing-bars" class:paused={paused}>
    <span class="playing-bar"></span>
    <span class="playing-bar"></span>
    <span class="playing-bar"></span>
  </div>
</div>

<style>
  .playing-bars-plate {
    width: 24px;
    height: 24px;
    border-radius: 6px;
    background-color: rgb(0 0 0 / 0.52);
    display: grid;
    place-items: center;
    pointer-events: none;
    user-select: none;
    contain: strict;
  }

  .playing-bars {
    display: flex;
    align-items: flex-end;
    gap: 2px;
    height: 14px;
  }

  .playing-bar {
    width: 3px;
    height: 14px;
    border-radius: 2px;
    background-color: #ffffff;
    transform-origin: bottom;
    will-change: transform;
  }

  .playing-bar:nth-child(1) {
    transform: scaleY(0.3786);
    animation: search-playing-bar-1 520ms ease-in-out infinite alternate;
  }

  .playing-bar:nth-child(2) {
    transform: scaleY(0.7786);
    animation: search-playing-bar-2 650ms ease-in-out infinite alternate;
  }

  .playing-bar:nth-child(3) {
    transform: scaleY(0.5214);
    animation: search-playing-bar-3 780ms ease-in-out infinite alternate;
  }

  .playing-bars.paused .playing-bar {
    animation-play-state: paused;
  }

  @keyframes search-playing-bar-1 {
    0% {
      transform: scaleY(0.3786);
    }
    100% {
      transform: scaleY(1);
    }
  }

  @keyframes search-playing-bar-2 {
    0% {
      transform: scaleY(0.7786);
    }
    100% {
      transform: scaleY(1);
    }
  }

  @keyframes search-playing-bar-3 {
    0% {
      transform: scaleY(0.5214);
    }
    100% {
      transform: scaleY(1);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .playing-bar {
      animation: none !important;
    }
  }
</style>
