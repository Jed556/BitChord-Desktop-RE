<script lang="ts">
  import { usePlayer } from '@/state/player';
  import { readableStore } from '@/lib/reactivity.svelte';
  import Transport from '@/components/icons/Transport.svelte';
  let {
    open,
    onOpen,
    class: className,
  }: { open: boolean; onOpen: () => void; class: string } = $props();
  const player = readableStore(usePlayer);
  const level = $derived($player.muted ? 0 : $player.volume);
  const slider =
    'absolute top-1/2 right-[var(--volume-gap,33px)] mx-0 mb-0 -mt-2 block h-4 w-24 cursor-pointer appearance-none bg-transparent pointer-events-none translate-x-2 opacity-0 transition-[opacity,translate] data-open:pointer-events-auto data-open:translate-none data-open:opacity-100 [&::-webkit-slider-runnable-track]:h-1 [&::-webkit-slider-runnable-track]:rounded-[2px] [&::-webkit-slider-runnable-track]:bg-[linear-gradient(to_right,var(--systemPrimary)_var(--fill),var(--systemQuaternary)_var(--fill))] [&::-moz-range-track]:h-1 [&::-moz-range-track]:rounded-[2px] [&::-moz-range-track]:bg-[linear-gradient(to_right,var(--systemPrimary)_var(--fill),var(--systemQuaternary)_var(--fill))] [&::-webkit-slider-thumb]:-mt-1 [&::-webkit-slider-thumb]:size-3 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-white [&::-webkit-slider-thumb]:shadow-[0_0_2px_#0006] [&::-moz-range-thumb]:size-3 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-white [&::-moz-range-thumb]:shadow-[0_0_2px_#0006]';
</script>

<input
  class={slider}
  data-open={open || undefined}
  type="range"
  min="0"
  max="1"
  step="0.01"
  value={level}
  aria-label="Volume"
  title={`Volume: ${Math.round(level * 100)}%`}
  tabindex={open ? 0 : -1}
  style:--fill={`${level * 100}%`}
  oninput={(event) => usePlayer.getState().setVolume(+event.currentTarget.value)}
/>
<button
  class={className}
  aria-label={$player.muted ? 'Unmute' : 'Mute'}
  title={$player.muted ? 'Unmute' : 'Mute'}
  aria-pressed={$player.muted}
  onclick={() => usePlayer.getState().toggleMute()}
  onpointerenter={onOpen}
  onfocus={onOpen}><Transport name="VolumeIcon" {level} size={20} /></button
>
