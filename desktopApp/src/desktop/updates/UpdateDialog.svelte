<script lang="ts">
  import ExternalLink from 'lucide-svelte/icons/external-link';
  import { invoke } from '@/desktop/api';
  import X from 'lucide-svelte/icons/x';
  import Modal from '@/components/Modal.svelte';
  import { readableStore } from '@/lib/reactivity.svelte';
  import {
    closeUpdateDialog,
    downloadAndInstallUpdate,
    openReleasePage,
    useUpdates,
  } from './updateStore';
  import { renderReleaseNotes } from './releaseNotes';

  const updates = readableStore(useUpdates);

  const release = $derived($updates.latestRelease);
  const notes = $derived(renderReleaseNotes(release?.body ?? ''));
  function externalLinks(node: HTMLElement) {
    const open = (event: MouseEvent) => {
      const anchor = event.target instanceof Element && event.target.closest('a');
      if (!anchor) return;
      event.preventDefault();
      void invoke('desktop_open_url', { url: anchor.href });
    };
    node.addEventListener('click', open);
    return { destroy: () => node.removeEventListener('click', open) };
  }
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
  label="Release notes"
  onClose={closeUpdateDialog}
  class="flex max-h-[min(80dvh,48rem)] w-full max-w-3xl flex-col overflow-hidden rounded-3xl border border-divider bg-page text-primary shadow-2xl"
>
  <header class="flex items-start justify-between gap-4 border-b border-divider px-6 py-4">
    <div>
      <h2 class="text-lg font-semibold">
        {$updates.updateAvailable ? 'Update available' : 'Release notes'}
      </h2>
      <p class="mt-1 text-sm text-secondary">
        {#if release}
          {release.name}{release.name.includes(release.version) ? '' : ` · v${release.version}`}
          {release.prerelease ? ' · Beta' : ''}
          {#if $updates.updateAvailable}
            · Installed v{$updates.currentVersion}{/if}
        {:else}
          BitChord Desktop RE
        {/if}
      </p>
    </div>
    <button
      aria-label="Close release notes"
      class="rounded-full p-2 hover:bg-quinary"
      onclick={closeUpdateDialog}><X size={16} /></button
    >
  </header>

  <div class="min-h-0 overflow-auto px-6 py-5">
    {#if $updates.error}
      <p role="alert" class="mb-3 text-sm text-red">{$updates.error}</p>
    {/if}
    {#if notes}
      <article class="notes" use:externalLinks>{@html notes}</article>
    {:else if $updates.checking}
      <p role="status" class="text-sm text-secondary">Loading release notes…</p>
    {:else if !$updates.error}
      <p class="text-sm text-secondary">No release notes are available.</p>
    {/if}
  </div>

  <footer class="border-t border-divider px-6 py-4">
    {#if busy}
      <div role="status" class="mb-3 text-sm">
        {phaseLabel} · {Math.round($updates.progress.progress)}%
      </div>
      <progress class="mb-3 w-full accent-key" max="100" value={$updates.progress.progress}
      ></progress>
    {/if}
    <div class="flex flex-wrap items-center gap-3 text-sm">
      <button
        class="mr-auto inline-flex items-center gap-1.5 text-secondary hover:text-primary"
        onclick={() => void openReleasePage()}
      >
        <ExternalLink size={14} /> Open on GitHub
      </button>
      <button class="rounded-lg bg-quinary px-3 py-2" onclick={closeUpdateDialog}
        >{$updates.updateAvailable ? 'Remind me later' : 'Close'}</button
      >
      {#if $updates.updateAvailable}
        <button
          class="rounded-lg bg-primary px-4 py-2 font-semibold text-page disabled:opacity-50"
          disabled={busy}
          onclick={() => void downloadAndInstallUpdate()}
        >
          {$updates.downloaded ? 'Install update' : 'Download & install'}
        </button>
      {/if}
    </div>
  </footer>
</Modal>

<style>
  .notes {
    font-size: 0.875rem;
    line-height: 1.65;
    overflow-wrap: anywhere;
    user-select: text;
  }
  .notes :global(:is(h1, h2, h3, h4)) {
    font-weight: 650;
    line-height: 1.35;
    margin: 1.4em 0 0.45em;
  }
  .notes :global(h1) {
    font-size: 1.35rem;
  }
  .notes :global(h2),
  .notes :global(h3) {
    font-size: 1.05rem;
  }
  .notes :global(p),
  .notes :global(ul),
  .notes :global(ol) {
    margin-block: 0.5em;
  }
  .notes :global(ul) {
    list-style: disc;
    padding-inline-start: 1.5em;
  }
  .notes :global(ol) {
    list-style: decimal;
    padding-inline-start: 1.5em;
  }
  .notes :global(a) {
    color: var(--keyColor);
    text-decoration: underline;
  }
  .notes :global(table) {
    display: block;
    max-width: 100%;
    overflow-x: auto;
    border-collapse: collapse;
  }
  .notes :global(:is(td, th)) {
    padding: 0.45em 0.65em;
    border: 1px solid var(--labelDivider);
    text-align: start;
  }
  .notes :global(:is(th, code)) {
    background: var(--systemQuinary);
  }
  .notes :global(pre) {
    padding: 0.7em;
    overflow: auto;
    background: var(--systemQuinary);
  }
  .notes :global(blockquote) {
    border-inline-start: 3px solid var(--labelDivider);
    padding-inline-start: 0.9em;
    color: var(--systemSecondary);
  }
  .notes :global(hr) {
    margin-block: 1.25em;
    border-color: var(--labelDivider);
  }
  .notes > :global(:first-child) {
    margin-top: 0;
  }
</style>
