<script lang="ts">
  import { useParty } from '@/party/listenTogether';
  import type { analyzer as AnalyzerType } from '@/playback/automix/analysis/analyzer';
  import { useAutomixSettings } from '@/playback/automix/settings';
  import type { NowPlaying } from '@/state/player';
  import { usePlayer } from '@/state/player';
  import { readableStore } from '@/lib/reactivity.svelte';
  import {
    capitalize,
    describeAnalysis,
    describeAutomix,
    describeLoopStatus,
    describeSkippedAnalysis,
  } from './automixStats';

  let {
    onOpenPipeline,
    class: className = '',
    align = 'left',
  }: {
    onOpenPipeline?: () => void;
    class?: string;
    align?: 'left' | 'right';
  } = $props();

  const playerStore = readableStore(usePlayer);
  const partyStore = readableStore(useParty);
  const automixSettings = readableStore(useAutomixSettings);

  const show = $derived($playerStore.showNerdStats);
  const nowPlaying = $derived($playerStore.nowPlaying);
  const automix = $derived($playerStore.automix);
  const automixState = $derived($playerStore.automixState);
  const nextInQueue = $derived($playerStore.queue[$playerStore.index + 1]?.track?.videoId ?? null);
  const inParty = $derived(Boolean($partyStore.code));
  const mixingStyle = $derived($automixSettings.mixingStyle);

  const isRight = $derived(align === 'right');
  const alignClass = $derived(isRight ? 'text-right' : 'text-left');

  function describeStream(np: NowPlaying): string | null {
    const s = np.stream;
    if (!s) return null;
    const parts = [
      s.codec,
      s.bitDepth ? `${s.bitDepth}-bit` : null,
      s.sampleRateHz ? `${+(s.sampleRateHz / 1000).toFixed(1)} kHz` : null,
      s.bitrateKbps ? `${s.bitrateKbps} kbps` : null,
      s.channels
        ? (({ 1: 'Mono', 2: 'Stereo' } as Record<number, string>)[s.channels] ??
          `${s.channels} Channels`)
        : null,
      s.itag ? `itag ${s.itag}` : null,
      `${s.client || ''} ${s.mode || ''}`.trim(),
    ];
    return parts.filter(Boolean).join(' • ');
  }

  let analyzerInstance = $state<typeof AnalyzerType | null>(null);
  let analyzerVersion = $state(0);

  $effect(() => {
    let unsubscribe: (() => void) | undefined;
    let live = true;
    void import('@/playback/automix/analysis/analyzer').then(({ analyzer }) => {
      if (!live) return;
      analyzerInstance = analyzer;
      unsubscribe = analyzer.subscribe(() => analyzerVersion++);
    });
    return () => {
      live = false;
      unsubscribe?.();
    };
  });

  const headerText = $derived(
    inParty ? 'Automix • Stopped in Listen Together' : describeAutomix(automixState, mixingStyle),
  );
  const loopText = $derived(describeLoopStatus(automixState));

  function getAnalysisLabel(id: string | null, outgoing: boolean) {
    // track dependency on analyzerVersion
    void analyzerVersion;
    if (!id || !analyzerInstance) return 'Waiting';
    const a = analyzerInstance.get(id);
    if (a) return describeAnalysis(a, outgoing, mixingStyle);
    const status = analyzerInstance.statusOf(id);
    if (status === 'analyzing') {
      return `Analyzing (${capitalize(analyzerInstance.phaseOf(id) ?? 'Starting')})`;
    }
    if (status === 'error') {
      return `Failed (${capitalize(analyzerInstance.phaseOf(id) ?? 'Unknown Error')})`;
    }
    const detail = automixState?.transitionDetail;
    const currentKey = automixState?.currentKey;
    const activeTrack =
      Boolean(currentKey && currentKey === nowPlaying?.videoId) &&
      (id === currentKey || id === automixState?.nextKey);
    if (!status && detail?.blocked && activeTrack) {
      return describeSkippedAnalysis(detail, outgoing);
    }
    return 'Waiting';
  }

  const nextId = $derived(
    automixState?.nextKey === nowPlaying?.videoId
      ? nextInQueue
      : (automixState?.nextKey ?? nextInQueue),
  );
  const currentIsOutgoing = $derived(
    !automixState?.currentKey || automixState.currentKey === nowPlaying?.videoId,
  );
  const streamDesc = $derived(nowPlaying ? describeStream(nowPlaying) : null);
</script>

{#if show && nowPlaying}
  <div
    class={`flex min-w-0 flex-col gap-0.5 type-[500_11px/14px] tabular-nums [text-shadow:0_1px_4px_rgb(0_0_0/0.55)] ${
      isRight ? 'items-end text-right' : 'items-start text-left'
    } ${className}`}
  >
    {#if automix}
      <span class={`max-w-full whitespace-normal break-words text-secondary ${alignClass}`}>
        {headerText}
      </span>
      {#if !inParty}
        <span class={`max-w-full whitespace-normal break-words text-tertiary ${alignClass}`}>
          Current Song: {getAnalysisLabel(nowPlaying.videoId, currentIsOutgoing)}
        </span>
        <span class={`max-w-full whitespace-normal break-words text-tertiary ${alignClass}`}>
          Next Song: {nextId ? getAnalysisLabel(nextId, false) : 'None'}
        </span>
        {#if loopText}
          <span class={`max-w-full whitespace-normal break-words text-tertiary ${alignClass}`}>
            {loopText}
          </span>
        {/if}
      {/if}
    {/if}
    {#if streamDesc}
      {#if onOpenPipeline}
        <button
          type="button"
          class={`max-w-full truncate text-secondary hover:text-primary hover:underline ${alignClass}`}
          title="Open audio pipeline"
          onclick={onOpenPipeline}
        >
          {streamDesc}
        </button>
      {:else}
        <span class={`max-w-full truncate text-secondary ${alignClass}`}>
          {streamDesc}
        </span>
      {/if}
    {/if}
  </div>
{/if}
