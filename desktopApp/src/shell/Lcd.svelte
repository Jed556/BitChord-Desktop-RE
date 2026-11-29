<script lang="ts">
  import { Maximize2 } from 'lucide-svelte';
  import LogoMark from '@/components/icons/LogoMark.svelte';
  import AutoMixCover from '@/components/music/AutoMixCover.svelte';
  import PlayerArtworkSurface from '@/components/music/PlayerArtworkSurface.svelte';
  import { useTrackCanvas } from '@/data/canvas/useCanvas';
  import { useReducedMotion } from '@/data/spotify/canvas';
  import { useDesktopPreferences } from '@/desktop/preferences';
  import { usePlayer } from '@/state/player';
  import { useUi } from '@/state/ui';
  import { useHasVideo } from '@/state/video';
  import { readableStore } from '@/lib/reactivity.svelte';
  import Credits from './Credits.svelte';
  import Scrubber from './Scrubber.svelte';

  const preferences = readableStore(useDesktopPreferences);
  const osReduced = useReducedMotion();
  const reduced = $derived(Boolean($preferences.values.reduceAnimation || osReduced.current));

  const player = readableStore(usePlayer);
  const nowPlaying = $derived($player.nowPlaying);
  const index = $derived($player.index);
  const queue = $derived($player.queue);
  const entry = $derived(queue[index]);
  const playing = $derived($player.status === 'playing' || $player.status === 'buffering');
  const track = $derived(entry?.track && entry.track.videoId === nowPlaying?.videoId ? entry.track : null);

  let automixDissolveActive = $state(false);

  const switchingVersion = $derived($player.switchingVersion);
  const targetVideoId = $derived(
    switchingVersion?.musicVideo ? switchingVersion.videoId : nowPlaying?.videoId
  );
  const hasVideoQuery = useHasVideo(() => targetVideoId);
  const video = $derived(
    switchingVersion?.musicVideo === false && switchingVersion.fading
      ? false
      : hasVideoQuery.current,
  );
  const artworkUrl = $derived(
    switchingVersion?.fading && switchingVersion.musicVideo === false && switchingVersion.thumbnail
      ? switchingVersion.thumbnail
      : (nowPlaying?.artworkUrl ?? null),
  );

  const animatedArt = useTrackCanvas(
    () => nowPlaying?.title,
    () => nowPlaying?.artist,
    () => track?.album?.name,
    () => nowPlaying?.videoId,
    () => nowPlaying?.durationSec,
  );
</script>

{#if !nowPlaying}<div class="grid h-full place-items-center text-tertiary">
    <LogoMark size={26} />
  </div>
{:else}
  <div
    class="group/lcd relative grid h-full {video
      ? 'grid-cols-[78px_minmax(0,1fr)]'
      : 'grid-cols-[44px_minmax(0,1fr)]'} items-center gap-x-2.5 py-1.5 transition-[grid-template-columns] duration-500 ease-[cubic-bezier(0.16,1,0.3,1)]"
  >
    <button
      class="group/art relative block h-full {video
        ? 'w-[78px] bg-black aspect-video'
        : 'w-[44px] aspect-square'} overflow-hidden rounded-[7px] p-0 transition-[width,aspect-ratio,filter,opacity] duration-500 ease-[cubic-bezier(0.16,1,0.3,1)]"
      data-player-artwork="mini"
      aria-label="Open full screen player"
      title="Open full screen player"
      onclick={() => useUi.getState().setFullScreen(true)}
    >
      <AutoMixCover
        entryId={entry?.entryId ?? null}
        videoId={nowPlaying.videoId}
        {artworkUrl}
        pixelSize={64}
        blur={false}
        mini={true}
        {reduced}
        imgClass="size-full object-cover transition-opacity duration-500"
        onDissolveActiveChange={(active) => (automixDissolveActive = active)}
      />
      <div
        class="pointer-events-none absolute inset-0 rounded-[inherit] transition-opacity duration-200 {automixDissolveActive &&
        !video
          ? 'opacity-0'
          : ''}"
      >
        <PlayerArtworkSurface
          source
          motion={animatedArt.current}
          {playing}
          {video}
          requestVideo={Boolean(track?.musicVideo || switchingVersion?.musicVideo)}
        />
      </div>
      <span
        class="absolute inset-0 grid place-items-center bg-[rgb(0_0_0/0.5)] text-white opacity-0 transition-opacity duration-200 group-hover/pill:opacity-100 group-hover/art:opacity-100 group-focus-visible/art:opacity-100 group-has-[[data-scrubber]:hover]/lcd:!opacity-0 group-has-[[data-dragging]]/lcd:!opacity-0"
        aria-hidden="true"><Maximize2 size={16} strokeWidth={2.25} /></span
      >
    </button>
    <div class="relative flex h-full min-w-0 flex-col justify-center pb-2">
      <div
        class="flex min-w-0 flex-col transition-[filter,opacity] group-has-[[data-scrubber]:hover]/lcd:opacity-30 group-has-[[data-scrubber]:hover]/lcd:blur-[3px] group-has-[[data-dragging]]/lcd:opacity-30 group-has-[[data-dragging]]/lcd:blur-[3px]"
      >
        {#if track?.album?.id}<a
            class="min-w-0 max-w-full self-start truncate type-body-emphasized hover:underline"
            href={`#/album/${encodeURIComponent(track.album.id)}`}>{nowPlaying.title}</a
          >{:else}<span class="min-w-0 max-w-full self-start truncate type-body-emphasized"
            >{nowPlaying.title}</span
          >{/if}
        {#if $player.status === 'error'}
          <span class="truncate type-callout-medium text-secondary">{$player.error}</span>
        {:else}
          <span class="truncate type-callout-medium text-secondary">
            <Credits
              videoId={nowPlaying.videoId}
              line={nowPlaying.artist}
              artists={track?.artists ?? []}
              class="cursor-pointer hover:underline focus-visible:underline aria-busy:cursor-progress"
            />
          </span>
        {/if}
      </div>
      <Scrubber />
    </div>
  </div>
{/if}
