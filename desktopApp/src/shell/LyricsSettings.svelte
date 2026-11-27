<script lang="ts">
  import { GripHorizontal, X } from 'lucide-svelte';
  import { reorder } from '@/lib/reorder';
  import Modal from '@/components/Modal.svelte';
  import { readableStore } from '@/lib/reactivity.svelte';
  import { useDesktopPreferences } from '@/desktop/preferences';
  import { useLyricsSettings } from '@/lyrics/settings';
  import { sourceById } from '@/lyrics/sources';
  import { LYRIC_EXTENSION_ORIGINS } from '@/lyrics/http';
  import { useHostAccess } from '@/extension/useHostAccess';
  import { desktop } from '@/desktop/api';
  import { settingsUi } from '@/pages/settingsStyles';
  let { onClose }: { onClose: () => void } = $props();
  const settings = readableStore(useLyricsSettings),
    prefs = readableStore(useDesktopPreferences),
    access = useHostAccess(LYRIC_EXTENSION_ORIGINS);
  let key = $state(''),
    problem = $state('');
  $effect(() => {
    key = $settings.paxsenixKey;
  });
  const section = 'mx-1 mt-[18px] mb-1.5 type-subhead-emphasized uppercase text-secondary',
    note = 'mx-1 mb-2 type-callout text-secondary';
  async function offset(step: number) {
    try {
      await useDesktopPreferences.getState().set({
        lyricsOffsetMs:
          step === 0 ? 0 : Math.max(-5000, Math.min(5000, $prefs.values.lyricsOffsetMs + step)),
      });
    } catch (error) {
      problem = String(error);
    }
  }
</script>

<Modal
  label="Lyric settings"
  {onClose}
  class="flex max-h-[min(720px,calc(100vh-48px))] w-[min(520px,calc(100vw-32px))] animate-dialog-scale-in flex-col rounded-[14px] bg-page shadow-glass"
>
  <header class="flex items-center justify-between px-5 pt-[18px] pb-2">
    <h2 class="type-title-2-emphasized">Lyrics</h2>
    <button
      type="button"
      class="grid size-[30px] place-items-center rounded-full bg-[#333336] text-secondary"
      aria-label="Close"
      title="Close"
      onclick={onClose}><X size={16} /></button
    >
  </header>
  <div class="overflow-y-auto px-5 pb-5">
    <h3 class={section}>Providers</h3>
    <p class={note}>Asked all at once; the first in this order with word-timed lyrics wins.</p>
    <ol
      class="rounded-[10px] bg-quinary"
      use:reorder={{
        onChange: (ids) => useLyricsSettings.getState().setOrder(ids as typeof $settings.order),
      }}
    >
      {#each $settings.order as id (id)}{@const source = sourceById(id)!}
        <li
          data-reorder-id={id}
          class="flex items-center gap-2 py-2 pr-2.5 pl-3 [&+&]:border-t-[0.5px] [&+&]:border-t-divider bg-[var(--opaqueShelfBG)]"
        >
          <label class="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5"
            ><input
              type="checkbox"
              class={settingsUi.switch}
              aria-label={source.label}
              checked={!$settings.disabled.includes(id)}
              onchange={(event) =>
                useLyricsSettings.getState().setEnabled(id, event.currentTarget.checked)}
            /><span class="flex min-w-0 flex-col"
              ><span class="type-body-emphasized">{source.label}</span><span
                class="truncate type-callout text-secondary">{source.detail}</span
              ></span
            ></label
          ><button
            type="button"
            data-reorder-handle
            class="grid size-7 flex-none cursor-grab touch-none place-items-center rounded-[6px] text-secondary hover:text-primary focus-visible:text-primary active:cursor-grabbing"
            aria-label={`Reorder ${source.label}. Use the up and down arrow keys.`}
            title="Drag to reorder"><GripHorizontal size={20} /></button
          >
        </li>{/each}
    </ol>
    <h3 class={section}>Timing</h3>
    <label class="flex cursor-pointer items-center gap-2.5 py-1"
      ><input
        type="checkbox"
        class={settingsUi.switch}
        checked={$settings.preferSyllables}
        onchange={(event) =>
          useLyricsSettings.getState().setPreferSyllables(event.currentTarget.checked)}
      /><span class="type-body">Prefer syllable timing</span></label
    >
    <div class="mt-2 flex flex-wrap items-center gap-2">
      <span class="type-callout text-secondary"
        >Offset: {($prefs.values.lyricsOffsetMs / 1000).toFixed(2)}s</span
      >
      <div class="flex gap-1">
        {#each [-500, -100, 0, 100, 500] as step}<button
            type="button"
            class="rounded-[6px] bg-quaternary px-2 py-1 type-caption-1-emphasized text-secondary hover:text-primary"
            onclick={() => offset(step)}
            >{step === 0 ? 'Reset' : `${step > 0 ? '+' : ''}${step / 1000}s`}</button
          >{/each}
      </div>
    </div>
    {#if !desktop}<h3 class={section}>Extension access</h3>
      <p class={note}>
        {access.access === 'granted'
          ? 'All providers are reachable.'
          : 'KuGou, Musixmatch, Genius and PaxSenix need the BitChord extension.'}
      </p>
      {#if access.access === 'needed'}<button
          type="button"
          class="rounded-[14px] bg-key px-3.5 py-1.5 type-callout-emphasized text-white"
          onclick={access.request}>Allow</button
        >{/if}{/if}
    <h3 class={section}>PaxSenix key</h3>
    <input
      class="w-full rounded-[10px] border-0 bg-quinary px-3 py-2 type-body text-primary"
      type="password"
      aria-label="PaxSenix key"
      placeholder="For PaxSenix: Spotify and Musixmatch"
      bind:value={key}
      onblur={() => useLyricsSettings.getState().setPaxsenixKey(key)}
    />
    <div class="mt-3 flex justify-between">
      <button
        type="button"
        class="rounded-full bg-quinary px-3 py-1.5 type-callout text-secondary hover:text-primary"
        onclick={() => useLyricsSettings.getState().reset()}>Reset to defaults</button
      ><button
        type="button"
        class="rounded-full bg-key px-3 py-1.5 type-callout-emphasized text-white"
        onclick={() => {
          useLyricsSettings.getState().setPaxsenixKey(key);
          onClose();
        }}>Done</button
      >
    </div>
    {#if problem}<p class="mt-2 type-callout text-key" role="alert">{problem}</p>{/if}
  </div>
</Modal>
