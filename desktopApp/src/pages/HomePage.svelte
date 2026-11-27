<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import {
    useExplore,
    useHome,
    useHomeRecents,
    useHomeSupplement,
    useSignedIn,
    useYouTubeReady,
  } from '@/data/music/queries';
  import {
    mergeHomeShelves,
    onHomeShown,
    recentTracks,
    scheduleHomeRecentsRefresh,
  } from '@/data/music/home';
  import { useTopPicks } from '@/data/music/topPicks';
  import { useDeviceLibrary } from '@/desktop/deviceLibrary';
  import { useDesktopPreferences } from '@/desktop/preferences';
  import { observe } from '@/lib/reactivity.svelte';
  import { route } from '@/routes';
  import { useUi } from '@/state/ui';
  import FindYourMoodShelf from '@/components/music/FindYourMoodShelf.svelte';
  import RecentsShelf from '@/components/music/RecentsShelf.svelte';
  import TopPicksShelf from '@/components/music/TopPicksShelf.svelte';
  import Shelves from '@/components/music/Shelves.svelte';
  import ShelfSkeleton from '@/components/music/ShelfSkeleton.svelte';
  import QueryState from '@/components/common/QueryState.svelte';
  import PageHeader from '@/components/PageHeader.svelte';

  let { explore = false }: { explore?: boolean } = $props();
  // This page is keyed by route; Explore leaves Home's optional requests disabled.
  const query = untrack(() => explore) ? useExplore() : useHome();
  const connection = useYouTubeReady();
  const isHome = untrack(() => !explore);
  const signedIn = useSignedIn();
  const prefs = observe(useDesktopPreferences);
  const ui = observe(useUi);
  const device = observe(useDeviceLibrary);
  const recent = useHomeRecents(isHome);
  const releases = useHomeSupplement('FEmusic_new_releases', isHome);
  const discovery = useHomeSupplement('FEmusic_explore', isHome);
  const hideRecents = $derived(prefs.current.values.hideRecents);
  const hideTopPicks = $derived(prefs.current.values.hideTopPicks);
  const hideHomeMoods = $derived(prefs.current.values.hideHomeMoods);
  const hideHomeVideos = $derived(prefs.current.values.hideHomeVideos);
  const tracks = $derived(
    isHome && signedIn.current && !hideRecents
      ? recentTracks(recent.data?.pages[0]?.data.tracks ?? [])
      : [],
  );
  const recentLoading = $derived(
    isHome && signedIn.current && !hideRecents && connection.ready && recent.isLoading,
  );
  const showRecents = $derived(!connection.missing && isHome && !hideRecents);
  const hasVisibleRecents = $derived(showRecents && (tracks.length > 0 || recentLoading));
  const showMoods = $derived(!connection.missing && isHome && !hideHomeMoods);
  const feedReady = $derived(!query.isLoading && !connection.checking);
  const coreShelves = $derived(
    query.data &&
      ('pages' in query.data ? query.data.pages.flatMap((page) => page.data) : query.data),
  );
  const topPicks = useTopPicks(() => coreShelves ?? [], isHome);
  const shelves = $derived(
    explore
      ? coreShelves
      : mergeHomeShelves(
          coreShelves ?? [],
          [releases.data?.shelves ?? [], discovery.data?.shelves ?? []],
          tracks.length > 0,
          hideHomeVideos,
        ),
  );
  const supplementsLoading = $derived(
    isHome && connection.ready && (releases.isLoading || discovery.isLoading),
  );

  // Flush any deferred Recents refresh when Home is visible and full-screen player closes.
  $effect(() => {
    if (isHome && $route.kind === 'home' && !ui.current.fullScreen) {
      onHomeShown();
    }
  });

  // Also refresh Recents (and only Recents) when local device play history advances.
  let lastHistoryPlayedAt = untrack(() => device.current.history[0]?.playedAt ?? 0);
  $effect(() => {
    const latest = device.current.history[0]?.playedAt ?? 0;
    if (latest > lastHistoryPlayedAt) {
      lastHistoryPlayedAt = latest;
      if (isHome) scheduleHomeRecentsRefresh();
    }
  });

  onMount(() => {
    if (!isHome) return;
    const onVisibility = () => {
      if (!document.hidden && $route.kind === 'home' && !ui.current.fullScreen) {
        onHomeShown();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  });

  let sentinel = $state<HTMLDivElement>();

  // Loads the next shelves before the bottom comes into view; after a failed
  // page it waits for Try Again rather than retrying on every scroll.
  $effect(() => {
    const el = sentinel;
    if (!el || !('hasNextPage' in query) || !query.hasNextPage || query.isFetchNextPageError)
      return;
    const root =
      typeof document !== 'undefined' ? document.getElementById('scrollable-page') : null;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting && !query.isFetchingNextPage) {
          void query.fetchNextPage();
        }
      },
      { root, rootMargin: '600px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  });
</script>

<PageHeader title={explore ? 'Explore' : 'Home'} />
{#if !connection.missing && isHome && !hideTopPicks}
  <TopPicksShelf picks={topPicks.data} loading={topPicks.loading} {feedReady} />
{/if}
{#if showRecents}
  <RecentsShelf {tracks} loading={recentLoading} />
{/if}
{#if showMoods && hasVisibleRecents}
  <FindYourMoodShelf />
{/if}
<QueryState
  pending={!shelves?.length &&
    !connection.missing &&
    (query.isLoading || connection.checking || supplementsLoading)}
  error={query.error}
  empty={!!query.data &&
    !shelves?.length &&
    !tracks.length &&
    !recentLoading &&
    !supplementsLoading}
  retry={() => query.refetch()}
/>
{#if connection.missing}<div class="empty-state">
    <h2>Connect to your music</h2>
    <p>Open BitChord on the desktop, or connect the companion extension to browse music here.</p>
    <a href="#/accounts">Accounts</a>
  </div>{/if}
{#if shelves}
  {#if showMoods && !hasVisibleRecents}
    <Shelves {shelves}>
      {#snippet afterFirstShelf()}
        <FindYourMoodShelf />
      {/snippet}
    </Shelves>
  {:else}
    <Shelves {shelves} />
  {/if}
{/if}
{#if supplementsLoading && shelves?.length}<ShelfSkeleton kind="square" />{/if}
{#if isHome && !connection.missing}
  {#each [{ query: releases, title: 'new releases' }, { query: discovery, title: 'Explore' }, ...(signedIn.current ? [{ query: recent, title: 'Recents' }] : [])] as extra}
    {#if extra.query.isError}
      <div
        class="flex items-center justify-center gap-2.5 px-(--body-gutter) pt-6 pb-4 type-callout text-secondary"
        role="alert"
      >
        <span>Couldn’t load {extra.title}.</span>
        <button class="type-callout-emphasized text-key" onclick={() => extra.query.refetch()}
          >Try Again</button
        >
      </div>
    {/if}
  {/each}
{/if}
<div bind:this={sentinel}></div>
{#if 'isFetchingNextPage' in query && query.isFetchingNextPage}
  <ShelfSkeleton kind="square" />
{/if}
{#if 'isFetchNextPageError' in query && query.isFetchNextPageError}
  <div
    class="flex items-center justify-center gap-2.5 px-(--body-gutter) pt-6 pb-10 type-callout text-secondary"
    role="alert"
  >
    <span>Couldn’t load more.</span>
    <button class="type-callout-emphasized text-key" onclick={() => query.fetchNextPage()}
      >Try Again</button
    >
  </div>
{/if}
