<script lang="ts">
  import type { Track } from '@/data/music/types';
  import { usePlayer } from '@/state/player';
  import { readableStore } from '@/lib/reactivity.svelte';
  import { songSwipe } from '@/desktop/useSongSwipe';
  import Transport from '@/components/icons/Transport.svelte';
  import Artwork from './Artwork.svelte';
  import PlayingBars from './PlayingBars.svelte';
  import ExplicitBadge from './ExplicitBadge.svelte';
  import Artists from './Artists.svelte';
  import TrackMenu from './TrackMenu.svelte';
  import { openRowTrackMenu } from './trackMenuContext';
  import { albumHref, formatDuration } from './links';
  let {
    track,
    onRemove,
    variant,
    position,
    fallbackArtwork,
    onPlayRow,
  }: {
    track: Track;
    onRemove?: (track: Track) => Promise<void>;
    variant: 'album' | 'playlist';
    position: number;
    fallbackArtwork?: string | null;
    onPlayRow: () => void;
  } = $props();
  const player = readableStore(usePlayer);
  const current = $derived($player.nowPlaying?.videoId === track.videoId),
    playing = $derived(current && ($player.status === 'playing' || $player.status === 'buffering'));
  const onPlay = () => {
    if (!track.unavailable) {
      if (current) $player.togglePlay();
      else onPlayRow();
    }
  };
  const cell = 'flex h-full min-w-0 items-center',
    dimmed = 'group-data-unavailable/row:opacity-45';
  const columns = $derived(
    variant === 'album'
      ? 'h-[46px] grid-cols-[minmax(0,1fr)_auto] rounded-row'
      : 'h-[54px] grid-cols-[minmax(0,36.5fr)_minmax(0,25.25fr)_minmax(0,25.25fr)_minmax(0,13fr)] rounded-[12px] max-md:grid-cols-[minmax(0,1fr)_auto]',
  );
</script>

<div
  use:songSwipe={track}
  role="row"
  tabindex={track.unavailable ? -1 : 0}
  class={`group/row relative grid items-center bg-transparent hover:bg-tracklist-hover data-unavailable:cursor-default data-current:bg-[color-mix(in_srgb,var(--systemPrimary)_12%,transparent)] before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:border-t-[0.5px] before:border-t-divider hover:before:border-t-transparent data-current:before:border-t-transparent [&:hover+&]:before:border-t-transparent [&[data-current]+&]:before:border-t-transparent ${columns}`}
  data-variant={variant}
  data-current={current || undefined}
  data-unavailable={track.unavailable}
  title={track.unavailable === 'matching'
    ? 'Looking for this on YouTube Music…'
    : track.unavailable === 'missing'
      ? 'Not found on YouTube Music'
      : undefined}
  onclick={(event) => {
    if (event.defaultPrevented || event.detail > 1) return;
    if ((event.target as Element).closest('button, a, input, select, textarea')) return;
    onPlay();
  }}
  onkeydown={(event) => {
    if (event.target !== event.currentTarget || track.unavailable) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onPlay();
    } else if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
      event.preventDefault();
      event.currentTarget.querySelector<HTMLElement>('[data-track-menu-trigger]')?.click();
    }
  }}
  oncontextmenu={(event) => {
    if (!track.unavailable) {
      openRowTrackMenu(event);
    }
  }}
>
  <div role="cell" class={`${cell} gap-3`}>
    <div
      class={`relative grid w-10 shrink-0 place-items-center${variant === 'playlist' ? ' ms-[7px]' : ''}`}
    >
      {#if variant === 'playlist'}<Artwork
          url={track.thumbnail ?? fallbackArtwork ?? null}
          size={40}
          maxPixels={120}
          radius="var(--radius-artwork-small)"
        />{#if current && playing}<span
            class="pointer-events-none absolute inset-0 grid place-items-center rounded-artwork-sm text-white group-hover/row:invisible"
            aria-label="Now playing"><PlayingBars /></span
          >{:else if current}<span
            class="pointer-events-none absolute inset-0 grid place-items-center rounded-artwork-sm bg-[rgb(0_0_0/0.45)] text-white group-hover/row:invisible"
            aria-label="Now playing"><Transport name="PlayIcon" size={18} /></span
          >{/if}
      {:else}<span class="type-body text-secondary group-hover/row:invisible"
          >{#if current}<span
              class="grid place-items-center text-primary group-hover/row:invisible"
              aria-label="Now playing"><Transport name="PlayIcon" size={14} /></span
            >{:else}{track.index ?? position}{/if}</span
        >{/if}
      <button
        class={`absolute inset-0 grid place-items-center rounded-artwork-sm opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 group-data-unavailable/row:hidden ${variant === 'playlist' ? 'bg-lockup-hover text-white' : 'text-primary'}`}
        aria-label={playing ? `Pause ${track.title}` : `Play ${track.title}`}
        title={playing ? 'Pause' : 'Play'}
        onclick={(event) => {
          if (event.detail < 2) onPlay();
        }}
        disabled={!!track.unavailable}
        ><Transport
          name={playing ? 'PauseIcon' : 'PlayIcon'}
          size={variant === 'playlist' ? 18 : 16}
        /></button
      >
    </div>
    <div
      class={`flex min-w-0 flex-col ${dimmed} group-data-[unavailable=matching]/row:animate-matching motion-reduce:group-data-[unavailable=matching]/row:animate-none`}
    >
      <div class="flex min-w-0 items-center">
        <span class="truncate type-body text-primary">{track.title}</span
        >{#if track.explicit}<ExplicitBadge />{/if}
      </div>
      {#if variant === 'album' && track.artists.length}<div class="truncate type-callout">
          <Artists artists={track.artists} />
        </div>{/if}
    </div>
  </div>
  {#if variant === 'playlist'}<div role="cell" class={`${cell} pe-2.5 max-md:hidden ${dimmed}`}>
      <span class="truncate type-body"><Artists artists={track.artists} /></span>
    </div>
    <div role="cell" class={`${cell} pe-4 max-md:hidden ${dimmed}`}>
      <span class="truncate type-body"
        >{#if track.album}{@const href = albumHref(track.album.id)}{#if href}<a
              href={`#${href}`}
              class="text-inherit hover:underline group-data-current/row:text-primary"
              >{track.album.name}</a
            >{:else}{track.album.name}{/if}{/if}</span
      >
    </div>{/if}
  <div
    role="cell"
    class={`${cell} relative justify-end ${variant === 'album' ? 'pe-3' : 'pe-[18px]'} type-body tabular-nums ${dimmed}`}
  >
    <span
      class={track.unavailable
        ? undefined
        : 'group-focus-within/row:invisible group-hover/row:invisible group-has-[[data-open]]/row:invisible'}
      >{track.unavailable === 'missing' ? 'Not found' : formatDuration(track.durationSec)}</span
    >{#if !track.unavailable}<TrackMenu
        {onRemove}
        {track}
        class="absolute end-2.5 hidden size-7 place-items-center rounded-full text-key group-focus-within/row:grid group-hover/row:grid hover:bg-quinary data-open:grid"
      />{/if}
  </div>
</div>
