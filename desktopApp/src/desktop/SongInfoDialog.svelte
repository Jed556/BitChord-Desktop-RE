<script lang="ts">
  import Copy from 'lucide-svelte/icons/copy';
  import Check from 'lucide-svelte/icons/check';
  import X from 'lucide-svelte/icons/x';
  import Modal from '@/components/Modal.svelte';
  import type { Track } from '@/data/music/types';
  import { formatDuration } from '@/components/music/links';
  import { usePlayer } from '@/state/player';
  import { readableStore } from '@/lib/reactivity.svelte';
  import { playbackStreams, sourceTracks } from './sources';
  import { useDeviceLibrary } from './deviceLibrary';
  let { track, onClose }: { track: Track; onClose: () => void } = $props();
  const player = readableStore(usePlayer),
    device = readableStore(useDeviceLibrary);
  let copied = $state(false),
    problem = $state('');
  const localFile = $derived(
    $device.local.find((f) => f.track.videoId === track.videoId) ??
      $device.jobs.find((j) => j.track.videoId === track.videoId && j.file)?.file ??
      $device.cached?.find((f) => f.track.videoId === track.videoId),
  );
  const stream = $derived(
    $player.nowPlaying?.videoId === track.videoId ? $player.nowPlaying.stream : null,
  );
  const external = $derived(playbackStreams.get(track.videoId)),
    srcTrack = $derived(sourceTracks.get(track.videoId));
  const codec = $derived(
    stream?.codec ??
      external?.codec ??
      localFile?.codec ??
      srcTrack?.format ??
      (track.videoId.startsWith('bclocal:') ? 'Local audio' : null),
  );
  const sampleRateHz = $derived(
      stream?.sampleRateHz ?? external?.sampleRateHz ?? localFile?.sampleRateHz,
    ),
    bitDepth = $derived(stream?.bitDepth ?? external?.bitDepth ?? localFile?.bitDepth),
    bitrateKbps = $derived(stream?.bitrateKbps ?? external?.bitrateKbps),
    channels = $derived(stream?.channels ?? localFile?.channels);
  const sourceLabel = $derived(
    stream?.sourceName ??
      external?.sourceName ??
      srcTrack?.sourceName ??
      (track.videoId.startsWith('bclocal:')
        ? 'Local Music'
        : stream?.client
          ? `YouTube Music (${stream.client} · ${stream.mode})`
          : 'YouTube Music'),
  );
  const rows = $derived([
    { label: 'Title', value: track.title },
    { label: 'Artists', value: track.artists.map((a) => a.name).join(', ') || 'Unknown artist' },
    ...(track.album?.name ? [{ label: 'Album', value: track.album.name }] : []),
    ...(track.durationSec ? [{ label: 'Duration', value: formatDuration(track.durationSec) }] : []),
    { label: 'Track ID', value: track.videoId },
    { label: 'Source', value: sourceLabel },
    ...(codec ? [{ label: 'Format / Codec', value: codec.toUpperCase() }] : []),
    ...(bitDepth ? [{ label: 'Bit depth', value: `${bitDepth}-bit` }] : []),
    ...(sampleRateHz
      ? [{ label: 'Sample rate', value: `${(sampleRateHz / 1000).toFixed(1)} kHz` }]
      : []),
    ...(bitrateKbps ? [{ label: 'Bitrate', value: `${Math.round(bitrateKbps)} kbps` }] : []),
    ...(channels
      ? [
          {
            label: 'Channels',
            value:
              channels === 1 ? 'Mono (1 ch)' : channels === 2 ? 'Stereo (2 ch)' : `${channels} ch`,
          },
        ]
      : []),
    ...(stream?.itag ? [{ label: 'Stream itag', value: stream.itag }] : []),
    ...(typeof track.loudnessDb === 'number'
      ? [{ label: 'Loudness', value: `${track.loudnessDb.toFixed(1)} dB` }]
      : []),
    ...(localFile?.size
      ? [{ label: 'File size', value: `${(localFile.size / (1024 * 1024)).toFixed(2)} MB` }]
      : []),
  ]);
  $effect(() => {
    if (!copied) return;
    const timer = setTimeout(() => (copied = false), 1800);
    return () => clearTimeout(timer);
  });
  async function copyAll() {
    try {
      await navigator.clipboard.writeText(rows.map((r) => `${r.label}: ${r.value}`).join('\n'));
      copied = true;
    } catch (error) {
      problem = String(error);
    }
  }
</script>

<Modal
  label="Song Info"
  {onClose}
  class="w-full max-w-md rounded-2xl border border-white/12 bg-[rgb(24_24_28/0.94)] p-5 text-primary shadow-2xl backdrop-blur-2xl animate-dialog-scale-in"
>
  <div class="mb-4 flex items-center justify-between">
    <div>
      <h2 class="text-base font-semibold">Song info</h2>
      <p class="text-xs text-secondary">Metadata and stream specifications</p>
    </div>
    <div class="flex items-center gap-1.5">
      <button
        class="grid size-8 place-items-center rounded-full bg-white/8 text-secondary hover:bg-white/14 hover:text-primary"
        aria-label="Copy song info"
        title="Copy song info"
        onclick={copyAll}
        >{#if copied}<Check size={15} />{:else}<Copy size={15} />{/if}</button
      ><button
        class="grid size-8 place-items-center rounded-full bg-white/8 text-secondary hover:bg-white/14 hover:text-primary"
        aria-label="Close song info"
        title="Close"
        onclick={onClose}><X size={16} /></button
      >
    </div>
  </div>
  {#if problem}<p role="alert" class="mb-2 text-xs text-destructive">{problem}</p>{/if}
  <div class="max-h-[65vh] space-y-2 overflow-y-auto pr-1 text-xs">
    {#each rows as row (row.label)}<div
        class="flex items-baseline justify-between gap-4 rounded-lg bg-white/[0.04] px-3 py-2"
      >
        <span class="shrink-0 text-secondary">{row.label}</span><span
          class="truncate font-mono text-right text-primary select-all">{row.value}</span
        >
      </div>{/each}
  </div>
</Modal>
