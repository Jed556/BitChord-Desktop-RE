<script lang="ts">
  import Menu from '@/components/Menu.svelte';
  import MenuItem from '@/components/MenuItem.svelte';
  import { qualityLabel, setVideoQuality, useVideo } from '@/state/video';
  import { readableStore } from '@/lib/reactivity.svelte';
  import { liquidGlass } from '@/desktop/glass';

  let {
    class: className = '',
    placement = 'below-end',
  }: {
    class?: string;
    placement?: 'above-start' | 'below-end' | 'below-center';
  } = $props();

  const videoStore = readableStore(useVideo);
  const heights = $derived($videoStore.heights);
  const quality = $derived($videoStore.quality);
  const activeHeight = $derived($videoStore.activeHeight);

  let anchor = $state<HTMLElement | null>(null);
  const close = () => (anchor = null);

  const selected = $derived(
    quality === 'auto' || !heights.includes(quality) ? activeHeight : quality,
  );
  const label = $derived(selected ? qualityLabel(selected) : 'Auto');
</script>

{#if heights.length >= 2}
  <button
    use:liquidGlass
    class={`grid h-7 min-w-11 place-items-center overflow-hidden rounded-[8px] bg-white/10 px-2 [backdrop-filter:saturate(1.8)_blur(18px)] [interpolate-size:allow-keywords] [transition:width_0.3s_ease,background-color_0.1s_ease-in,opacity_0.3s_ease] hover:bg-white/20 ${className}`}
    aria-haspopup="menu"
    aria-label={`Video quality: ${quality === 'auto' ? `Auto (${label})` : label}`}
    title={`Video quality: ${quality === 'auto' ? `Auto (${label})` : label}`}
    onclick={(event) => (anchor = event.currentTarget)}
  >
    <span
      class="animate-morph type-[700_11px/14px] tracking-[0.04em] text-white/70 tabular-nums mix-blend-plus-lighter motion-reduce:animate-none"
    >
      {label}
    </span>
  </button>
  {#if anchor}
    <Menu {anchor} {placement} onClose={close} label="Video quality">
      <MenuItem
        checked={quality === 'auto'}
        onSelect={() => {
          close();
          setVideoQuality('auto');
        }}
      >
        Auto
      </MenuItem>
      {#each heights as height}
        <MenuItem
          checked={quality !== 'auto' && selected === height}
          onSelect={() => {
            close();
            setVideoQuality(height);
          }}
        >
          {qualityLabel(height)}
        </MenuItem>
      {/each}
    </Menu>
  {/if}
{/if}
