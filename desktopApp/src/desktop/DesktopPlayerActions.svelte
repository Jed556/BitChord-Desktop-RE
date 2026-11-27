<script lang="ts">
  import { Headphones, Monitor, Speaker } from 'lucide-svelte';
  import { fade } from 'svelte/transition';
  import PlayerActionIcon from '@/components/icons/PlayerActionIcon.svelte';
  import Earphones from '@/components/icons/Earphones.svelte';
  import { controlsLocked, party, useParty } from '@/party/listenTogether';
  import { usePlayer } from '@/state/player';
  import { useDesktopPreferences, usePlatformStatus } from './preferences';
  import { currentOutputKind, outputName, useAudioOutput } from './audioOutput';
  import { readableStore } from '@/lib/reactivity.svelte';

  export type PlayerPane = 'main' | 'lyrics' | 'queue';

  let {
    pane,
    onPane,
    onOutput,
    onParty,
    reduced = false,
  }: {
    pane: PlayerPane;
    onPane: (pane: PlayerPane) => void;
    onOutput: () => void;
    onParty: () => void;
    reduced?: boolean;
  } = $props();

  const playerStore = readableStore(usePlayer);
  const partyStore = readableStore(useParty);
  const preferencesStore = readableStore(useDesktopPreferences);
  const platformStatus = readableStore(usePlatformStatus);
  const audioOutputStore = readableStore(useAudioOutput);

  const player = $derived($playerStore);
  const members = $derived($partyStore.members);
  const code = $derived($partyStore.code);
  const partyAutoplay = $derived($partyStore.playback.autoplayEnabled);
  const locked = $derived(controlsLocked($partyStore));
  const autoplay = $derived(code ? partyAutoplay : player.autoplay);
  const queueOpen = $derived(pane === 'queue');
  const repeatLabel = $derived(
    player.repeat === 'one' ? 'Repeat one' : player.repeat === 'all' ? 'Repeat all' : 'Repeat off',
  );

  // track reactive dependencies
  const deviceName = $derived.by(() => {
    void $preferencesStore.values;
    void $platformStatus.status;
    return outputName();
  });
  const outputKind = $derived.by(() => {
    void $preferencesStore.values;
    void $platformStatus.status;
    void $audioOutputStore.devices;
    return currentOutputKind();
  });

  const host = $derived(members.find((m) => m.isHost)?.displayName.split(' ')[0]);
  const caption = $derived(code ? (host ? `${host}'s Jam` : 'Listen Together') : deviceName);

  const toggle = (next: PlayerPane) => onPane(pane === next ? 'main' : next);
  // Match mobile's tap windows while queue edits / suggestions are in flight.
  let lastShuffle = -Infinity;
  let lastAutoplay = -Infinity;
  function toggleShuffle() {
    const now = performance.now();
    if (locked || now - lastShuffle < 400) return;
    lastShuffle = now;
    usePlayer.getState().toggleShuffle();
  }
  function toggleAutoplay() {
    const now = performance.now();
    if (locked || now - lastAutoplay < 700) return;
    lastAutoplay = now;
    if (code) party.setAutoplay(!partyAutoplay);
    else usePlayer.getState().setAutoplay(!player.autoplay);
  }
</script>

<div class="desktop-player-actions" data-reduced-motion={reduced || undefined}>
  <div class="desktop-sleeve-actions" class:is-queue-open={queueOpen}>
    <div class="desktop-action-row">
      <button
        class="desktop-player-action desktop-lyrics-action"
        aria-label={pane === 'lyrics' ? 'Close lyrics' : 'Lyrics'}
        title="Lyrics"
        aria-pressed={pane === 'lyrics'}
        onclick={() => toggle('lyrics')}
      >
        <PlayerActionIcon name="lyrics" size={26} active={pane === 'lyrics'} />
      </button>
      <div class="desktop-action-capsule" class:is-queue-modes={queueOpen}>
        <div
          class="desktop-capsule-content desktop-queue-modes"
          inert={!queueOpen}
          role="group"
          aria-label="Queue playback modes"
        >
          <button
            aria-label={player.shuffle ? 'Shuffle on' : 'Shuffle off'}
            title={player.shuffle ? 'Shuffle on' : 'Shuffle off'}
            aria-pressed={player.shuffle}
            disabled={locked}
            onclick={toggleShuffle}
          >
            <PlayerActionIcon name="shuffle" />
          </button>
          <button
            aria-label={repeatLabel}
            title={repeatLabel}
            aria-pressed={player.repeat !== 'off'}
            disabled={locked}
            onclick={() => usePlayer.getState().cycleRepeat()}
          >
            {#key player.repeat === 'one'}
              <span class="desktop-mode-glyph" transition:fade={{ duration: reduced ? 0 : 200 }}>
                {#if player.repeat === 'one'}<span class="desktop-repeat-one">1</span>
                {:else}<PlayerActionIcon name="repeat" />{/if}
              </span>
            {/key}
          </button>
          <button
            aria-label={autoplay ? 'AutoPlay on' : 'AutoPlay off'}
            title={autoplay ? 'AutoPlay on' : 'AutoPlay off'}
            aria-pressed={autoplay}
            disabled={locked}
            onclick={toggleAutoplay}
          >
            <PlayerActionIcon name="autoplay" />
          </button>
        </div>
        <div
          class="desktop-capsule-content desktop-output-modes"
          inert={queueOpen}
          role="group"
          aria-label="Output and Listen Together"
        >
          <button aria-label="Audio output" title="Audio output" onclick={onOutput}>
            {#key `${outputKind}:${deviceName}`}
              <span class="desktop-mode-glyph" transition:fade={{ duration: reduced ? 0 : 200 }}>
                {#if /earphones|earbuds|airpods|buds/i.test(deviceName)}<Earphones size={23} />
                {:else if outputKind === 'headphones'}<Headphones size={23} />
                {:else if outputKind === 'hdmi'}<Monitor size={21} />
                {:else}<Speaker size={23} />{/if}
              </span>
            {/key}
          </button>
          <button
            aria-label={code ? `Listen Together · ${members.length} members` : 'Listen Together'}
            title="Listen Together"
            aria-pressed={Boolean(code)}
            onclick={onParty}
          >
            <PlayerActionIcon name="person" size={22} />
            {#if code}<span class="desktop-party-count">{members.length}</span>{/if}
          </button>
        </div>
      </div>
      <button
        class="desktop-player-action desktop-queue-action"
        aria-label={pane === 'queue' ? 'Close queue' : 'Up Next'}
        title="Queue"
        aria-pressed={pane === 'queue'}
        onclick={() => toggle('queue')}
      >
        <PlayerActionIcon name="queue" size={26} active={pane === 'queue'} />
      </button>
    </div>
  </div>
  <button class="desktop-output-caption" title={caption} onclick={code ? onParty : onOutput}>
    {caption}
  </button>
</div>
