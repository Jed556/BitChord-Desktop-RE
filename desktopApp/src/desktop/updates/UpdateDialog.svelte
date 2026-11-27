<script lang="ts">
  import ExternalLink from 'lucide-svelte/icons/external-link';
  import Sparkles from 'lucide-svelte/icons/sparkles';
  import X from 'lucide-svelte/icons/x';
  import Modal from '@/components/Modal.svelte';
  import { readableStore } from '@/lib/reactivity.svelte';
  import {
    closeUpdateDialog,
    downloadAndInstallUpdate,
    openReleasePage,
    useUpdates,
  } from './updateStore';
  import { parseChangelog } from './versionUtils';

  const updates = readableStore(useUpdates);

  const release = $derived($updates.latestRelease);
  const changelogLines = $derived(parseChangelog(release?.body));
  const busy = $derived($updates.preparing || $updates.downloading || $updates.applying);

  const phaseLabel = $derived.by(() => {
    switch ($updates.progress.phase) {
      case 'preparing':
        return 'Preparing update…';
      case 'downloading':
        return 'Downloading update…';
      case 'verifying':
        return 'Verifying signature…';
      case 'extracting':
        return 'Extracting package…';
      case 'installing':
        return 'Installing update…';
      case 'restarting':
        return 'Restarting BitChord…';
    }
  });
</script>

<Modal
  label="Software Update"
  onClose={closeUpdateDialog}
  class="w-full max-w-lg rounded-2xl border border-white/12 bg-[rgb(24_24_28/0.94)] p-5 text-primary shadow-2xl backdrop-blur-2xl animate-dialog-scale-in"
>
  <div class="mb-4 flex items-center justify-between gap-3">
    <div class="flex items-center gap-2.5">
      <div class="grid size-8 place-items-center rounded-full bg-emerald-500/15 text-emerald-400">
        <Sparkles size={16} />
      </div>
      <div>
        <h2 class="text-base font-semibold">Update available</h2>
        <p class="text-xs text-secondary">
          BitChord Desktop RE v{$updates.latestVersion} (current: v{$updates.currentVersion})
        </p>
      </div>
    </div>
    <button
      class="grid size-8 place-items-center rounded-full bg-white/8 text-secondary hover:bg-white/14 hover:text-primary"
      aria-label="Close update dialog"
      title="Close"
      onclick={closeUpdateDialog}
    >
      <X size={16} />
    </button>
  </div>

  <div class="space-y-3">
    <div class="rounded-xl bg-white/[0.05] px-3.5 py-2.5">
      <div class="flex items-center gap-2">
        <span class="text-sm font-semibold text-emerald-400">v{$updates.latestVersion}</span>
        {#if release?.prerelease}
          <span
            class="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold tracking-wide text-amber-400 uppercase"
          >
            Beta
          </span>
        {/if}
        {#if $updates.downloaded}
          <span
            class="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold tracking-wide text-emerald-400 uppercase"
          >
            Ready
          </span>
        {/if}
      </div>
      <p class="mt-0.5 text-xs text-primary">{release?.name || `v${$updates.latestVersion}`}</p>
      <p class="mt-0.5 text-xs text-secondary">
        Signed native update package for this installation.
      </p>
    </div>

    {#if busy}
      <div class="space-y-1.5 rounded-xl bg-white/[0.04] px-3.5 py-2.5">
        <div class="flex items-center justify-between text-xs">
          <span class="text-primary">{phaseLabel}</span>
          <span class="tabular-nums text-secondary">{Math.round($updates.progress.progress)}%</span>
        </div>
        <div class="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
          <div
            class="h-full rounded-full bg-emerald-400 transition-[width] duration-150"
            style:width={`${Math.max(0, Math.min(100, $updates.progress.progress))}%`}
          ></div>
        </div>
      </div>
    {/if}

    {#if $updates.error}
      <p role="alert" class="rounded-xl bg-red-500/10 px-3.5 py-2 text-xs text-red-300">
        {$updates.error}
      </p>
    {/if}

    {#if changelogLines.length}
      <div class="max-h-56 space-y-1.5 overflow-y-auto rounded-xl bg-white/[0.04] p-3.5 text-xs">
        {#each changelogLines as line}
          {#if line.startsWith('### ')}
            <h3 class="pt-1 font-semibold text-primary first:pt-0">{line.slice(4)}</h3>
          {:else}
            <p class="leading-relaxed text-secondary">{line.slice(2)}</p>
          {/if}
        {/each}
      </div>
    {/if}
  </div>

  <div class="mt-4 flex flex-wrap items-center justify-between gap-2">
    <button
      class="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium text-secondary hover:bg-white/8 hover:text-primary"
      onclick={() => void openReleasePage()}
    >
      <ExternalLink size={13} />
      <span>View release notes</span>
    </button>
    <div class="ml-auto flex items-center gap-2">
      <button
        class="rounded-full bg-white/10 px-3.5 py-1.5 text-xs font-medium text-primary hover:bg-white/15"
        onclick={closeUpdateDialog}
      >
        Remind me later
      </button>
      <button
        class="rounded-full bg-white px-4 py-1.5 text-xs font-semibold text-black hover:bg-white/90 disabled:opacity-50"
        disabled={busy || !release}
        onclick={() => void downloadAndInstallUpdate()}
      >
        {$updates.downloaded ? 'Install update' : 'Download & install'}
      </button>
    </div>
  </div>
</Modal>
