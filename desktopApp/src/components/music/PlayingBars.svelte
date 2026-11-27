<script lang="ts">
  let {
    playing = true,
    class: className = '',
  }: {
    playing?: boolean;
    class?: string;
  } = $props();
</script>

<div
  class={`playing-bars-plate ${className}`}
  role="img"
  aria-label="Now playing"
  aria-hidden="true"
>
  <div class="playing-bars" class:paused={!playing}>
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
    border-radius: 2px;
    background-color: #ffffff;
    will-change: height;
  }

  .playing-bar:nth-child(1) {
    height: 5.3px;
    animation: search-playing-bar-1 520ms ease-in-out infinite alternate;
  }

  .playing-bar:nth-child(2) {
    height: 10.9px;
    animation: search-playing-bar-2 650ms ease-in-out infinite alternate;
  }

  .playing-bar:nth-child(3) {
    height: 7.3px;
    animation: search-playing-bar-3 780ms ease-in-out infinite alternate;
  }

  .playing-bars.paused .playing-bar {
    animation-play-state: paused;
  }

  @keyframes search-playing-bar-1 {
    0% {
      height: 5.3px;
    }
    100% {
      height: 14px;
    }
  }

  @keyframes search-playing-bar-2 {
    0% {
      height: 10.9px;
    }
    100% {
      height: 14px;
    }
  }

  @keyframes search-playing-bar-3 {
    0% {
      height: 7.3px;
    }
    100% {
      height: 14px;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .playing-bar {
      animation: none !important;
    }
  }
</style>
