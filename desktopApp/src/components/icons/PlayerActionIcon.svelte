<script lang="ts">
  // Paths and optical sizes from mobile's BitChordIcons / PlayerActionRow.
  let {
    name,
    size = 24,
    active = false,
  }: {
    name: 'lyrics' | 'queue' | 'shuffle' | 'repeat' | 'autoplay' | 'person' | 'music-note';
    size?: number;
    active?: boolean;
  } = $props();

  const maskId = `action-mask-${Math.random().toString(36).slice(2, 8)}`;
</script>

{#snippet paneGlyph(ink: string)}
  {#if name === 'lyrics'}
    <path
      d="M6 3.5H18Q21 3.5 21 6.5V15Q21 18 18 18H10L6 21V18Q3 18 3 15V6.5Q3 3.5 6 3.5Z"
      stroke={ink}
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
    />
    {#each [7.6, 12.8] as x}
      <path d={`M${x} 8h3v3.1q0 2.1-2.5 2.6v-1.4q1.2-.3 1.2-1.3H${x}Z`} fill={ink} />
    {/each}
  {:else}
    <path d="M8 6H21M8 12H21M8 18H21" stroke={ink} stroke-width="2" stroke-linecap="round" />
    {#each [6, 12, 18] as y}<circle cx="3.1" cy={y} r="1.25" fill={ink} />{/each}
  {/if}
{/snippet}

<svg
  width={active && (name === 'lyrics' || name === 'queue') ? 35 : size}
  height={active && (name === 'lyrics' || name === 'queue') ? 35 : size}
  viewBox={active && (name === 'lyrics' || name === 'queue') ? '0 0 35 35' : '0 0 24 24'}
  fill="none"
  aria-hidden="true"
>
  {#if name === 'lyrics' || name === 'queue'}
    {#if active}
      <!-- Mobile BottomGlyph: 35px tile, 7px corners, unchanged 26px glyph cut out. -->
      <defs>
        <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="35" height="35">
          <rect width="35" height="35" rx="7" fill="white" />
          <g transform={`translate(${(35 - size) / 2} ${(35 - size) / 2}) scale(${size / 24})`}>
            {@render paneGlyph('black')}
          </g>
        </mask>
      </defs>
      <rect class="desktop-action-tile-base" width="35" height="35" mask={`url(#${maskId})`} />
      <rect class="desktop-action-tile-dodge" width="35" height="35" mask={`url(#${maskId})`} />
    {:else}
      <g class="desktop-action-glyph-base">{@render paneGlyph('currentColor')}</g>
      <g class="desktop-action-glyph-dodge">{@render paneGlyph('currentColor')}</g>
    {/if}
  {:else if name === 'shuffle'}
    <path
      d="M3.4 7.4H7L16.6 16.6H20.6M18.1 14.1L20.6 16.6L18.1 19.1M3.4 16.6H7L9.8 13.9M13.9 10.1L16.6 7.4H20.6M18.1 4.9L20.6 7.4L18.1 9.9"
      stroke="currentColor"
      stroke-width="2.2"
      stroke-linecap="round"
      stroke-linejoin="round"
    />
  {:else if name === 'repeat'}
    <path
      d="M8.6 7.6H15.4A4.4 4.4 0 0 1 15.4 16.4H8.6A4.4 4.4 0 0 1 8.6 7.6ZM13.5 5.7L15.4 7.6L13.5 9.5M10.5 14.5L8.6 16.4L10.5 18.3"
      stroke="currentColor"
      stroke-width="2.2"
      stroke-linecap="round"
      stroke-linejoin="round"
    />
  {:else if name === 'autoplay'}
    <path
      d="M12 12C10.1 9.1 8.7 8 7.1 8A4 4 0 0 0 7.1 16C8.7 16 10.1 14.9 12 12C13.9 9.1 15.3 8 16.9 8A4 4 0 0 1 16.9 16C15.3 16 13.9 14.9 12 12"
      stroke="currentColor"
      stroke-width="2.2"
      stroke-linecap="round"
      stroke-linejoin="round"
    />
  {:else if name === 'music-note'}
    <path
      d="M4.2 17.7a2.9 2.5 0 1 1 5.8 0a2.9 2.5 0 1 1 -5.8 0ZM14.2 15.9a2.9 2.5 0 1 1 5.8 0a2.9 2.5 0 1 1 -5.8 0Z"
      fill="currentColor"
    />
    <path
      d="M10 17.7V6.7L20 4.9V15.9"
      stroke="currentColor"
      stroke-width="2.2"
      stroke-linecap="round"
      stroke-linejoin="round"
    />
  {:else}
    <path
      d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm0 2c-2.67 0-8 1.34-8 4v1a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-1c0-2.66-5.33-4-8-4Z"
      fill="currentColor"
    />
  {/if}
</svg>
