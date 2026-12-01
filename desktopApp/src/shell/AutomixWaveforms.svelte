<script lang="ts">
  import type { AutoDJSnapshot, AutomixOverviewDeck } from '@/playback/automix/engine/autodj';
  import { BOX_START, BOX_END, waveformPaths, faderPath } from './automixWaveform';
  let {
    outgoing,
    incoming,
    envelope,
    progress = null,
    duration,
    planning = false,
  }: {
    outgoing: AutomixOverviewDeck;
    incoming: AutomixOverviewDeck;
    envelope?: NonNullable<AutoDJSnapshot['overview']>['envelope'];
    progress?: number | null;
    duration: number | null;
    planning?: boolean;
  } = $props();
  const id = $props.id();
  const placeholderBars = Array.from({ length: 78 }, (_, idx) => {
    const x = 6 + idx * 5;
    const env =
      0.5 +
      0.26 * Math.sin(idx * 0.34 + 0.4) +
      0.15 * Math.sin(idx * 0.77 + 1.6) +
      0.09 * Math.cos(idx * 1.25);
    const half = Math.max(7, Math.min(36, 7 + 29 * Math.max(0, Math.min(1, env))));
    return { x, half };
  });
  function previewCue(deck: AutomixOverviewDeck, incoming: boolean): [number, number] | undefined {
    const dur = deck.waveform?.durationSec ?? 0;
    if (deck.cue || dur <= 0) return undefined;
    const span = Math.min(16, Math.max(4, dur * 0.2));
    if (incoming) return [0, Math.min(dur, span)];
    const end = Math.max(span, dur - Math.min(8, dur * 0.1));
    return [Math.max(0, end - span), end];
  }
  const rows = $derived([
    {
      deck: outgoing,
      centre: 71,
      top: 16,
      fade: envelope?.fadeOut ?? [],
      paths: waveformPaths(outgoing, 71, previewCue(outgoing, false)),
      colors: ['#9870ea', '#c099ef', '#e5d5f9'],
    },
    {
      deck: incoming,
      centre: 199,
      top: 144,
      fade: envelope?.fadeIn ?? [],
      paths: waveformPaths(incoming, 199, previewCue(incoming, true)),
      colors: ['#e96a82', '#f59a9f', '#ffe0d6'],
    },
  ]);
  const isLoadingCaption = $derived(
    !envelope?.bars && !duration && (planning || outgoing.analyzing || incoming.analyzing),
  );
  const caption = $derived(
    envelope?.bars
      ? `${envelope.bars} ${envelope.bars === 1 ? 'Bar' : 'Bars'}`
      : duration
        ? `${Math.round(duration)} s`
        : planning
          ? 'Planning'
          : 'Unavailable',
  );
</script>

