<script lang="ts">
  import { onMount } from 'svelte';
  import { Search } from 'lucide-svelte';
  import PageHeader from '@/components/PageHeader.svelte';
  import SettingRow from '@/components/settings/SettingRow.svelte';
  import AppearancePreview from '@/components/settings/AppearancePreview.svelte';
  import Modal from '@/components/Modal.svelte';
  import SettingsFooter from '@/desktop/SettingsFooter.svelte';
  import SettingsRowIcon from '@/desktop/SettingsRowIcon.svelte';
  import { route, navigate } from '@/routes';
  import LyricsSettings from '@/shell/LyricsSettings.svelte';
  import { settingsUi } from './settingsStyles';
  import {
    settingsSections,
    filterSettings,
    settingsOverview,
    settingsChoice,
    type StorageUsage,
    type ConfirmAction,
  } from './settingsModel';
  import {
    useDesktopPreferences,
    usePlatformStatus,
    type DesktopPreferences,
  } from '@/desktop/preferences';
  import {
    useDeviceLibrary,
    scanLocal,
    storageAction,
    reportDeviceError,
  } from '@/desktop/deviceLibrary';
  import { usePlayer } from '@/state/player';
  import { useTheme } from '@/state/theme';
  import { useAnalysisSettings } from '@/playback/automix/performance';
  import { useAutomixSettings } from '@/playback/automix/settings';
  import { readableStore } from '@/lib/reactivity.svelte';
  import { useI18n } from '@/desktop/i18n';
  import { desktop, invoke } from '@/desktop/api';
  const prefs = readableStore(useDesktopPreferences),
    platform = readableStore(usePlatformStatus),
    player = readableStore(usePlayer),
    theme = readableStore(useTheme),
    analysis = readableStore(useAnalysisSettings),
    automix = readableStore(useAutomixSettings),
    device = readableStore(useDeviceLibrary),
    i18n = useI18n();
  let search = $state(sessionStorage.getItem('bitchord:settings-search') ?? ''),
    lyrics = $state(false),
    usage = $state<StorageUsage | null>(null),
    busy = $state(false),
    message = $state<string | null>(null),
    confirm = $state<ConfirmAction>(null);
  let disposed = false;
  const supportsAtmos = !!document.createElement('audio').canPlayType('audio/mp4; codecs="ec-3"');
  async function refreshUsage() {
    if (!desktop) return;
    try {
      const value = await invoke<StorageUsage>('desktop_storage');
      if (!disposed) usage = value;
    } catch (error) {
      if (!disposed) reportDeviceError(error);
    }
  }
  onMount(() => {
    void refreshUsage();
    return () => {
      disposed = true;
    };
  });
  async function change(value: Partial<DesktopPreferences>) {
    try {
      await useDesktopPreferences.getState().set(value);
      if (desktop) {
        if ('audioCacheLimitMb' in value) await storageAction('prune');
        if ('filterNonMusicAudio' in value) await scanLocal();
        await refreshUsage();
      }
    } catch (error) {
      message = String(error);
    }
  }
  function run(work: () => Promise<unknown>, success?: string) {
    busy = true;
    message = null;
    void work()
      .then(() => {
        if (!disposed) {
          if (success) message = success;
          void refreshUsage();
        }
      })
      .catch((error) => {
        if (!disposed) message = String(error);
      })
      .finally(() => {
        if (!disposed) busy = false;
      });
  }
  const sections = $derived(
    settingsSections({
      p: $prefs.values,
      platform: $platform.status,
      player: $player,
      theme: $theme,
      analysis: $analysis,
      automix: $automix,
      folders: $device.folders,
      usage,
      supportsAtmos,
      t: i18n.t,
      u: i18n.u,
      set: $prefs.set,
      change,
      run,
      osSettings: (page) => run(() => invoke('desktop_system_settings', { page })),
      setLyrics: (value) => (lyrics = value),
      setConfirm: (value) => (confirm = value),
      setMessage: (value) => (message = value),
      scanLocal,
      storageAction,
      invoke,
    }),
  );
  const category = $derived(
    sections.find(
      (section) => section.id === $route.id && !['accounts', 'audio_quality'].includes(section.id),
    ),
  );
  const choice = $derived(
    $route.id.startsWith('choice/') ? settingsChoice(sections, $route.id.slice(7)) : null,
  );
  const from = $derived($route.query.get('from'));
  const back = $derived(
    choice
      ? from === '/settings' || sections.some((section) => from === `/settings/${section.id}`)
        ? from!
        : choice.parent
      : '/settings',
  );
  const filtered = $derived(
    category
      ? filterSettings([category], '')
      : filterSettings(search.trim() ? sections : settingsOverview(sections), search),
  );
  const backTitle = $derived(
    sections.find((section) => `/settings/${section.id}` === back)?.title || i18n.u('Settings'),
  );
  function searchChanged(value: string) {
    search = value;
    sessionStorage.setItem('bitchord:settings-search', search);
    document.getElementById('scrollable-page')?.scrollTo({ top: 0 });
  }
  async function confirmAction() {
    const action = confirm;
    confirm = null;
    if (action === 'import') {
      if ($player.status === 'playing') usePlayer.getState().togglePlay();
      const renderer = await invoke<Record<string, string> | null>('desktop_import_data');
      if (renderer) {
        for (const [key, value] of Object.entries(renderer)) localStorage.setItem(key, value);
        location.reload();
      }
    } else if (action) {
      await storageAction(action);
      if (action === 'clear-images') window.dispatchEvent(new Event('bitchord:artwork-cleared'));
    }
  }
  const button =
    'rounded-full bg-quinary px-3 py-1.5 text-sm hover:bg-nav-selected disabled:opacity-40';
