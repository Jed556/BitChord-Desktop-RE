<script lang="ts">
  import MoreHorizontal from 'lucide-svelte/icons/ellipsis';
  import type { Track } from '@/data/music/types';
  import Menu from '@/components/Menu.svelte';
  import TrackMenuContent from './TrackMenuContent.svelte';
  import SongInfoDialog from '@/desktop/SongInfoDialog.svelte';
  import { TRACK_MENU_CONTEXT_EVENT, type TrackMenuPoint } from './trackMenuContext';
  let {
    track,
    onRemove,
    queueIndex,
    class: className = '',
  }: {
    track: Track;
    onRemove?: (track: Track) => Promise<void>;
    queueIndex?: number;
    class?: string;
  } = $props();
  let anchor = $state<HTMLElement | null>(null),
    point = $state<TrackMenuPoint | null>(null),
    trigger = $state<HTMLButtonElement>(),
    infoOpen = $state(false);
  const close = () => {
    anchor = null;
    point = null;
    trigger?.focus({ preventScroll: true });
  };
  $effect(() => {
    const button = trigger;
    if (!button) return;
    const onContextOpen = (event: Event) => {
      const detail = (event as CustomEvent<TrackMenuPoint>).detail;
      if (!detail) return;
      anchor = button;
      point = detail;
    };
    button.addEventListener(TRACK_MENU_CONTEXT_EVENT, onContextOpen);
    return () => button.removeEventListener(TRACK_MENU_CONTEXT_EVENT, onContextOpen);
  });
</script>

<button
  bind:this={trigger}
  class={className}
  aria-label={`More options for ${track.title}`}
  title="More options"
  aria-haspopup="menu"
  aria-expanded={anchor !== null}
  data-open={anchor !== null || undefined}
  data-track-menu-trigger
  onclick={(event) => {
    event.stopPropagation();
    point = null;
    anchor = anchor ? null : event.currentTarget;
  }}
  ondblclick={(event) => event.stopPropagation()}
  ><MoreHorizontal size={18} strokeWidth={2} /></button
>
{#if anchor}<Menu {anchor} {point} onClose={close} label={track.title}
    ><TrackMenuContent
      {onRemove}
      {track}
      {queueIndex}
      onClose={close}
      onOpenInfo={() => {
        trigger?.focus();
        infoOpen = true;
      }}
    /></Menu
  >{/if}
{#if infoOpen}<SongInfoDialog {track} onClose={() => (infoOpen = false)} />{/if}
