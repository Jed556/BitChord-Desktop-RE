<script lang="ts">
  import { onMount } from 'svelte';
  import { route, startRouter } from '@/routes';
  import { initializeTheme } from '@/state/theme';
  import { useUi } from '@/state/ui';
  import { readableStore } from '@/lib/reactivity.svelte';
  import { desktop } from '@/desktop/api';
  import { startDesktopRuntime } from '@/desktop/runtime';
  import { initDeviceLibrary, startDeviceHistory } from '@/desktop/deviceLibrary';
  import { initSources } from '@/desktop/sources';
  import { useDiscordPresence } from '@/playback/discordPresence';
  import { startHistoryReporting } from '@/playback/historyReporting';
  import { startLivePresence } from '@/playback/livePresence';
  import Router from '@/routes/Router.svelte';
  import PlayerBar from './PlayerBar.svelte';
  import SidePanel from './SidePanel.svelte';
  import FullScreenPlayer from './FullScreenPlayer.svelte';
  import AutomixOverview from './AutomixOverview.svelte';
  import UpdateDialog from '@/desktop/updates/UpdateDialog.svelte';
  import { initUpdates, useUpdates } from '@/desktop/updates/updateStore';
  import DialogHost from '@/dialog/DialogHost.svelte';
  import TooltipHost from '@/tooltip/TooltipHost.svelte';
  import { scrollFade } from '@/desktop/useScrollFade';
  import { initDesktopPreferences, useDesktopPreferences } from '@/desktop/preferences';
  import { resumeSession } from '@/party/listenTogether';
  import { startPartySync } from '@/party/partySync';
  import { initializeGlassAppearance, liquidGlass } from '@/desktop/glass';
  import { finishStartup, loadStartupResources, updateStartup } from '@/desktop/startup';
  import { startMemoryManager } from '@/lib/memoryManager';
  import OnboardingScreen from '@/onboarding/OnboardingScreen.svelte';
  import { initOnboarding, useOnboarding } from '@/onboarding/state';
  const ui = readableStore(useUi);
  const preferences = readableStore(useDesktopPreferences);
  const onboarding = readableStore(useOnboarding);
  const updates = readableStore(useUpdates);
  const settingUp = $derived(desktop && !$onboarding.completed);
  useDiscordPresence();
  let problem = $state('');
  let pageScroll = $state<HTMLElement>();
  const settingsScroll = new Map<string, number>();
  $effect(() => {
    const page = pageScroll,
      path = $route.path;
    if (!page) return;
    page.scrollTop = settingsScroll.get(path) ?? 0;
    const save = () => {
      if (path.startsWith('/settings')) settingsScroll.set(path, page.scrollTop);
    };
    page.addEventListener('scroll', save, { passive: true });
    return () => page.removeEventListener('scroll', save);
  });
  $effect(() => {
    const p = $preferences.values;
    for (const key of [
      'reduceAnimation',
      'reduceDynamicBlur',
      'disableBlendEffects',
      'hideVolumeBar',
      'hideSongStatus',
    ] as const)
      document.documentElement.dataset[key] = String(p[key]);
  });
  onMount(() => {
    let disposed = false;
    const preventContextMenu = (event: MouseEvent) => event.preventDefault();
    document.addEventListener('contextmenu', preventContextMenu);
    updateStartup('Applying appearance…', 36);
    const cleanup = [
      () => document.removeEventListener('contextmenu', preventContextMenu),
      startMemoryManager(),
      startRouter(),
      initializeTheme(),
      initializeGlassAppearance(),
    ];
    resumeSession();
    cleanup.push(startPartySync());
    if (desktop) {
      cleanup.push(
        startDesktopRuntime(),
        startDeviceHistory(),
        startHistoryReporting(),
        startLivePresence(),
      );
    }
    void loadStartupResources(
      desktop
        ? [
            { label: 'Loading library', run: initDeviceLibrary },
            {
              label: 'Loading settings and sources',
              run: async () => {
                await initDesktopPreferences();
                void initUpdates();
                await initSources();
              },
            },
            { label: 'Loading setup', run: initOnboarding },
          ]
        : [],
    ).then((problems) => {
      if (disposed) return;
      problem = problems.join('\n');
      finishStartup();
    });
    return () => {
      disposed = true;
      cleanup.reverse().forEach((stop) => stop());
    };
  });

  import Sidebar from './Sidebar.svelte';
  import Titlebar from './Titlebar.svelte';
  import LogoMark from '@/components/icons/LogoMark.svelte';
  import { Menu } from 'lucide-svelte';
  import { useKeyboardShortcuts } from './useKeyboardShortcuts';
  useKeyboardShortcuts(() => !settingUp);
</script>

<div
  class="desktop-frame grid h-full grid-rows-[minmax(0,1fr)_auto]"
  data-onboarding={settingUp || undefined}
>
  <Titlebar />
  {#if settingUp}
    <OnboardingScreen />
  {:else}
    <div
      class="desktop-shell-underlay relative min-h-0 overflow-hidden"
      data-covered={$ui.fullScreen || undefined}
    >
      <Sidebar />
      <header
        use:liquidGlass={false}
        class="hidden max-sm:absolute max-sm:inset-x-0 max-sm:top-0 max-sm:z-[calc(var(--z-web-chrome)-2)] max-sm:grid max-sm:h-(--mobile-top-bar-height) max-sm:grid-cols-[44px_1fr_44px] max-sm:items-center max-sm:px-3.5 max-sm:glass-material"
      >
        <button
          class="grid size-11 place-items-center rounded-full"
          aria-label="Open menu"
          title="Open menu"
          onclick={() => useUi.getState().setDrawerOpen(true)}
          ><Menu size={22} strokeWidth={2} /></button
        ><a
          href="#/home"
          class="inline-flex items-center gap-1.5 justify-self-center type-[700_16px/20px]"
          aria-label="BitChord, Home"
          ><LogoMark size={20} class="text-primary" /><span>BitChord</span></a
        ><span class="w-11"></span>
      </header>
      <main
        bind:this={pageScroll}
        id="scrollable-page"
        class="desktop-scrollable-page absolute inset-0 overflow-x-hidden overflow-y-auto pl-(--web-navigation-width) [scrollbar-gutter:stable] data-tint:bg-(--page-tint) data-tint:transition-[background-color] data-tint:duration-300 data-tint:ease-in max-sm:pt-(--mobile-top-bar-height) max-sm:pl-0"
        use:scrollFade={{ enabled: true }}
      >
        <div
          class="page-content min-h-full pb-[calc(var(--player-pill-height)+var(--player-bottom-offset)+40px)]"
        >
          {#if problem}<div class="error" role="alert">
              {problem}<button aria-label="Dismiss error" onclick={() => (problem = '')}>×</button>
            </div>{/if}
          <Router />
        </div>
      </main>
      <PlayerBar />
      <SidePanel />
    </div>
    {#if $ui.fullScreen}<FullScreenPlayer />{/if}
  {/if}
  {#if $ui.automixOverviewOpen}<AutomixOverview
      onClose={() => useUi.setState({ automixOverviewOpen: false })}
    />{/if}
  {#if desktop && $updates.dialogOpen}<UpdateDialog />{/if}
  <DialogHost /><TooltipHost />
</div>
