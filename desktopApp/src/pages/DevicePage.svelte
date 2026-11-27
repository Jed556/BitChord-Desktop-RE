<script lang="ts">
  import { ChevronLeft, Pause, RotateCw, Trash2 } from 'lucide-svelte';
  import { readableStore } from '@/lib/reactivity.svelte';
  import {
    downloadTrack,
    pauseDownload,
    removeDownload,
    scanLocal,
    useDeviceLibrary,
    type DownloadJob,
  } from '@/desktop/deviceLibrary';
  import { useListeningStats, aggregateListening } from '@/desktop/listeningStats';
  import { useYtAuth } from '@/extension/useYtAuth';
  import TrackList from '@/components/music/TrackList.svelte';
  import TrackSkeleton from '@/components/music/TrackSkeleton.svelte';
  import Artwork from '@/components/music/Artwork.svelte';
  import ReplayCardRow from '@/components/music/ReplayCardRow.svelte';
  import { desktop } from '@/desktop/api';

  let { kind }: { kind: string } = $props();
  const device = readableStore(useDeviceLibrary),
    stats = readableStore(useListeningStats),
    ytAuth = useYtAuth();
  let pending = $state(false),
    problem = $state(''),
    busyJobs = $state<Record<string, boolean>>({});

  const totals = $derived(aggregateListening($stats.events));
  const holder = $derived(
    ytAuth.current.state === 'ready' ? (ytAuth.current.auth.active?.name ?? 'Listener') : 'Listener',
  );
  const title = $derived(
    kind === 'local-music'
      ? 'Local Music'
      : kind === 'downloads'
        ? 'Downloads'
        : kind === 'cached-songs'
          ? 'Cached songs'
          : kind === 'replay'
            ? 'Replay'
            : 'History',
  );
  const tracks = $derived(
    kind === 'local-music'
      ? $device.local.map((file) => file.track)
      : kind === 'downloads'
        ? $device.jobs
            .filter((job) => !job.cache && job.status === 'completed')
            .map((job) => job.track)
        : kind === 'cached-songs'
          ? ($device.cached ?? []).map((file) => file.track)
          : kind === 'replay'
            ? totals.songs.map((song) => song.track)
            : $device.history.map((entry) => entry.track),
  );
  const pendingJobs = $derived(
    kind === 'downloads'
      ? $device.jobs.filter((job) => !job.cache && job.status !== 'completed')
      : [],
  );

  async function scan(choose: 'folder' | 'files') {
    pending = true;
    try {
      await scanLocal(choose);
    } catch (error) {
      problem = String(error);
    } finally {
      pending = false;
    }
  }

  function formatMb(bytes: number): string {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function jobDetail(job: DownloadJob): string {
    if (job.status === 'error') return `error${job.error ? ` · ${job.error}` : ''}`;
    if (job.status === 'downloading') {
      if (job.total && job.total > 0) {
        const pct = Math.min(100, Math.round((job.downloaded / job.total) * 100));
        return `downloading · ${pct}% (${formatMb(job.downloaded)} / ${formatMb(job.total)})`;
      }
      if (job.downloaded > 0) return `downloading · ${formatMb(job.downloaded)}`;
    }
    return job.status;
  }

  async function retryJob(job: DownloadJob) {
    busyJobs = { ...busyJobs, [job.id]: true };
    problem = '';
    try {
      await downloadTrack(job.track);
    } catch (error) {
      problem = error instanceof Error ? error.message : String(error);
    } finally {
      const next = { ...busyJobs };
      delete next[job.id];
      busyJobs = next;
    }
  }

  async function pauseJob(job: DownloadJob) {
    busyJobs = { ...busyJobs, [job.id]: true };
    problem = '';
    try {
      await pauseDownload(job.id);
    } catch (error) {
      problem = error instanceof Error ? error.message : String(error);
    } finally {
      const next = { ...busyJobs };
      delete next[job.id];
      busyJobs = next;
    }
  }

  async function removeJob(job: DownloadJob) {
    busyJobs = { ...busyJobs, [job.id]: true };
    problem = '';
    try {
      await removeDownload(job.id);
    } catch (error) {
      problem = error instanceof Error ? error.message : String(error);
    } finally {
      const next = { ...busyJobs };
      delete next[job.id];
      busyJobs = next;
    }
  }
</script>

<div class="mx-(--body-gutter) pt-6 pb-4">
  <a
    href="#/library"
    class="mb-2 inline-flex items-center gap-1 type-callout-emphasized text-key hover:underline"
  >
    <ChevronLeft size={16} strokeWidth={2.3} />Library
  </a>
  <h1 class="type-header-emphasized">{title}</h1>
</div>

{#if kind === 'local-music'}<div class="button-row">
    <button class="primary" disabled={pending || !desktop} onclick={() => scan('folder')}
      >Add folder</button
    ><button class="secondary" disabled={pending || !desktop} onclick={() => scan('files')}
      >Add files</button
    >
  </div>{/if}
{#if kind === 'replay'}
  <ReplayCardRow events={$stats.events} {holder} />
  <div class="listening-summary">
    <div>
      <strong>{Math.round(totals.ms / 60_000).toLocaleString()}</strong><span>minutes listened</span
      >
    </div>
    <div><strong>{totals.plays.toLocaleString()}</strong><span>plays</span></div>
    <div><strong>{totals.artists.length.toLocaleString()}</strong><span>artists</span></div>
  </div>
{/if}
{#if problem || $device.error}<p class="error" role="alert">{problem || $device.error}</p>{/if}
{#if kind === 'downloads' && pendingJobs.length > 0}
  <div class="mx-(--body-gutter) mb-4 flex flex-col gap-2">
    {#each pendingJobs as job (job.id)}
      {@const active = ['queued', 'downloading', 'pausing'].includes(job.status)}
      {@const busy = !!busyJobs[job.id]}
      <div
        class="flex items-center gap-3 rounded-lg border border-divider bg-quinary/40 px-3 py-2.5"
      >
        <div class="size-10 shrink-0">
          <Artwork url={job.track.thumbnail} title={job.track.title} size={40} maxPixels={120} />
        </div>
        <div class="min-w-0 flex-1">
          <div class="truncate type-callout font-medium">{job.track.title}</div>
          <div
            class={`truncate text-[12px] ${job.status === 'error' ? 'text-key' : 'text-secondary'}`}
          >
            {jobDetail(job)}
          </div>
        </div>
        <div class="flex shrink-0 items-center gap-1.5">
          {#if active}
            <button
              type="button"
              class="inline-flex h-8 items-center gap-1 rounded-md bg-quinary px-2.5 text-[12px] font-medium hover:bg-quaternary disabled:opacity-50"
              disabled={busy || job.status === 'pausing'}
              onclick={() => pauseJob(job)}
            >
              <Pause size={13} />Pause
            </button>
          {:else}
            <button
              type="button"
              class="inline-flex h-8 items-center gap-1 rounded-md bg-quinary px-2.5 text-[12px] font-medium hover:bg-quaternary disabled:opacity-50"
              disabled={busy}
              onclick={() => retryJob(job)}
            >
              <RotateCw size={13} />Retry
            </button>
            <button
              type="button"
              class="inline-flex size-8 items-center justify-center rounded-md bg-quinary text-secondary hover:bg-quaternary hover:text-primary disabled:opacity-50"
              aria-label={`Remove ${job.track.title}`}
              title="Remove"
              disabled={busy}
              onclick={() => removeJob(job)}
            >
              <Trash2 size={14} />
            </button>
          {/if}
        </div>
      </div>
    {/each}
  </div>
{/if}
{#if pending}<TrackSkeleton count={5} />{/if}
{#if !tracks.length && !pending && !pendingJobs.length}<div class="empty-state">
    <h2>
      {kind === 'local-music'
        ? 'Bring your music with you'
        : kind === 'downloads'
          ? 'No downloads yet'
          : kind === 'cached-songs'
            ? 'No cached songs yet'
            : 'Your music will appear here'}
    </h2>
    <p>
      {kind === 'local-music'
        ? 'Add audio files or a folder to build your local library.'
        : kind === 'downloads'
          ? 'Download songs from their menu to keep them for offline playback.'
          : kind === 'cached-songs'
            ? 'Songs you stream are cached here for faster playback.'
            : 'Start listening to build your history and listening stats.'}
    </p>
  </div>{:else if tracks.length}<TrackList {tracks} source={{ title, type: 'library' }} />{/if}
