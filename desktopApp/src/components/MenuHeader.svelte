<script lang="ts">
  import type { Snippet } from 'svelte';
  let { children }: { children?: Snippet } = $props();
</script>

<div class="px-2 pt-1.5 pb-1 type-subhead-emphasized text-secondary">
  {#if children}
    {@render children()}
  {/if}
</div>
