<script lang="ts">
  import { onMount } from 'svelte';
  import { ChevronLeft, ChevronRight, Cloud, History, Sparkles, User, Check } from 'lucide-svelte';
  import PageHeader from '@/components/PageHeader.svelte';
  import Modal from '@/components/Modal.svelte';
  import AccountRow from '@/components/settings/AccountRow.svelte';
  import M3Switch from '@/components/settings/M3Switch.svelte';
  import M3Slider from '@/components/settings/M3Slider.svelte';
  import AccountIcon from '@/components/icons/AccountIcon.svelte';
  import { settingsUi } from './settingsStyles';
  import { useYtAuth, useSetConnected, useSelectChannel } from '@/extension/useYtAuth';
  import {
    useSpotifyAuth,
    useSetSpotifyConnected,
    openSpotifySignIn,
  } from '@/extension/useSpotifyAuth';
  import { useDiscord } from '@/extension/useDiscord';
  import { useLocalDiscord } from '@/desktop/nativeDiscord';
  import {
    useScrobbling,
    refreshScrobbling,
    configureScrobbling,
    loginLastfm,
  } from '@/desktop/scrobbling';
  import { desktop, invoke } from '@/desktop/api';
  import { useDesktopPreferences } from '@/desktop/preferences';
  import { readableStore } from '@/lib/reactivity.svelte';
  import DiscordSettingsPage from './DiscordSettingsPage.svelte';
  let {
    embedded = false,
    onBusyChange,
  }: { embedded?: boolean; onBusyChange?: (busy: boolean) => void } = $props();
  const youtube = useYtAuth(),
    spotify = useSpotifyAuth(),
    discord = useDiscord(),
    connect = useSetConnected(),
    spConnect = useSetSpotifyConnected(),
    select = useSelectChannel();
  const localDiscord = readableStore(useLocalDiscord),
    scrobbling = readableStore(useScrobbling),
    prefs = readableStore(useDesktopPreferences);
  const yt = $derived(youtube.current.state === 'ready' ? youtube.current.auth : null),
    sp = $derived(spotify.current.state === 'ready' ? spotify.current.auth : null),
    active = $derived(yt?.active),
    signedIn = $derived(!!(yt?.signedIn && active));
  const activeAccount = $derived(
    yt?.accounts.find((account) => account.authUser === active?.authUser),
  );
  const userName = $derived(active?.name ?? 'Signed in'),
    userHandle = $derived(
      active?.handle ?? activeAccount?.email ?? (signedIn ? '@' + userName : null),
    ),
    avatar = $derived(active?.avatarUrl ?? activeAccount?.avatarUrl ?? null);
  const spotifyConnected = $derived(!!(sp && (sp.connected || sp.signedIn || sp.browserSignedIn)));
  const discordConnected = $derived(
      $localDiscord.connected ||
        (discord.current.state === 'ready' && discord.current.discord.connected),
    ),
    discordEnabled = $derived(
      $localDiscord.enabled ||
        (discord.current.state === 'ready' && discord.current.discord.enabled),
    );
  const discordSubtitle = $derived(
    !discordConnected
      ? 'Tap to connect'
      : !discordEnabled
        ? 'Connected · presence off'
        : $localDiscord.user?.username
          ? `Sharing as @${$localDiscord.user.username.replace(/^@/, '')}`
          : discord.current.state === 'ready' && discord.current.discord.user?.name
            ? `Sharing as @${discord.current.discord.user.name.replace(/^@/, '')}`
            : 'Sharing what you play',
  );
  const c = $derived($scrobbling.config);
  let modal = $state<'channels' | 'listenbrainz' | 'lastfm' | null>(null),
    token = $state(''),
    username = $state(''),
    password = $state(''),
    apiKey = $state(''),
    apiSecret = $state(''),
    pending = $state(false),
    modalError = $state(''),
    error = $state('');
  $effect(() => {
    onBusyChange?.(pending || spConnect.isPending);
  });
  onMount(() => {
    if (desktop) void refreshScrobbling().catch((problem) => (error = String(problem)));
  });
  async function run(work: () => Promise<unknown>) {
    pending = true;
    error = '';
    try {
      await work();
    } catch (problem) {
      error = String(problem);
    } finally {
      pending = false;
    }
  }
  async function runModal(work: () => Promise<unknown>) {
    pending = true;
    modalError = '';
    try {
      await work();
    } catch (problem) {
      modalError = problem instanceof Error ? problem.message : String(problem);
    } finally {
      pending = false;
    }
  }
  const configure = (change: Record<string, unknown>) => run(() => configureScrobbling(change));
  function signIn(provider: 'youtube' | 'spotify') {
    error = '';
    if (desktop) void run(() => invoke('desktop_sign_in', { provider }));
    else if (provider === 'spotify') {
      openSpotifySignIn();
      spConnect.mutate(true);
    } else {
      window.open(
        'https://accounts.google.com/ServiceLogin?ltmpl=music&service=youtube&passive=true&continue=https%3A%2F%2Fmusic.youtube.com%2F',
        '_blank',
        'noreferrer',
      );
      connect.mutate(true);
    }
  }
  const heading = 'px-4 mb-2 text-xs font-semibold uppercase tracking-wider text-secondary',
    note = 'px-4 mt-2 text-xs text-secondary leading-relaxed',
    separator = 'ml-[54px] border-t-[0.5px] border-divider',
    pillInput =
      'h-9 w-full rounded-full border border-divider bg-quinary px-3.5 type-body text-primary placeholder:text-tertiary focus:border-primary focus:outline-none disabled:opacity-50',
    alertAction =
      'flex h-11 w-full items-center justify-center px-4 transition-colors hover:bg-quaternary disabled:opacity-40';
  const timing = [
    {
      key: 'minDuration' as const,
      title: 'Minimum song duration',
      detail: 'Shorter songs will not scrobble',
      label: 'Minimum song duration',
      fallback: 30,
      min: 15,
      max: 120,
      step: 5,
      unit: 's',
    },
    {
      key: 'delayPercent' as const,
      title: 'Scrobble delay',
      detail: 'How far into a song to scrobble it',
      label: 'Scrobble delay percentage',
      fallback: 50,
      min: 10,
      max: 100,
      step: 1,
      unit: '%',
    },
    {
      key: 'maxDelay' as const,
      title: 'Maximum delay',
      detail: 'Maximum scrobble delay in seconds',
      label: 'Maximum delay seconds',
      fallback: 180,
      min: 30,
      max: 300,
      step: 10,
      unit: 's',
    },
  ];
  const listenBrainzRows = [
    {
      key: 'listenBrainzScrobble' as const,
      label: 'Scrobble tracks',
      detail: 'Log plays to your ListenBrainz timeline',
      aria: 'Toggle ListenBrainz scrobble tracks',
    },
    {
      key: 'listenBrainzPrimary' as const,
      label: 'Only scrobble primary artist',
      detail: 'Use the first artist when a track credits multiple artists',
      aria: 'Toggle ListenBrainz primary artist only',
    },
    {
      key: 'listenBrainzNowPlaying' as const,
      label: 'Now playing',
      detail: 'Update ListenBrainz with what you are listening to',
      aria: 'Toggle ListenBrainz now playing',
    },
  ];
  const scrobbleRows = [
    {
      key: 'lastfmScrobble' as const,
      label: 'Scrobble tracks',
      detail: 'Log plays to your Last.fm timeline',
      aria: 'Toggle scrobble tracks',
    },
    {
      key: 'lastfmPrimary' as const,
      label: 'Only scrobble primary artist',
      detail: 'Use the first artist when a track credits multiple artists',
      aria: 'Toggle Last.fm primary artist only',
    },
    {
      key: 'nowPlaying' as const,
      label: 'Now playing',
      detail: 'Update Last.fm with what you are listening to',
      aria: 'Toggle Last.fm now playing',
    },
    {
      key: 'lastfmLove' as const,
      label: 'Sync liked tracks',
      detail: 'Love and unlove liked songs on Last.fm',
      aria: 'Toggle Last.fm sync liked tracks',
    },
  ];
  const openModal = (kind: 'channels' | 'listenbrainz' | 'lastfm') => {
    apiKey = '';
    apiSecret = '';
    modal = kind;
    modalError = '';
    token = '';
    username = c?.lastfmName ?? '';
    password = '';
  };
  const close = () => {
    if (pending) return;
    modal = null;
    modalError = '';
    apiKey = '';
    apiSecret = '';
    token = '';
    username = '';
    password = '';
  };
  function saveListenBrainz() {
    const trimmed = token.trim();
    void runModal(async () => {
      await configureScrobbling({
        listenBrainzToken: trimmed,
        listenBrainzEnabled: trimmed.length > 0,
      });
      modal = null;
      token = '';
    });
  }
  function submitLastfm() {
    const user = username.trim();
    if (pending || !user || !password) return;
    void runModal(async () => {
      await loginLastfm(user, password, c?.lastfmConfigured ? undefined : { apiKey, apiSecret });
      modal = null;
      apiKey = '';
      apiSecret = '';
      username = '';
      password = '';
    });
  }
