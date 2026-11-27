<script lang="ts">
  import { version } from '../../package.json';
  import { desktop } from '@/desktop/api';
  import { readableStore } from '@/lib/reactivity.svelte';
  import { checkForUpdates, openUpdateDialog, useUpdates } from './updates/updateStore';

  const updates = readableStore(useUpdates);
</script>

<footer class="mt-9 pb-6 text-center text-xs leading-6 text-secondary">
  <p>
    BitChord Desktop RE {version}
    {#if desktop}
      ·
      {#if $updates.updateAvailable}
        <button class="underline text-primary cursor-pointer" onclick={openUpdateDialog}>
          Update available (v{$updates.latestVersion})
        </button>
      {:else}
        <button
          class="underline cursor-pointer disabled:opacity-50"
          disabled={$updates.checking}
          onclick={() => void checkForUpdates(true)}
        >
          {$updates.checking ? 'Checking for updates…' : 'Check for updates'}
        </button>
      {/if}
    {/if}
    <a
      href="https://github.com/Jed556/BitChord-Desktop-RE"
      target="_blank"
      rel="noreferrer"
      class="underline">GitHub</a
    >
    <a href="https://github.com/Jed556" target="_blank" rel="noreferrer" class="underline"
      >Developer</a
    >
  </p>
  <p class="mt-3">
    Based on BitChord
    <a
      href="https://github.com/kushagrasinghx/BitChord"
      target="_blank"
      rel="noreferrer"
      class="underline">GitHub</a
    >
    <a href="https://github.com/kushagrasinghx" target="_blank" rel="noreferrer" class="underline"
      >Developer</a
    >
    <a href="https://discord.gg/pDdKfrdHY6" target="_blank" rel="noreferrer" class="underline"
      >Discord</a
    >
    <a href="https://bitchord.kushagrasingh.in/" target="_blank" rel="noreferrer" class="underline"
      >Website</a
    >
  </p>
  <p>~YouTube Music &amp; Listen Together Backend</p>
</footer>
