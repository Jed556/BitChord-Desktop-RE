<script lang="ts">
  import { Minus, Square, X } from 'lucide-svelte';
  import { invoke, desktop } from '@/desktop/api';
  import { handleWindowDrag } from '@/desktop/windowDrag';
  import { useUi } from '@/state/ui';
  import { readableStore } from '@/lib/reactivity.svelte';
  import { portal } from '@/lib/portal';

  const ui = readableStore(useUi);
  const expanded = $derived($ui.fullScreen);

  const action = (action: string) => {
    void invoke('desktop_window', { action }).catch(console.error);
  };
</script>

<div class="desktop-titlebar-background" aria-hidden="true"></div>
<div class="desktop-titlebar{expanded ? ' desktop-player-titlebar' : ''}">
  <div class="desktop-drag" role="presentation" onmousedown={handleWindowDrag}></div>
  {#if expanded}
    <span class="desktop-player-drag-gap" aria-hidden="true"></span>
    <div class="desktop-drag" role="presentation" onmousedown={handleWindowDrag}></div>
  {/if}
  {#if !expanded}
    <div class="desktop-caption-buttons">
      <button aria-label="Minimize window" title="Minimize" onclick={() => action('minimize')}
        ><Minus size={14} /></button
      ><button
        aria-label="Maximize or restore window"
        title="Maximize"
        onclick={() => action('maximize')}><Square size={11} /></button
      ><button
        aria-label="Close window"
        title="Close"
        class="desktop-caption-close"
        onclick={() => action('close')}><X size={15} /></button
      >
    </div>
  {/if}
</div>

{#if expanded}
  <div class="desktop-caption-buttons desktop-player-caption-buttons" use:portal>
    <button aria-label="Minimize window" title="Minimize" onclick={() => action('minimize')}
      ><Minus size={14} /></button
    ><button
      aria-label="Maximize or restore window"
      title="Maximize"
      onclick={() => action('maximize')}><Square size={11} /></button
    ><button
      aria-label="Close window"
      title="Close"
      class="desktop-caption-close"
      onclick={() => action('close')}><X size={15} /></button
    >
  </div>
{/if}
