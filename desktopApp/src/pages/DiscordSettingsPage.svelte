<script lang="ts">
  import { onMount } from 'svelte';
  import { ChevronLeft } from 'lucide-svelte';
  import { useLocalDiscord, refreshLocalDiscord } from '@/desktop/nativeDiscord';
  import { useDiscordOptions } from '@/extension/useDiscord';
  import { readableStore } from '@/lib/reactivity.svelte';
  import { desktop } from '@/desktop/api';
  import PageHeader from '@/components/PageHeader.svelte';
  import Select from '@/components/Select.svelte';
  import Toggle from '@/components/settings/Toggle.svelte';
  import AccountRow from '@/components/settings/AccountRow.svelte';
  import AccountIcon from '@/components/icons/AccountIcon.svelte';
  import M3Switch from '@/components/settings/M3Switch.svelte';
  import { settingsUi } from './settingsStyles';
  let { embedded = false }: { embedded?: boolean } = $props();
  const state = readableStore(useLocalDiscord),
    options = readableStore(useDiscordOptions);
  onMount(() => {
    if (desktop) refreshLocalDiscord();
  });
</script>

<div class={embedded ? '' : settingsUi.centered}>
  {#if !embedded}
    <a
      href="#/settings/accounts"
      class="mx-(--body-gutter) mt-6 inline-flex items-center gap-1 text-secondary"
      ><ChevronLeft size={16} />Accounts</a
    ><PageHeader title="Discord" />
  {/if}
  <div class={embedded ? '' : settingsUi.body}>
    <section class={settingsUi.group}>
      {#if embedded}
        <AccountRow title="Discord" detail="Show what you’re playing">
          {#snippet icon()}<AccountIcon
              name="DiscordIcon"
              class="size-6 text-primary flex-none"
            />{/snippet}
          {#snippet trailing()}<M3Switch
              label="Show what you’re playing"
              checked={$state.enabled}
              onChange={(enabled) => useLocalDiscord.getState().setEnabled(enabled)}
            />{/snippet}
        </AccountRow>
      {:else}
        <div class={settingsUi.row}>
          <span>Discord desktop</span><span class={settingsUi.value}
            >{$state.connected ? 'Connected as BitChord' : 'Not connected'}<button
              type="button"
              class={settingsUi.inlineButton}
              onclick={refreshLocalDiscord}>Reconnect</button
            ></span
          >
        </div>
      {/if}
    </section>
    {#if $state.problem}<p role="status" class={settingsUi.footer}>{$state.problem}</p>{/if}
    {#if !embedded}<p class={settingsUi.footer}>
        Uses the Discord app running on this PC. No account sign-in needed. Discord uses BitChord’s
        registered name and icon.
      </p>
      <h2 class={settingsUi.sectionHeader}>Presence</h2>
      <section class={settingsUi.group}>
        <Toggle
          label="Show what you’re playing"
          checked={$state.enabled}
          onChange={(enabled) => useLocalDiscord.getState().setEnabled(enabled)}
        />
        <div class={settingsUi.controlRow}>
          <span>Activity</span><Select
            label="Activity"
            value={$options.options.activityType}
            options={[
              { value: 'listening', label: 'Listening to' },
              { value: 'playing', label: 'Playing' },
              { value: 'watching', label: 'Watching' },
              { value: 'competing', label: 'Competing in' },
            ]}
            onChange={(activityType) => useDiscordOptions.getState().set({ activityType })}
          />
        </div>
        <Toggle
          label="Lead with the song"
          detail="Member lists show the song title instead of the artist."
          checked={$options.options.useDetails}
          onChange={(useDetails) => useDiscordOptions.getState().set({ useDetails })}
        /><Toggle
          label="Show audio quality"
          detail="Show the current lossless stream format with the artwork."
          checked={$state.showQuality}
          onChange={(value) => useLocalDiscord.getState().setQuality(value)}
        /><Toggle
          label="Show animated artwork"
          detail="Automatically convert and display motion artwork as an animated GIF in Discord when available."
          checked={$state.showAnimatedArtwork ?? true}
          onChange={(value) => {
            useLocalDiscord.getState().setAnimatedArtwork(value);
            useDiscordOptions.getState().set({ showAnimatedArtwork: value });
          }}
        />{#if ($state.showAnimatedArtwork ?? true) && $options.options.showAnimatedArtwork !== false}<label
            class={settingsUi.controlRow}
            ><span>Animation converter URL (optional)</span><input
              class={settingsUi.input}
              placeholder="e.g. https://my-converter.com/gif?url={'{url}'}"
              value={$options.options.animatedArtworkConverter ?? ''}
              oninput={(event) =>
                useDiscordOptions
                  .getState()
                  .set({ animatedArtworkConverter: event.currentTarget.value })}
            /></label
          >{/if}<Toggle
          label="Listen button"
          checked={$options.options.button1Visible}
          onChange={(button1Visible) => useDiscordOptions.getState().set({ button1Visible })}
        />{#if $options.options.button1Visible}<label class={settingsUi.controlRow}
            ><span>Listen button text</span><input
              class={settingsUi.input}
              placeholder="Listen on YouTube Music"
              value={$options.options.button1Text}
              oninput={(event) =>
                useDiscordOptions.getState().set({ button1Text: event.currentTarget.value })}
            /></label
          >{/if}<Toggle
          label="BitChord button"
          checked={$options.options.button2Visible}
          onChange={(button2Visible) => useDiscordOptions.getState().set({ button2Visible })}
        />{#if $options.options.button2Visible}<label class={settingsUi.controlRow}
            ><span>BitChord button text</span><input
              class={settingsUi.input}
              placeholder="BitChord Desktop"
              value={$options.options.button2Text}
              oninput={(event) =>
                useDiscordOptions.getState().set({ button2Text: event.currentTarget.value })}
            /></label
          >{/if}
      </section>
      <p class={settingsUi.footer}>
        Button text supports {'{song}'}, {'{artist}'} and {'{album}'}. Your Discord availability
        status stays under Discord’s control.
      </p>{/if}
  </div>
</div>