</script>

<div class={settingsUi.centered}>
  {#if category || choice}<a
      class="mx-(--body-gutter) mt-6 inline-flex items-center gap-1 text-key"
      href={`#${back}`}
      ><span class="flex flex-none items-center justify-center rotate-180"
        ><SettingsRowIcon id="chevron" /></span
      ><span>{backTitle}</span></a
    >{/if}
  <PageHeader title={choice?.row.title ?? category?.title ?? i18n.u('Settings')} />
  <div class={settingsUi.body}>
    {#if category?.id === 'appearance'}<AppearancePreview />{/if}
    {#if !category && !choice}<label
        class="mb-6 flex items-center gap-2 rounded-md bg-quinary px-3 py-2"
        ><Search size={17} class="text-secondary" /><input
          type="search"
          aria-label="Search settings"
          placeholder={i18n.t('settings_search_hint', 'Search settings')}
          bind:value={search}
          oninput={(event) => searchChanged(event.currentTarget.value)}
          class="min-w-0 flex-1 appearance-none border-0 bg-transparent outline-none"
        /></label
      >{/if}
    {#if message || $prefs.error}<p role="status" class="mb-4 text-sm text-secondary">
        {message || $prefs.error}
      </p>{/if}
    {#if choice}
      <div class={settingsUi.group} role="group" aria-label={choice.row.title}>
        {#each choice.control.options as option}<button
            type="button"
            class={`${settingsUi.row} w-full gap-4 text-start hover:bg-quaternary`}
            aria-pressed={choice.control.value === option.value}
            onclick={() => {
              choice?.control.onChange(option.value);
              navigate(back);
            }}
            ><span class="flex-1">{option.label}</span
            >{#if choice.control.value === option.value}<span class="text-key"
                ><SettingsRowIcon id="check" /></span
              >{/if}</button
          >{/each}
      </div>
      {#if choice.row.detail}<p class={settingsUi.footer}>{choice.row.detail}</p>{/if}
    {:else}
      {#each filtered as section (section.id)}<section
          class={section.id === 'categories' ? 'mt-7' : undefined}
          aria-label={section.title ||
            (section.id === 'categories' ? 'Settings categories' : 'Accounts')}
        >
          {#if section.title && !category}<h2 class={settingsUi.sectionHeader}>
              {section.title}
            </h2>{/if}
          <div class={`${settingsUi.group} settings-list`}>
            {#each section.rows as row (row.id)}<SettingRow {row} {busy} />{/each}
          </div>
        </section>{/each}
      {#if !filtered.length}<p class="py-12 text-center text-secondary">
          No matching settings.
        </p>{/if}
      {#if !category && !search.trim()}<SettingsFooter />{/if}
    {/if}
  </div>
</div>
{#if lyrics}<LyricsSettings onClose={() => (lyrics = false)} />{/if}
{#if confirm}<Modal
    label={confirm === 'import'
      ? 'Import this backup?'
      : confirm === 'clear-songs'
        ? 'Clear cached songs?'
        : 'Clear cached artwork?'}
    onClose={() => (confirm = null)}
    class="w-full max-w-md rounded-2xl bg-thick-material p-6 shadow-xl"
    ><h2 class="text-lg font-semibold">
      {confirm === 'import'
        ? 'Import this backup?'
        : confirm === 'clear-songs'
          ? 'Clear cached songs?'
          : 'Clear cached artwork?'}
    </h2>
    <p class="mt-3 text-sm text-secondary">
      {confirm === 'import'
        ? 'Imported settings and collections replace matching data. A recovery copy is saved before changes are applied. Audio and browser account sessions are not imported.'
        : 'The cache is moved to the system trash. Your original local files and saved downloads are kept.'}
    </p>
    <div class="mt-6 flex justify-end gap-2">
      <button type="button" class={button} onclick={() => (confirm = null)}
        >{i18n.u('Cancel')}</button
      ><button type="button" class={button} onclick={() => run(confirmAction)}
        >{confirm === 'import' ? 'Choose backup' : 'Clear cache'}</button
      >
    </div></Modal
  >{/if}
