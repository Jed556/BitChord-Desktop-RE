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
  const rows = $derived([
    {
      deck: outgoing,
      centre: 71,
      top: 16,
      fade: envelope?.fadeOut ?? [],
      paths: waveformPaths(outgoing, 71),
      colors: ['#9870ea', '#c099ef', '#e5d5f9'],
    },
    {
      deck: incoming,
      centre: 199,
      top: 144,
      fade: envelope?.fadeIn ?? [],
      paths: waveformPaths(incoming, 199),
      colors: ['#e96a82', '#f59a9f', '#ffe0d6'],
    },
  ]);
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
          {:else}
            <line
              x1="0"
              x2="400"
              y1={row.centre}
              y2={row.centre}
              stroke={row.colors[1]}
              stroke-opacity=".35"
            />
            {#if row.deck.analyzing || planning}<rect
                class="wave-skeleton"
                x="24"
                y={row.centre - 14}
                width="352"
                height="28"
                rx="14"
                fill={row.colors[0]}
                opacity=".12"
              />{/if}
            <text x="200" y={row.centre + 4} text-anchor="middle" fill="#b3b3b3" font-size="12"
              >{row.deck.analyzing || planning
                ? 'Analyzing waveform…'
                : 'Waveform unavailable'}</text
            >
          {/if}
          {#if row.deck.cue && row.fade.length}
            <path
              class="transition-frame"
              d={i ? `M${BOX_START},254 V144 H${BOX_END}` : `M${BOX_START},16 H${BOX_END} V126`}
              fill="none"
              stroke="#3a9bdc"
              stroke-width="2.5"
              stroke-linejoin="round"
            />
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
  <span class="mix-length">{caption}</span>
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
  .wave-skeleton {
    animation: wave-pulse 1.5s ease-in-out infinite alternate;
  }
  @keyframes wave-pulse {
    to {
      opacity: 0.25;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .wave-skeleton {
      animation: none;
    }
  }
  :global([data-motion-reduced='true']) .wave-skeleton {
    animation: none;
  }
</style>
