<script lang="ts">
  import { Infinity as InfinityIcon, MoreHorizontal, X } from 'lucide-svelte';
  import { fly } from 'svelte/transition';
  import { cubicOut } from 'svelte/easing';
  import Menu from '@/components/Menu.svelte';
  import MenuHeader from '@/components/MenuHeader.svelte';
  import MenuItem from '@/components/MenuItem.svelte';
  import { CROSSFADE_CHOICES, usePlayer } from '@/state/player';
  import { party, useParty } from '@/party/listenTogether';
  import { useUi } from '@/state/ui';
  import { readableStore } from '@/lib/reactivity.svelte';
  import LyricsPanel from './LyricsPanel.svelte';
  import UpNext from './UpNext.svelte';
  import { liquidGlass } from '@/desktop/glass';
  import { useDesktopPreferences } from '@/desktop/preferences';

  const ui = readableStore(useUi);
  const player = readableStore(usePlayer);
  const partyState = readableStore(useParty);
  const preferences = readableStore(useDesktopPreferences);
  const reduced = $derived($preferences.values.reduceAnimation);

  const canClear = $derived($player.queue.length > 1 && $player.index < $player.queue.length - 1);
  const autoplay = $derived($player.autoplay);
  const crossfadeSec = $derived($player.crossfadeSec);
  const automix = $derived($player.automix);
  const inParty = $derived(Boolean($partyState.code));

  let lastPanel = $state<'up-next' | 'lyrics'>($ui.sidePanel ?? 'up-next');
  const activePanel = $derived($ui.sidePanel ?? lastPanel);
  let optionsAnchor = $state<HTMLElement | null>(null);
  $effect(() => {
    if ($ui.sidePanel) {
      lastPanel = $ui.sidePanel;
    }
    if ($ui.sidePanel !== 'up-next') {
      optionsAnchor = null;
    }
  });
</script>

{#if $ui.sidePanel && !$ui.fullScreen}
  <aside
    use:liquidGlass
    class="glass-panel absolute inset-y-0 right-0 z-(--z-web-chrome) flex w-(--side-panel-width) flex-col max-sm:w-full p-4"
    aria-label={activePanel === 'up-next' ? 'Up Next' : 'Lyrics'}
    transition:fly={{ x: '120%', duration: reduced ? 0 : 300, opacity: 1, easing: cubicOut }}
  >
    <div class="flex items-center justify-between gap-2 pb-2 mb-2 border-b border-divider/30">
      <h2 class="truncate type-title-3 font-semibold">
        {activePanel === 'up-next' ? 'Up Next' : 'Lyrics'}
      </h2>
      <div class="flex shrink-0 items-center gap-1">
        {#if activePanel === 'up-next'}
          {#if canClear}
            <button
              class="px-1.5 type-callout font-medium text-key hover:opacity-80 transition-opacity"
              onclick={() => usePlayer.getState().clearUpNext()}
            >
              Clear
            </button>
          {/if}
          <button
            class="grid size-7 place-items-center rounded-full text-secondary hover:bg-quinary aria-pressed:text-key transition-colors"
            aria-label="AutoPlay"
            title="AutoPlay: keep playing similar music when the queue ends"
            aria-pressed={autoplay}
            onclick={() =>
              inParty ? party.setAutoplay(!autoplay) : usePlayer.getState().setAutoplay(!autoplay)}
          >
            <InfinityIcon size={16} strokeWidth={2.4} />
          </button>
          <button
            class="grid size-7 place-items-center rounded-full text-secondary hover:bg-quinary hover:text-primary transition-colors"
            aria-label="Playback options"
            title="Playback options"
            aria-haspopup="menu"
            onclick={(e) => (optionsAnchor = e.currentTarget)}
          >
            <MoreHorizontal size={16} />
          </button>
        {/if}
        <button
          class="grid size-7 place-items-center rounded-full text-secondary hover:bg-quinary hover:text-primary transition-colors"
          aria-label="Close panel"
          onclick={() => useUi.getState().closeSidePanel()}
        >
          <X size={18} />
        </button>
      </div>
    </div>
    {#if optionsAnchor}
      <Menu anchor={optionsAnchor} onClose={() => (optionsAnchor = null)} label="Playback options">
        <MenuHeader>Crossfade</MenuHeader>
        {#each CROSSFADE_CHOICES as seconds}
          <MenuItem
            checked={!automix && crossfadeSec === seconds}
            onSelect={() => {
              optionsAnchor = null;
              usePlayer.getState().setCrossfade(seconds);
            }}
          >
            {seconds === 0 ? 'Off' : `${seconds} seconds`}
          </MenuItem>
        {/each}
        <MenuItem
          checked={automix}
          onSelect={() => {
            optionsAnchor = null;
            usePlayer.getState().setAutomix(true);
          }}
        >
          Automix
        </MenuItem>
      </Menu>
    {/if}
    <div class="flex min-h-0 flex-1 flex-col overflow-hidden">
      {#if activePanel === 'up-next'}
        <UpNext variant="drawer" />
      {:else}
        <LyricsPanel variant="panel" />
      {/if}
    </div>
  </aside>
{/if}
