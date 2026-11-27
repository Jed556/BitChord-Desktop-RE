<script lang="ts">
  import { playerDrag } from './playerDrag';
  let {
    button = $bindable<HTMLButtonElement | null>(null),
    disabled = false,
    ondrag,
    onrelease,
    onclose,
  }: {
    button?: HTMLButtonElement | null;
    disabled?: boolean;
    ondrag: (distance: number) => void;
    onrelease: (dismiss: boolean) => void;
    onclose: () => void;
  } = $props();
</script>

<button
  bind:this={button}
  class="desktop-player-drag-handle desktop-player-collapse"
  aria-label="Close player"
  title="Close player"
  use:playerDrag={{ handle: true, disabled, ondrag, onrelease, onclose }}
>
  <span></span>
</button>
