<script lang="ts">
  import Spinner from '@/components/common/Spinner.svelte';
  import Transport from '@/components/icons/Transport.svelte';
  import { usePlayer } from '@/state/player';
  import { useUi } from '@/state/ui';
  import { readableStore } from '@/lib/reactivity.svelte';
  import Lcd from './Lcd.svelte';
  import VolumeControl from './VolumeControl.svelte';
  import FavoriteAction from '@/components/music/FavoriteAction.svelte';
  import { liquidGlass } from '@/desktop/glass';
  const player = readableStore(usePlayer),
    ui = readableStore(useUi);
  let volumeOpen = $state(false);
  const control = 'grid place-items-center rounded-[6px] disabled:opacity-40';
  const toggle = `${control} size-7 text-secondary aria-pressed:text-key`;
  const transport = `${control} size-7 text-primary`;
  const action = 'grid h-7 w-6 place-items-center rounded-[4px] text-primary aria-pressed:text-key';
  const fading = `${action} transition-opacity group-data-volume-open/actions:pointer-events-none group-data-volume-open/actions:opacity-0`;
  const playing = $derived($player.status === 'playing' || $player.status === 'buffering');
  const loading = $derived($player.status === 'loading' || $player.status === 'buffering');
  const hasTrack = $derived($player.nowPlaying !== null);
  const hasNext = $derived(
    $player.index + 1 < $player.queue.length ||
      $player.repeat !== 'off' ||
      ($player.autoplay && $player.index >= 0),
  );
</script>

<div
  class="player-dock pointer-events-none absolute right-0 bottom-(--player-bottom-offset) left-(--web-navigation-width) z-[calc(var(--z-web-chrome)-1)] flex justify-center px-5 transition-[padding-inline-end] duration-(--duration-panel) ease-panel data-[panel-open=true]:pe-[calc(var(--side-panel-width)+20px)] max-sm:hidden"
  data-panel-open={$ui.sidePanel !== null}
>
  <div
    class="glass-pill group/pill pointer-events-auto relative grid h-(--player-pill-height) w-[min(668px,100%)] grid-cols-[184px_minmax(180px,427px)_minmax(57px,auto)] items-center rounded-pill px-4"
    role="region"
    use:liquidGlass
    aria-label="Player"
  >
    <div class="flex items-center justify-between pr-2">
      <button
        class={toggle}
        aria-label="Shuffle"
        title="Shuffle"
        aria-pressed={$player.shuffle}
        onclick={() => usePlayer.getState().toggleShuffle()}
        ><Transport name="ShuffleIcon" size={28} /></button
      >
      <div class="flex items-center gap-1.5">
        <button
          class={transport}
          disabled={!hasTrack}
          aria-label="Previous"
          title="Previous"
          onclick={() => usePlayer.getState().previous()}
          ><Transport name="BackwardIcon" size={26} /></button
        >
        <button
          class={transport}
          disabled={!hasTrack || loading}
          aria-busy={loading}
          aria-label={loading ? 'Loading song' : playing ? 'Pause' : 'Play'}
          title={loading ? 'Loading song' : playing ? 'Pause' : 'Play'}
          onclick={() => usePlayer.getState().togglePlay()}
          >{#if loading}<Spinner size={20} aria-hidden="true" />{:else}<Transport
              name={playing ? 'PauseIcon' : 'PlayIcon'}
              size={28}
            />{/if}</button
        >
        <button
          class={transport}
          disabled={!hasTrack || !hasNext}
          aria-label="Next"
          title="Next"
          onclick={() => usePlayer.getState().next()}
          ><Transport name="ForwardIcon" size={26} /></button
        >
      </div>
      <button
        class={toggle}
        aria-label={$player.repeat === 'one'
          ? 'Repeat one'
          : $player.repeat === 'all'
            ? 'Repeat all'
            : 'Repeat'}
        title={$player.repeat === 'one'
          ? 'Repeat one'
          : $player.repeat === 'all'
            ? 'Repeat all'
            : 'Repeat'}
        aria-pressed={$player.repeat !== 'off'}
        onclick={() => usePlayer.getState().cycleRepeat()}
        ><Transport
          name={$player.repeat === 'one' ? 'RepeatOneIcon' : 'RepeatIcon'}
          size={28}
        /></button
      >
    </div>
    <div class="h-full min-w-0 px-4"><Lcd /></div>
    <div
      class="group/actions relative flex items-center justify-end gap-[9px]"
      role="group"
      aria-label="Player actions"
      data-volume-open={volumeOpen || undefined}
      onpointerleave={() => (volumeOpen = false)}
      onfocusout={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) volumeOpen = false;
      }}
    >
      <FavoriteAction videoId={$player.nowPlaying?.videoId ?? null} class={fading} /><FavoriteAction
        videoId={$player.nowPlaying?.videoId ?? null}
        dislike
        class={fading}
      />
      <button
        class={fading}
        aria-label="Lyrics"
        title="Lyrics"
        aria-pressed={$ui.sidePanel === 'lyrics'}
        onclick={() => useUi.getState().toggleSidePanel('lyrics')}
        ><Transport
          name={$ui.sidePanel === 'lyrics' ? 'LyricsActiveIcon' : 'LyricsIcon'}
          size={18}
        /></button
      >
      <button
        class={fading}
        aria-label="Up Next"
        title="Up Next"
        aria-pressed={$ui.sidePanel === 'up-next'}
        onclick={() => useUi.getState().toggleSidePanel('up-next')}
        ><Transport name="UpNextIcon" size={18} /></button
      >
      <VolumeControl open={volumeOpen} onOpen={() => (volumeOpen = true)} class={action} />
    </div>
  </div>
</div>
