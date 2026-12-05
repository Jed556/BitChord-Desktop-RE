<script lang="ts">
  import { onMount } from 'svelte';
  import { ChevronLeft, Ellipsis } from 'lucide-svelte';
  import {
    useLocalDiscord,
    refreshLocalDiscord,
    discordAudioQualityLine,
    discordActivityButtons,
    resolveDiscordArtwork,
  } from '@/desktop/nativeDiscord';
  import { DEFAULT_DISCORD_OPTIONS, useDiscord, useDiscordOptions } from '@/extension/useDiscord';
  import { getAudio, usePlayer } from '@/state/player';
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
  const localDiscord = readableStore(useLocalDiscord),
    options = readableStore(useDiscordOptions),
    player = readableStore(usePlayer),
    extensionDiscord = useDiscord();

  let elapsedSec = $state(0);
  let durationSec = $state(0);

  onMount(() => {
    if (desktop) refreshLocalDiscord();
  });

  $effect(() => {
    if (embedded) return;
    const syncClock = () => {
      const audio = getAudio();
      const np = $player.nowPlaying;
      elapsedSec = audio && Number.isFinite(audio.currentTime) ? Math.max(0, audio.currentTime) : 0;
      durationSec =
        audio && Number.isFinite(audio.duration) && audio.duration > 0
          ? audio.duration
          : (np?.durationSec ?? 0);
    };
    syncClock();
    if ($player.status !== 'playing' || !$player.nowPlaying) return;
    const id = setInterval(syncClock, 1000);
    return () => clearInterval(id);
  });

  const ACTIVITY_VERBS: Record<'listening' | 'playing' | 'watching' | 'competing', string> = {
    listening: 'Listening to',
    playing: 'Playing',
    watching: 'Watching',
    competing: 'Competing in',
  };

  function formatClock(sec: number): string {
    const whole = Math.max(0, Math.floor(sec));
    const mins = Math.floor(whole / 60);
    const rem = whole % 60;
    return `${mins.toString().padStart(2, '0')}:${rem.toString().padStart(2, '0')}`;
  }

  let profile = $derived.by(() => {
    if ($localDiscord.user) return $localDiscord.user;
    if (extensionDiscord.current.state === 'ready') return extensionDiscord.current.discord.user;
    return null;
  });

  let isConnected = $derived(
    $localDiscord.connected ||
      (extensionDiscord.current.state === 'ready' && extensionDiscord.current.discord.connected),
  );

  let previewTrack = $derived.by(() => {
    const np = $player.nowPlaying;
    const album = $player.queue[$player.index]?.track.album?.name ?? null;
    if (np) {
      return {
        videoId: np.videoId,
        title: np.title,
        artist: np.artist,
        album,
        artworkUrl: np.artworkUrl,
        quality: $localDiscord.showQuality ? discordAudioQualityLine(np.stream) : null,
        elapsed: elapsedSec,
        duration: durationSec > 0 ? durationSec : np.durationSec,
      };
    }
    return {
      videoId: '',
      title: 'Song Title',
      artist: 'Artist Name',
      album: 'Album',
      artworkUrl: null as string | null,
      quality: $localDiscord.showQuality ? 'Lossless · FLAC · 16-bit · 44.1 kHz · Stereo' : null,
      elapsed: 64,
      duration: 215,
    };
  });

  let previewButtons = $derived(discordActivityButtons(previewTrack, $options.options));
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
              checked={$localDiscord.enabled}
              onChange={(enabled) => useLocalDiscord.getState().setEnabled(enabled)}
            />{/snippet}
        </AccountRow>
      {:else}
        <div class="flex items-center gap-3.5 px-4 py-3.5">
          <div class="relative size-13 flex-none">
            {#if profile?.avatarUrl}
              <img
                src={profile.avatarUrl}
                alt={profile.name}
                class="size-13 rounded-full object-cover bg-white/8"
              />
            {:else}
              <div
                class="flex size-13 items-center justify-center rounded-full bg-white/8 text-primary"
              >
                <AccountIcon name="DiscordIcon" class="size-7" />
              </div>
            {/if}
            <span
              class={[
                'absolute -right-0.5 -bottom-0.5 size-3.5 rounded-full ring-2 ring-surface',
                isConnected ? 'bg-[#23a55a]' : 'bg-white/25',
              ]}
              aria-hidden="true"
            ></span>
          </div>
          <div class="min-w-0 flex-1">
            <div class="truncate text-base font-semibold text-primary">
              {profile?.name || (isConnected ? 'Connected as BitChord' : 'Discord desktop')}
            </div>
            <div class="truncate text-sm text-secondary">
              {#if profile?.username}
                @{profile.username}
              {:else if isConnected}
                Desktop RPC connected
              {:else}
                Not connected
              {/if}
            </div>
          </div>
          <button type="button" class={settingsUi.inlineButton} onclick={refreshLocalDiscord}
            >Reconnect</button
          >
        </div>
      {/if}
    </section>
    {#if $localDiscord.problem}<p role="status" class={settingsUi.footer}>{$localDiscord.problem}</p>{/if}
    {#if !embedded}<p class={settingsUi.footer}>
        Uses the Discord app running on this PC. No account sign-in needed. Discord uses BitChord’s
        registered name and icon.
      </p>
      <h2 class={settingsUi.sectionHeader}>Presence</h2>
      <section class={settingsUi.group}>
        <Toggle
          label="Show what you’re playing"
          checked={$localDiscord.enabled}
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
          checked={$localDiscord.showQuality}
          onChange={(value) => useLocalDiscord.getState().setQuality(value)}
        /><Toggle
          label="Show animated artwork"
          detail="Automatically convert and display motion artwork as an animated GIF in Discord when available."
          checked={$options.options.showAnimatedArtwork !== false}
          onChange={(value) => useDiscordOptions.getState().set({ showAnimatedArtwork: value })}
        />{#if $options.options.showAnimatedArtwork !== false}<label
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
              placeholder={DEFAULT_DISCORD_OPTIONS.button2Text}
              value={$options.options.button2Text}
              oninput={(event) =>
                useDiscordOptions.getState().set({ button2Text: event.currentTarget.value })}
            /></label
          >{/if}
      </section>
      <p class={settingsUi.footer}>
        Button text supports {'{song}'}, {'{artist}'} and {'{album}'}. Your Discord availability
        status stays under Discord’s control.
      </p>
      <h2 class={settingsUi.sectionHeader}>{$player.nowPlaying ? 'Preview' : 'Sample preview'}</h2>
      <section aria-label="Discord activity preview" class="@container w-full">
        <div class="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-2 rounded-lg bg-[#2c2d32] p-2 text-[#f2f2f3] @min-[360px]:items-start @min-[360px]:gap-x-3 @min-[360px]:rounded-xl @min-[360px]:p-3">
          <div class="col-span-2 flex items-center justify-between gap-2 text-xs/4 font-semibold">
            <span>{ACTIVITY_VERBS[$options.options.activityType]} BitChord</span>
            <Ellipsis size={16} class="me-1 opacity-70 @min-[360px]:hidden" aria-hidden="true" />
          </div>
          <img
            src={previewTrack.artworkUrl || resolveDiscordArtwork(null, null)}
            alt=""
            title={previewTrack.quality || undefined}
            class="size-[60px] rounded-lg bg-white/8 object-cover @min-[360px]:size-[100px]"
          />
          <div class="contents @min-[360px]:grid @min-[360px]:gap-1.5">
            <div class="min-w-0">
              <div class="truncate text-sm/5 font-bold">{previewTrack.title}</div>
              <div class="truncate text-xs/4 font-medium">{previewTrack.artist}</div>
              {#if previewTrack.duration > 0}
                {@const elapsed = Math.min(previewTrack.elapsed, previewTrack.duration)}
                <div class="mt-1 flex items-center gap-2 font-mono text-xs/4 font-semibold">
                  <span>{formatClock(elapsed)}</span>
                  <div class="h-0.5 flex-1 overflow-hidden rounded-full bg-[#3d3e44]">
                    <div class="h-full rounded-full bg-current" style:width={`${100 * elapsed / previewTrack.duration}%`}></div>
                  </div>
                  <span>{formatClock(previewTrack.duration)}</span>
                </div>
              {/if}
            </div>
            {#if previewButtons.length}
              <div class="col-span-2 mt-1 grid min-w-0 gap-2 @min-[360px]:col-span-1 @min-[360px]:mt-0">
                {#each previewButtons as button}
                  <span class="truncate rounded-lg bg-[#393a3f] px-2 text-center text-sm/8 font-semibold">
                    {button.label}
                  </span>
                {/each}
              </div>
            {/if}
          </div>
        </div>
      </section>
      {/if}
  </div>
</div>