</script>

<div class={embedded ? '' : 'mx-auto max-w-[calc(640px+2*var(--body-gutter))] px-(--body-gutter)'}>
  {#if !embedded}
    <a
      href="#/settings"
      class="mt-6 inline-flex items-center gap-1 text-secondary hover:text-primary transition-colors"
      ><ChevronLeft size={16} />Settings</a
    ><PageHeader title="Account & integrations" />
  {/if}
  <div class={embedded ? 'space-y-6' : 'mt-5 mb-[120px] max-w-[640px] space-y-6'}>
    {#if !embedded}
      <div>
        <div class={settingsUi.group}>
          {#if signedIn}<AccountRow
              title={userName}
              detail={userHandle ?? 'YouTube Music account'}
              emphasized
              onSelect={() => openModal('channels')}
              >{#snippet icon()}{#if avatar}<img
                    src={avatar}
                    alt=""
                    class="size-[52px] rounded-full object-cover flex-none ring-1 ring-divider"
                  />{:else}<div
                    class="flex size-[52px] flex-none items-center justify-center rounded-full bg-quaternary text-secondary"
                  >
                    <User size={28} />
                  </div>{/if}{/snippet}{#snippet trailing()}<span></span>{/snippet}</AccountRow
            >
            <div class="border-t-[0.5px] border-divider"></div>
            <AccountRow
              title="Listen as"
              detail={active?.name ?? 'Personal (default)'}
              onSelect={() => openModal('channels')}
              >{#snippet icon()}<AccountIcon
                  name="SwitchAccountIcon"
                  class="size-6 text-primary flex-none"
                />{/snippet}</AccountRow
            >
            <div class="border-t-[0.5px] border-divider"></div>
            <AccountRow
              title="YouTube Premium audio"
              detail="I have Premium: stream the higher-quality ~256 kbps Opus instead of the standard 160 kbps"
              onSelect={() =>
                void run(() =>
                  useDesktopPreferences
                    .getState()
                    .set({ youtubePremiumAudio: !$prefs.values.youtubePremiumAudio }),
                )}
              >{#snippet icon()}<Sparkles
                  class="size-6 text-primary flex-none"
                />{/snippet}{#snippet trailing()}<M3Switch
                  label="Toggle YouTube Premium audio"
                  checked={$prefs.values.youtubePremiumAudio}
                  disabled={pending}
                  onChange={(youtubePremiumAudio) =>
                    void run(() =>
                      useDesktopPreferences.getState().set({ youtubePremiumAudio }),
                    )}
                />{/snippet}</AccountRow
            >
            <div class="border-t-[0.5px] border-divider"></div>
            <button
              type="button"
              class="w-full py-3.5 text-center type-body font-medium text-primary hover:bg-quaternary transition-colors"
              disabled={connect.isPending}
              onclick={() => connect.mutate(false)}>Sign out</button
            >
          {:else}<AccountRow
              title="Not signed in"
              detail="Sign in to your Google account"
              emphasized
              onSelect={() => signIn('youtube')}
              >{#snippet icon()}<div
                  class="flex size-[52px] flex-none items-center justify-center rounded-full bg-quaternary text-secondary"
                >
                  <User size={28} />
                </div>{/snippet}</AccountRow
            >{/if}
        </div>
        {#if signedIn}<p class={note}>
            A Google account can have Personal and Brand profiles. Each has its own library, likes
            and history.
          </p>{/if}
      </div>
    {/if}
    <div>
      <h2 class={heading}>SPOTIFY</h2>
      <div class={settingsUi.group}>
        <AccountRow
          title="Spotify"
          detail={spotifyConnected ? 'Connected' : 'Tap to connect'}
          onSelect={spotifyConnected ? undefined : () => signIn('spotify')}
          >{#snippet icon()}<AccountIcon
              name="SpotifyIcon"
              class="size-6 text-primary flex-none"
            />{/snippet}{#snippet trailing()}<ChevronRight
              size={18}
              class="text-secondary flex-none"
            />{/snippet}</AccountRow
        >{#if spotifyConnected}<div class="border-t-[0.5px] border-divider"></div>
          <button
            type="button"
            class="w-full py-3.5 text-center type-body font-medium text-primary hover:bg-quaternary transition-colors"
            disabled={spConnect.isPending}
            onclick={() => spConnect.mutate(false)}>Disconnect</button
          >{/if}
      </div>
      <p class={note}>Sign in to load your playlists. Playback uses YouTube Music.</p>
    </div>
    <div>
      <h2 class={heading}>{embedded ? 'DISCORD RICH PRESENCE' : 'RICH PRESENCE'}</h2>
      {#if embedded}
        <DiscordSettingsPage embedded />
      {:else}
        <div class={settingsUi.group}>
          <a
            href="#/settings/discord"
            class="flex items-center justify-between p-4 hover:bg-quaternary transition-colors"
            ><span class="flex items-center gap-3.5 min-w-0"
              ><AccountIcon name="DiscordIcon" class="size-6 text-primary flex-none" /><span
                class="flex flex-col min-w-0"
                ><span class="type-body font-medium text-primary">Discord</span><span
                  class="type-callout text-secondary">{discordSubtitle}</span
                ></span
              ></span
            ><ChevronRight size={18} class="text-secondary flex-none" /></a
          >
        </div>
        <p class={note}>Show what you are playing on your Discord profile.</p>
      {/if}
    </div>
    <div>
      <h2 class={heading}>SCROBBLING</h2>
      <div class={settingsUi.group}>
        <AccountRow
          title="ListenBrainz"
          detail={c?.listenBrainzConnected
            ? c.listenBrainzEnabled
              ? 'Connected'
              : 'Connected · scrobbling off'
            : 'Enter a token to enable'}
          onSelect={() => openModal('listenbrainz')}
          >{#snippet icon()}<Cloud
              class="size-6 text-primary flex-none"
            />{/snippet}{#snippet trailing()}<M3Switch
              label="Toggle ListenBrainz"
              checked={!!(c?.listenBrainzConnected && c?.listenBrainzEnabled)}
              disabled={pending}
              onChange={(checked) => {
                if (checked && !c?.listenBrainzConnected) openModal('listenbrainz');
                else void configure({ listenBrainzEnabled: checked });
              }}
            />{/snippet}</AccountRow
        >
        {#if c?.listenBrainzConnected && c.listenBrainzEnabled}{#each listenBrainzRows as row}<div
              class={separator}
            ></div>
            <AccountRow title={row.label} detail={row.detail}
              >{#snippet icon()}<AccountIcon
                  name="GraphicEqIcon"
                  class="size-6 text-primary flex-none"
                />{/snippet}{#snippet trailing()}<M3Switch
                  label={row.aria}
                  checked={!!c?.[row.key]}
                  disabled={pending ||
                    (row.key === 'listenBrainzNowPlaying' && !c?.listenBrainzScrobble)}
                  onChange={(value) => configure({ [row.key]: value })}
                />{/snippet}</AccountRow
            >{/each}{/if}
        <div class={separator}></div>
        <AccountRow
          title="Last.fm"
          detail={c && !c.lastfmConfigured ? 'API credentials required · Tap to set up' : c?.lastfmConnected ? `Signed in as ${c.lastfmName ?? 'User'}` : 'Tap to sign in'}
          onSelect={() => {
            if (c?.lastfmConnected && c.lastfmConfigured) {
              void configure({ disconnectLastfm: true, lastfmEnabled: false });
            } else {
              openModal('lastfm');
            }
          }}
          >{#snippet icon()}<History
              class="size-6 text-primary flex-none"
            />{/snippet}{#snippet trailing()}<M3Switch
              label="Toggle Last.fm"
              checked={!!(c?.lastfmConfigured && c.lastfmConnected && c.lastfmEnabled)}
              disabled={pending}
              onChange={(checked) => {
                if (checked && (!c?.lastfmConnected || !c.lastfmConfigured)) openModal('lastfm');
                else void configure({ lastfmEnabled: checked });
              }}
            />{/snippet}</AccountRow
        >
        {#if c?.lastfmConnected && c.lastfmEnabled}{#each scrobbleRows as row}<div
              class={separator}
            ></div>
            <AccountRow title={row.label} detail={row.detail}
              >{#snippet icon()}<AccountIcon
                  name="GraphicEqIcon"
                  class="size-6 text-primary flex-none"
                />{/snippet}{#snippet trailing()}<M3Switch
                  label={row.aria}
                  checked={!!c?.[row.key]}
                  disabled={pending || (row.key === 'nowPlaying' && !c?.lastfmScrobble)}
                  onChange={(value) => configure({ [row.key]: value })}
                />{/snippet}</AccountRow
            >{/each}{/if}
      </div>
      <p class={note}>Scrobble your listens to Last.fm and ListenBrainz.</p>
      {#if $scrobbling.problem}<p class="px-4 text-xs text-red" role="alert">{$scrobbling.problem}</p>{/if}
    </div>
    {#if (c?.lastfmConnected && c.lastfmEnabled) || (c?.listenBrainzConnected && c.listenBrainzEnabled)}<div>
        <h2 class={heading}>SCROBBLE TIMING</h2>
        <div class={settingsUi.group}>
          {#each timing as row, index}{#if index}<div class={separator}></div>{/if}
            <div class="p-4">
              <div class="flex items-center justify-between">
                <div class="flex items-center gap-3.5 min-w-0">
                  <AccountIcon name="SlidersIcon" class="size-6 text-primary flex-none" />
                  <div class="flex flex-col min-w-0">
                    <span class="type-body font-medium text-primary">{row.title}</span><span
                      class="type-callout text-secondary">{row.detail}</span
                    >
                  </div>
                </div>
                <span class="type-body font-medium text-secondary ml-3 flex-none"
                  >{c?.[row.key] ?? row.fallback}{row.unit}</span
                >
              </div>
              <div class="pl-[38px] pt-3">
                <M3Slider
                  label={row.label}
                  value={c?.[row.key] ?? row.fallback}
                  min={row.min}
                  max={row.max}
                  step={row.step}
                  disabled={pending}
                  onChange={(value) => configure({ [row.key]: value })}
                />
              </div>
            </div>{/each}
        </div>
      </div>{/if}
    {#if error || connect.error || spConnect.error || select.error}<p
        class="px-4 text-xs text-red"
        role="alert"
      >
        {error || String(connect.error ?? spConnect.error ?? select.error)}
      </p>{/if}
  </div>
</div>
{#if modal}<Modal
    label={modal === 'channels'
      ? 'Listen as'
      : modal === 'listenbrainz'
        ? 'ListenBrainz token'
        : 'Last.fm login'}
    onClose={close}
    class={`relative w-full ${modal === 'channels' ? 'max-w-[320px]' : 'max-w-[300px]'} overflow-hidden rounded-[22px] border border-divider bg-thick-material text-primary shadow-glass`}
  >
    {#if modal === 'channels'}
      <div class="px-5 pt-[22px] pb-3.5 text-center">
        <h3 class="type-title-2-emphasized text-primary">Listen as</h3>
        <p class="mt-1.5 type-body-tall text-secondary">
          Choose which profile BitChord uses for your library, likes and history.
        </p>
      </div>
      <div class="max-h-[55vh] overflow-y-auto px-3.5 pb-3.5 space-y-2">
        {#each yt?.accounts ?? [] as account}<div class="space-y-1">
            {#if (yt?.accounts.length ?? 0) > 1}<div
                class="px-2 pt-1 pb-0.5 text-[11px] font-semibold uppercase tracking-wider text-secondary"
              >
                {account.email ?? account.name}
              </div>{/if}
            {#each account.channels as channel}<button
                type="button"
                class={`flex w-full items-center justify-between rounded-[13px] px-3 py-2 text-left transition-colors ${channel.id === active?.id ? 'bg-quaternary text-primary' : 'hover:bg-quinary text-primary'}`}
                onclick={() => {
                  if (channel.id !== active?.id) select.mutate(channel.id);
                  close();
                }}
                ><span class="flex items-center gap-3 min-w-0"
                  >{#if channel.avatarUrl}<img
                      src={channel.avatarUrl}
                      alt=""
                      class="size-9 rounded-full object-cover flex-none ring-1 ring-divider"
                    />{:else}<span
                      class="flex size-9 flex-none items-center justify-center rounded-full bg-quaternary text-secondary"
                      ><User size={18} /></span
                    >{/if}<span class="flex flex-col min-w-0"
                    ><span
                      class={`truncate ${channel.id === active?.id ? 'type-body-emphasized' : 'type-body'}`}
                      >{channel.name}</span
                    ><span class="type-callout text-secondary truncate"
                      >{channel.handle ?? (channel.brand ? 'Brand profile' : 'Personal')}</span
                    >{#if channel.brand}<span class="sr-only">Brand profile</span>{/if}</span
                  ></span
                >{#if channel.id === active?.id}<Check
                    size={16}
                    class="text-primary flex-none"
                  />{/if}</button
              >{/each}
          </div>{/each}{#if !yt?.accounts.length}<p
            class="py-4 text-center type-body text-secondary"
          >
            No additional profiles available.
          </p>{/if}
      </div>
      <div class="border-t-[0.5px] border-divider">
        <button
          type="button"
          class={`${alertAction} type-title-3-emphasized text-primary`}
          onclick={() => {
            close();
            signIn('youtube');
          }}>Add another Google account</button
        >
        <div class="border-t-[0.5px] border-divider"></div>
        <button type="button" class={`${alertAction} type-title-3 text-secondary`} onclick={close}
          >Cancel</button
        >
      </div>
    {:else if modal === 'listenbrainz'}
      <div class="px-5 pt-[22px] pb-3.5 text-center">
        <h3 class="type-title-2-emphasized text-primary">ListenBrainz token</h3>
        <p class={`mt-1.5 type-body-tall ${modalError ? 'text-red' : 'text-secondary'}`}>
          {modalError || 'Paste your ListenBrainz user token to enable scrobbling.'}
        </p>
      </div>
      <form
        onsubmit={(event) => {
          event.preventDefault();
          saveListenBrainz();
        }}
      >
        <div class="px-4 pb-4">
          <input
            type="text"
            autocomplete="off"
            spellcheck="false"
            aria-label="API token"
            placeholder="API token"
            disabled={pending}
            class={pillInput}
            bind:value={token}
          />
        </div>
        <div class="border-t-[0.5px] border-divider">
          <button
            type="submit"
            disabled={pending}
            class={`${alertAction} type-title-3-emphasized text-primary`}>Save</button
          >
          {#if c?.listenBrainzConnected}
            <div class="border-t-[0.5px] border-divider"></div>
            <button
              type="button"
              disabled={pending}
              class={`${alertAction} type-title-3 text-red`}
              onclick={() =>
                void runModal(async () => {
                  await configureScrobbling({
                    disconnectListenBrainz: true,
                    listenBrainzEnabled: false,
                  });
                  modal = null;
                  token = '';
                })}>Disconnect</button
            >
          {/if}
          <div class="border-t-[0.5px] border-divider"></div>
          <button
            type="button"
            disabled={pending}
            class={`${alertAction} type-title-3 text-secondary`}
            onclick={close}>Cancel</button
          >
        </div>
      </form>
    {:else}
      <div class="px-5 pt-[22px] pb-3.5 text-center">
        <h3 class="type-title-2-emphasized text-primary">Last.fm login</h3>
        <p class={`mt-1.5 type-body-tall ${modalError ? 'text-red' : 'text-secondary'}`}>
          {modalError || (c?.lastfmConfigured ? 'Sign in with your Last.fm account to enable scrobbling.' : 'Enter your Last.fm API application credentials and sign in to enable scrobbling.')}
        </p>
      </div>
      <form
        onsubmit={(event) => {
          event.preventDefault();
          submitLastfm();
        }}
      >
        <div class="px-4 pb-4 space-y-2">
          {#if !c?.lastfmConfigured}
            <input type="text" required aria-label="API key" placeholder="API key" spellcheck="false" disabled={pending} class={pillInput} bind:value={apiKey} />
            <input type="password" required aria-label="Shared secret" placeholder="Shared secret" autocomplete="off" disabled={pending} class={pillInput} bind:value={apiSecret} />
          {/if}
          <input
            type="text"
            autocomplete="username"
            spellcheck="false"
            aria-label="Username"
            placeholder="Username"
            disabled={pending}
            class={pillInput}
            bind:value={username}
          />
          <input
            type="password"
            autocomplete="current-password"
            aria-label="Password"
            placeholder="Password"
            disabled={pending}
            class={pillInput}
            bind:value={password}
          />
        </div>
        <div class="border-t-[0.5px] border-divider">
          <button
            type="submit"
            disabled={pending || !username.trim() || !password}
            class={`${alertAction} type-title-3-emphasized text-primary`}
            >{pending ? 'Signing in…' : 'Sign in'}</button
          >
          <div class="border-t-[0.5px] border-divider"></div>
          <button
            type="button"
            disabled={pending}
            class={`${alertAction} type-title-3 text-secondary`}
            onclick={close}>Cancel</button
          >
        </div>
      </form>
    {/if}
  </Modal>{/if}
