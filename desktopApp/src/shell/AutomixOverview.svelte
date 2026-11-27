<script lang="ts">
  import Modal from '@/components/Modal.svelte';
  import { readableStore } from '@/lib/reactivity.svelte';
  import { usePlayer } from '@/state/player';
  import { useAutomixSettings } from '@/playback/automix/settings';
  import type { AutomixOverviewDeck } from '@/playback/automix/engine/autodj';
  import { describeAutomix } from './automixStats';
  import AutomixDeckHeader from './AutomixDeckHeader.svelte';
  import AutomixWaveforms from './AutomixWaveforms.svelte';

  let { onClose }: { onClose: () => void } = $props();
  const player = readableStore(usePlayer),
    settings = readableStore(useAutomixSettings);
  let timedOut = $state(false);
  const next = $derived(
    $player.queue[$player.index + 1] ?? ($player.repeat === 'all' ? $player.queue[0] : undefined),
  );
  const snapshot = $derived($player.automixState);
  const live = $derived(
    snapshot?.state === 'scheduled' && snapshot.startsInSec !== null && snapshot.startsInSec <= 0,
  );
  const overview = $derived(
    $player.automix &&
      snapshot?.overview &&
      ((snapshot.currentKey === $player.nowPlaying?.videoId &&
        snapshot.nextKey === next?.track.videoId) ||
        (live &&
          snapshot.nextKey === $player.nowPlaying?.videoId &&
          snapshot.currentKey ===
            (
              $player.queue[$player.index - 1] ??
              ($player.repeat === 'all' ? $player.queue.at(-1) : undefined)
            )?.track.videoId))
      ? snapshot.overview
      : null,
  );
  const pair = $derived(`${$player.nowPlaying?.videoId}:${next?.entryId}`);
  $effect(() => {
    pair;
    timedOut = false;
    const timer = setTimeout(() => (timedOut = true), 2500);
    return () => clearTimeout(timer);
  });
  const planned = $derived(!!(overview && (snapshot?.plan || snapshot?.window || snapshot?.loop)));
  const message = $derived(
    !$player.automix
      ? 'Enable Automix in Playback settings to preview transitions.'
      : overview
        ? describeAutomix(snapshot, $settings.mixingStyle)
        : timedOut
          ? 'No upcoming transition is available for this queue or playback mode.'
          : 'Planning the upcoming transition…',
  );
  const placeholder = (incoming: boolean): AutomixOverviewDeck => ({
    videoId: '',
    title: incoming ? 'Upcoming song' : 'Current song',
    artist: '',
    bpm: null,
    durationSec: null,
    cue: null,
    energy: [],
    analyzing: !timedOut && $player.automix,
  });
  const outgoing = $derived(overview?.outgoing ?? placeholder(false));
  const incoming = $derived(overview?.incoming ?? placeholder(true));
  const overlapDuration = $derived(
    overview?.envelope?.durationSec ?? snapshot?.transitionDuration ?? null,
  );
  const startsIn = $derived(snapshot?.startsInSec ?? null);
  const progress = $derived(
    live && overlapDuration && startsIn !== null ? -startsIn / overlapDuration : null,
  );
  function artwork(videoId: string): string | null {
    if ($player.nowPlaying?.videoId === videoId) return $player.nowPlaying.artworkUrl;
    return $player.queue.find((entry) => entry.track.videoId === videoId)?.track.thumbnail ?? null;
  }
</script>

<Modal
  label="Automix overview"
  {onClose}
  glass={false}
  class="automix-overview relative w-full max-w-[428px] max-h-[90dvh] overflow-hidden rounded-[24px] text-white shadow-2xl"
>
  <div class="mix-scroll">
    <h2 class="sr-only">Automix overview</h2>
    <div class="mix-content">
      <AutomixDeckHeader deck={outgoing} artwork={artwork(outgoing.videoId)} />
      <AutomixWaveforms
        {outgoing}
        {incoming}
        envelope={planned ? overview?.envelope : undefined}
        {progress}
        duration={planned ? overlapDuration : null}
        planning={!timedOut && !overview && $player.automix}
      />
      <AutomixDeckHeader deck={incoming} artwork={artwork(incoming.videoId)} incoming />
    </div>
    <p class:sr-only={planned} class="mix-status" role="status">{message}</p>
  </div>
</Modal>

<style>
  :global(.automix-overview) {
    background: #0d0d0d;
  }
  .mix-scroll {
    max-height: 90dvh;
    overflow-y: auto;
    overflow-x: hidden;
    padding: 14px 0;
  }
  .mix-content {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .mix-status:not(.sr-only) {
    margin: 14px 16px 0;
    font-size: 12px;
    line-height: 18px;
    color: #ffffff8c;
    text-align: center;
  }
</style>
