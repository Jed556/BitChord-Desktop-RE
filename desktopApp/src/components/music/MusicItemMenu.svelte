<script lang="ts">
  import { untrack } from 'svelte';
  import Menu from '@/components/Menu.svelte';
  import type { Track } from '@/data/music/types';
  import SongInfoDialog from '@/desktop/SongInfoDialog.svelte';
  import EntityMenuContent from './EntityMenuContent.svelte';
  import { toTrack } from './play';
  import TrackMenuContent from './TrackMenuContent.svelte';
  import type { MusicMenuState } from './trackMenuContext';

  let {
    menu,
    allowPin = false,
    onClose,
  }: {
    menu: MusicMenuState | null;
    allowPin?: boolean;
    onClose: () => void;
  } = $props();

  let infoTrack = $state<Track | null>(null);

  function resolveTrack(state: MusicMenuState): Track | null {
    return state.target.kind === 'item' &&
      ['song', 'video', 'episode'].includes(state.target.item.kind)
      ? toTrack(state.target.item)
      : null;
  }

  function menuLabel(state: MusicMenuState): string {
    return state.target.kind === 'item'
      ? state.target.item.title
      : state.target.kind === 'top-pick'
        ? state.target.pick.title
        : state.target.label;
  }
</script>

{#if menu}
  {#key menu}
    {@const activeMenu = untrack(() => menu)}
    {#if activeMenu}
      {@const track = resolveTrack(activeMenu)}
      <Menu
        anchor={activeMenu.opener}
        point={activeMenu.point}
        {onClose}
        label={menuLabel(activeMenu)}
      >
        {#if track}
          <TrackMenuContent
            {track}
            {onClose}
            onOpenInfo={(selectedTrack) => {
              infoTrack = selectedTrack;
            }}
          />
        {:else}
          <EntityMenuContent target={activeMenu.target} {allowPin} {onClose} />
        {/if}
      </Menu>
    {/if}
  {/key}
{/if}

{#if infoTrack}
  <SongInfoDialog track={infoTrack} onClose={() => (infoTrack = null)} />
{/if}
