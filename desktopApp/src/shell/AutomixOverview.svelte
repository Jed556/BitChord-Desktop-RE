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
  const currentEntry = $derived($player.queue[$player.index]);
  const next = $derived(
    $player.queue[$player.index + 1] ?? ($player.repeat === 'all' ? $player.queue[0] : undefined),
  );
  const snapshot = $derived($player.automixState);
  let smoothProgress = $state<number | null>(null);
  let anchor: { key: string; startsIn: number; at: number } | null = null;
  let wasPlaying = false;
  const live = $derived(
    smoothProgress !== null ||
      (snapshot?.state === 'scheduled' && snapshot.startsInSec !== null && snapshot.startsInSec <= 0),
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
  const fallbackDeck = (isIncoming: boolean): AutomixOverviewDeck => {
    const track = isIncoming ? next?.track : currentEntry?.track;
    const np = isIncoming ? null : $player.nowPlaying;
    const artist =
      np?.artist || track?.artists?.map((a) => a.name).filter(Boolean).join(', ') || '';
    return {
      videoId: np?.videoId || track?.videoId || '',
      title: np?.title || track?.title || (isIncoming ? 'Upcoming song' : 'Current song'),
      artist,
      bpm: null,
      durationSec: np?.durationSec ?? track?.durationSec ?? null,
      cue: null,
      energy: [],
      analyzing: !timedOut && $player.automix,
    };
  };
  const mergeDeck = (
    deck: AutomixOverviewDeck | undefined,
    fallback: AutomixOverviewDeck,
  ): AutomixOverviewDeck =>
    deck
      ? {
          ...deck,
          videoId: deck.videoId || fallback.videoId,
          title: deck.title || fallback.title,
          artist: deck.artist || fallback.artist,
          durationSec: deck.durationSec ?? fallback.durationSec,
        }
      : fallback;
  const outgoing = $derived(mergeDeck(overview?.outgoing, fallbackDeck(false)));
  const incoming = $derived(mergeDeck(overview?.incoming, fallbackDeck(true)));
  const planning = $derived(
    $player.automix &&
      !planned &&
      !snapshot?.transitionDetail?.blocked &&
      (outgoing.analyzing || incoming.analyzing || (!overview && !timedOut)),
  );
  const overlapDuration = $derived(
    overview?.envelope?.durationSec ?? snapshot?.transitionDuration ?? null,
  );
  const startsIn = $derived(snapshot?.startsInSec ?? null);
  $effect(() => {
    const scheduled = snapshot?.state === 'scheduled';
    const dur = overlapDuration;
    const rawStartsIn = startsIn;
    const playing = $player.status === 'playing';
    const key = snapshot
      ? `${snapshot.currentKey ?? ''}:${snapshot.nextKey ?? ''}:${snapshot.transitionAt ?? ''}`
      : '';

    if (!scheduled || !dur || dur <= 0 || rawStartsIn === null) {
      anchor = null;
      wasPlaying = playing;
      smoothProgress = null;
      return;
    }

    const now = performance.now();
    if (!anchor || anchor.key !== key) {
      anchor = { key, startsIn: rawStartsIn, at: now };
    } else if (playing) {
      if (!wasPlaying) {
        anchor = { key, startsIn: rawStartsIn, at: now };
      } else {
        const predictedStartsIn = anchor.startsIn - (now - anchor.at) / 1000;
        if (Math.abs(predictedStartsIn - rawStartsIn) > 0.15) {
          anchor = { key, startsIn: rawStartsIn, at: now };
        }
      }
    } else if (wasPlaying) {
      anchor = { key, startsIn: anchor.startsIn - (now - anchor.at) / 1000, at: now };
    } else if (Math.abs(anchor.startsIn - rawStartsIn) > 0.15) {
      anchor = { key, startsIn: rawStartsIn, at: now };
    }
    wasPlaying = playing;

    const computeProgress = (t: number) => {
      if (!anchor) return null;
      const curStartsIn = playing ? anchor.startsIn - (t - anchor.at) / 1000 : anchor.startsIn;
      if (curStartsIn > 0) return null;
      return Math.max(0, Math.min(1, -curStartsIn / dur));
    };

    smoothProgress = computeProgress(now);
    if (!playing) return;

    let raf = 0;
    const tick = (t: number) => {
      smoothProgress = computeProgress(t);
      if (smoothProgress === null || smoothProgress < 1) {
        raf = requestAnimationFrame(tick);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  });
  function artwork(videoId: string): string | null {
    if (!videoId) return null;
    if ($player.nowPlaying?.videoId === videoId) return $player.nowPlaying.artworkUrl ?? null;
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
        progress={smoothProgress}
        duration={planned ? overlapDuration : null}
        {planning}
      />
      <AutomixDeckHeader deck={incoming} artwork={artwork(incoming.videoId)} incoming />
    </div>
    <p class="sr-only mix-status" role="status">{message}</p>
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
</style>