<div class="mix-decks" aria-label="Aligned transition waveforms">
  <svg
    viewBox="0 0 400 288"
    role="img"
    aria-label="Outgoing and incoming waveforms with transition windows and volume curves"
  >
    <defs>
      <clipPath id={`${id}-clip`}><rect width="400" height="268" /></clipPath>
      <linearGradient id={`${id}-skel-win-grad`}>
        <stop offset="0" stop-color="white" stop-opacity="0.38" />
        <stop offset={`${BOX_START / 4}%`} stop-color="white" stop-opacity="0.38" />
        <stop offset={`${BOX_START / 4}%`} stop-color="white" stop-opacity="1" />
        <stop offset={`${BOX_END / 4}%`} stop-color="white" stop-opacity="1" />
        <stop offset={`${BOX_END / 4}%`} stop-color="white" stop-opacity="0.38" />
        <stop offset="1" stop-color="white" stop-opacity="0.38" />
      </linearGradient>
      <mask id={`${id}-skel-win`}>
        <rect width="400" height="288" fill={`url(#${id}-skel-win-grad)`} />
      </mask>
      <linearGradient id={`${id}-shimmer`} x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stop-color="white" stop-opacity="0" />
        <stop offset="0.5" stop-color="white" stop-opacity="0.22" />
        <stop offset="1" stop-color="white" stop-opacity="0" />
      </linearGradient>
      {#each rows as row, i}
        <linearGradient id={`${id}-fade-${i}`}>
          <stop offset="0" stop-color="white" stop-opacity={i ? 0.32 : 1} />
          <stop offset={`${BOX_START / 4}%`} stop-color="white" stop-opacity={i ? 0.32 : 1} />
          {#each row.fade as level, j}<stop
              offset={`${(BOX_START + ((BOX_END - BOX_START) * j) / Math.max(1, row.fade.length - 1)) / 4}%`}
              stop-color="white"
              stop-opacity={0.55 + 0.45 * level}
            />{/each}
          <stop offset={`${BOX_END / 4}%`} stop-color="white" stop-opacity={i ? 1 : 0.32} />
          <stop offset="1" stop-color="white" stop-opacity={i ? 1 : 0.32} />
        </linearGradient>
        <mask id={`${id}-mask-${i}`}
          ><rect width="400" height="288" fill={`url(#${id}-fade-${i})`} /></mask
        >
        <mask id={`${id}-skel-bars-${i}`}>
          {#each placeholderBars as bar}
            <rect
              x={bar.x}
              y={row.centre - bar.half}
              width="2.4"
              height={bar.half * 2}
              rx="1.2"
              fill="white"
            />
          {/each}
        </mask>
      {/each}
    </defs>
    <rect x={BOX_START} y="0" width={BOX_END - BOX_START} height="268" rx="14" fill="#1e1e1e" />
    <g clip-path={`url(#${id}-clip)`}>
      {#each rows as row, i}
        <g class="waveform-deck" data-deck={i ? 'incoming' : 'outgoing'}>
          {#each envelope?.beatMarks ?? [] as beat, j}
            <line
              x1={BOX_START + (BOX_END - BOX_START) * beat}
              x2={BOX_START + (BOX_END - BOX_START) * beat}
              y1={row.top}
              y2={row.top + 110}
              stroke="white"
              stroke-opacity={j % 4 ? 0.06 : 0.14}
            />
          {/each}
          {#if row.paths.length}
            <g mask={`url(#${id}-mask-${i})`} class="waveform-bands">
              {#each row.paths as path, band}<path d={path} fill={row.colors[band]} />{/each}
            </g>
          {:else if row.deck.analyzing || planning}
            <g mask={`url(#${id}-skel-win)`} aria-label="Analyzing waveform">
              <g mask={`url(#${id}-skel-bars-${i})`}>
                <rect x="0" y={row.top} width="400" height="110" fill="#464646" />
                <rect
                  class="wave-shimmer"
                  x="-200"
                  y={row.top}
                  width="240"
                  height="110"
                  fill={`url(#${id}-shimmer)`}
                />
              </g>
            </g>
          {:else}
            <text x="200" y={row.centre + 4} text-anchor="middle" fill="#b3b3b3" font-size="12"
              >Waveform unavailable</text
            >
          {/if}
          {#if row.paths.length || (row.deck.cue && row.fade.length) || row.deck.analyzing || planning}
            <path
              class="transition-frame"
              d={i ? `M${BOX_START},254 V144 H${BOX_END}` : `M${BOX_START},16 H${BOX_END} V126`}
              fill="none"
              stroke="#3a9bdc"
              stroke-width="2.5"
              stroke-linejoin="round"
            />
          {/if}
          {#if row.deck.cue && row.fade.length}
            <path
              class="gain-curve"
              d={faderPath(row.fade, row.centre)}
              fill="none"
              stroke="#f2c230"
              stroke-width="2.5"
              stroke-linejoin="round"
            />
          {/if}
        </g>
      {/each}
      {#if progress !== null}<line
          class="mix-playhead"
          x1={BOX_START + (BOX_END - BOX_START) * Math.max(0, Math.min(1, progress))}
          x2={BOX_START + (BOX_END - BOX_START) * Math.max(0, Math.min(1, progress))}
          y1="8"
          y2="260"
          stroke="white"
          stroke-width="1.5"
        />{/if}
    </g>
  </svg>
  <span
    class="mix-length"
    class:loading={isLoadingCaption}
    aria-label={isLoadingCaption ? 'Planning transition' : undefined}
  >
    {#if isLoadingCaption}
      <span class="mix-length-skeleton" aria-hidden="true"></span>
    {:else}
      {caption}
    {/if}
  </span>
</div>

<style>
  .mix-decks {
    position: relative;
    width: 100%;
  }
  svg {
    display: block;
    width: 100%;
    height: auto;
    overflow: hidden;
  }
  .mix-length {
    position: absolute;
    left: 50%;
    bottom: 0;
    transform: translateX(-50%);
    background: #2a2a2a;
    color: #fff;
    padding: 4px 11px;
    border-radius: 999px;
    font-size: 12px;
    line-height: 16px;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  .mix-length.loading {
    padding: 6px 10px;
  }
  .mix-length-skeleton {
    display: block;
    width: 42px;
    height: 12px;
    border-radius: 999px;
    background: linear-gradient(90deg, #3c3c3c 0%, #575757 50%, #3c3c3c 100%);
    background-size: 200% 100%;
    animation: skeleton-sweep 1.6s ease-in-out infinite;
  }
  .wave-shimmer {
    animation: wave-shimmer 1.6s ease-in-out infinite;
  }
  @keyframes wave-shimmer {
    from {
      transform: translateX(0);
    }
    to {
      transform: translateX(640px);
    }
  }
  @keyframes skeleton-sweep {
    0% {
      background-position: 200% 0;
    }
    100% {
      background-position: -200% 0;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .wave-shimmer {
      animation: none;
      display: none;
    }
    .mix-length-skeleton {
      animation: none;
    }
  }
  :global([data-motion-reduced='true']) .wave-shimmer,
  :global(:root[data-reduce-animation='true']) .wave-shimmer {
    animation: none;
    display: none;
  }
  :global([data-motion-reduced='true']) .mix-length-skeleton,
  :global(:root[data-reduce-animation='true']) .mix-length-skeleton {
    animation: none;
  }
</style>
