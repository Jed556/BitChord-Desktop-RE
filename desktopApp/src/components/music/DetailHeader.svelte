<script lang="ts">
  import Check from 'lucide-svelte/icons/check';
  import Plus from 'lucide-svelte/icons/plus';
  import Shuffle from 'lucide-svelte/icons/shuffle';
  import type { Snippet } from 'svelte';
  import Transport from '@/components/icons/Transport.svelte';
  import { useSetListSaved, useSignedIn } from '@/data/music/queries';
  import type { HeaderInfo } from '@/data/music/types';
  import Artwork from './Artwork.svelte';
  import ExplicitBadge from './ExplicitBadge.svelte';
  import { sizedArtwork } from '@/lib/artwork';
  import { useDesktopPreferences } from '@/desktop/preferences';
  import { readableStore } from '@/lib/reactivity.svelte';
  import { artistHref } from './links';
  let {
    info,
    onPlay,
    onShuffle,
    canPlay,
    extra,
  }: {
    info: HeaderInfo;
    onPlay: () => void;
    onShuffle: () => void;
    canPlay: boolean;
    extra?: Snippet;
  } = $props();
  const preferences = readableStore(useDesktopPreferences);
  let expanded = $state(false);
  const signedIn = useSignedIn(),
    setSaved = useSetListSaved();
  const library = $derived(signedIn.current ? info.library : null);
  const circle =
    'grid size-9 place-items-center rounded-full border-[0.75px] border-quaternary bg-quinary text-primary disabled:opacity-40 enabled:hover:bg-quaternary';
  $effect(() => {
    info;
    expanded = false;
  });
</script>

<div
  data-detail-header
  class:detail-full-bleed={$preferences.values.fullBleedDetailArtwork && !!info.thumbnail}
  class="mx-(--body-gutter) mb-10 grid grid-cols-[auto_minmax(0,1fr)] grid-rows-[auto_1fr_auto] gap-x-[34px] pt-11 [grid-template-areas:'artwork_headings'_'artwork_description'_'artwork_actions'] max-md:grid-cols-[1fr] max-md:grid-rows-[auto] max-md:justify-items-center max-md:pt-4 max-md:text-center max-md:[grid-template-areas:'artwork'_'headings'_'actions'_'description']"
>
  {#if $preferences.values.fullBleedDetailArtwork && info.thumbnail}
    <div
      class="detail-cover-backdrop"
      aria-hidden="true"
      style:background-image={`url(${JSON.stringify(sizedArtwork(info.thumbnail, 226, 1, 226))})`}
    ></div>
  {/if}
  <div
    data-detail-artwork
    class="relative w-[270px] self-start rounded-artwork-lg shadow-[0_10px_20px_0_var(--radiosityShadowColor)] [grid-area:artwork] max-lg:w-[220px] max-md:w-[min(270px,70vw)]"
  >
    {#if info.thumbnail}<div
        class="absolute inset-0 -z-1 scale-88 opacity-30 blur-[20px] saturate-200"
        aria-hidden="true"
      >
        <Artwork url={info.thumbnail} size={60} maxPixels={60} radius="var(--radius-artwork-large)" />
      </div>{/if}
    <Artwork url={info.thumbnail} size={226} maxPixels={226} radius="var(--radius-artwork-large)" eager />
  </div>
  <div class="flex flex-col pt-[37px] [grid-area:headings] max-md:items-center max-md:pt-5">
    <h1 class="flex items-center type-large-title-emphasized leading-[30px] max-md:justify-center">
      {info.title}{#if info.explicit}<ExplicitBadge size={16} />{/if}
    </h1>
    {#if info.artists.length}<div class="type-large-title leading-[30px] text-primary">
        {#each info.artists as artist, i (`${artist.name}-${i}`)}{@const href = artistHref(
            artist.id,
          )}<span
            >{#if i > 0},
            {/if}{#if href}<a href={`#${href}`} class="hover:underline">{artist.name}</a
              >{:else}{artist.name}{/if}</span
          >{/each}
      </div>{/if}
    <div class="mt-1 type-callout-emphasized text-secondary">
      {[info.subtitle, info.meta].filter(Boolean).join(' · ')}
    </div>
  </div>
  {#if info.description}<div
      class="mt-[38px] flex max-w-[440px] items-end type-body-tall text-secondary [grid-area:description] max-md:mt-5"
    >
      <p class={expanded ? 'min-w-0' : 'min-w-0 line-clamp-3'}>{info.description}</p>
      {#if !expanded && info.description.length > 180}<button
          class="shrink-0 ps-[5px] type-subhead-emphasized text-primary"
          onclick={() => (expanded = true)}>MORE</button
        >{/if}
    </div>{/if}
  <div class="mt-3.5 flex items-center gap-3.5 self-end [grid-area:actions]">
    <button
      class={circle}
      aria-label="Shuffle"
      title="Shuffle"
      onclick={onShuffle}
      disabled={!canPlay}><Shuffle size={18} strokeWidth={2.2} /></button
    >
    <button
      class="inline-flex h-9 min-w-[150px] items-center justify-center gap-1.5 rounded-[24px] bg-pill-bg px-3 type-title-3-emphasized text-pill disabled:opacity-40 enabled:hover:opacity-90"
      onclick={onPlay}
      disabled={!canPlay}><Transport name="PlayIcon" size={18} /><span>Play</span></button
    >
    {#if library}<button
        class={circle}
        aria-label={library.saved ? 'Remove from Library' : 'Add to Library'}
        aria-pressed={library.saved}
        title={library.saved ? 'In your library' : 'Add to Library'}
        disabled={setSaved.isPending}
        onclick={() => setSaved.mutate({ playlistId: library!.playlistId, saved: !library!.saved })}
        >{#if library.saved}<Check size={18} strokeWidth={2.4} />{:else}<Plus
            size={18}
            strokeWidth={2.4}
          />{/if}</button
      >{/if}
    {@render extra?.()}
  </div>
</div>
