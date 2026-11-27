<script lang="ts">
  import { untrack, type Snippet } from 'svelte';
  import { fade } from 'svelte/transition';
  import { cubicIn, cubicOut } from 'svelte/easing';
  import type { PlayerPane } from './DesktopPlayerActions.svelte';

  let {
    pane,
    reduced,
    children,
  }: {
    pane: PlayerPane;
    reduced: boolean;
    children: Snippet<[PlayerPane]>;
  } = $props();

  let displayed = $state(untrack(() => pane));
  let exiting = $state(false);

  $effect(() => {
    if (reduced) {
      displayed = pane;
      exiting = false;
    } else if (pane !== displayed) {
      exiting = true;
    }
  });

  function showSelected() {
    // Read the latest selection so quick clicks never reveal an obsolete pane.
    displayed = pane;
    exiting = false;
  }
</script>

{#if !exiting}
  <div
    class="flex min-h-0 min-w-0 flex-1"
    in:fade={{ duration: reduced ? 0 : 200, easing: cubicOut }}
    out:fade={{ duration: reduced ? 0 : 140, easing: cubicIn }}
    onoutroend={showSelected}
  >
    {@render children(displayed)}
  </div>
{/if}
