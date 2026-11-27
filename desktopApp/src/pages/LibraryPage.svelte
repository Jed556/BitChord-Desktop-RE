<script lang="ts">
  import {
    ChevronRight,
    Download,
    Folder,
    History,
    ListMusic,
    Plus,
  } from 'lucide-svelte';
  import { readableStore } from '@/lib/reactivity.svelte';
  import { useDeviceLibrary } from '@/desktop/deviceLibrary';
  import { useListeningStats } from '@/desktop/listeningStats';
  import { useDesktopPreferences } from '@/desktop/preferences';
  import { useI18n } from '@/desktop/i18n';
  import { useYtAuth } from '@/extension/useYtAuth';
  import { useSpotifySignedIn } from '@/extension/useSpotifyAuth';
  import { createPlaylist } from '@/data/music/api';
  import { useLibrary, useSignedIn, useYouTubeReady } from '@/data/music/queries';
  import type { MusicItem, Shelf as ShelfData } from '@/data/music/types';
  import { queryClient } from '@/lib/queryClient';
  import { dialogManager } from '@/dialog';
  import { navigate } from '@/routes';
  import PageHeader from '@/components/PageHeader.svelte';
  import ReplayCardRow from '@/components/music/ReplayCardRow.svelte';
  import Shelf from '@/components/music/Shelf.svelte';
  import ShelfSkeleton from '@/components/music/ShelfSkeleton.svelte';

  const device = readableStore(useDeviceLibrary);
  const stats = readableStore(useListeningStats);
  const preferences = readableStore(useDesktopPreferences);
  const ytStatus = useYouTubeReady();
  const signedIn = useSignedIn();
  const ytAuth = useYtAuth();
  const spotifySignedIn = useSpotifySignedIn();
  const i18n = useI18n();

  const playlistsQuery = useLibrary('playlists');
  const albumsQuery = useLibrary('albums');
  const artistsQuery = useLibrary('artists');
  const subscriptionsQuery = useLibrary('subscriptions');
  const podcastsQuery = useLibrary('podcasts');

  const holder = $derived(
    ytAuth.current.state === 'ready' ? (ytAuth.current.auth.active?.name ?? 'Listener') : 'Listener',
  );

  const activeDownloads = $derived(
    $device.jobs.filter(
      (job) => !job.cache && ['queued', 'downloading', 'pausing'].includes(job.status),
    ).length,
  );
  const failedDownloads = $derived(
    $device.jobs.filter((job) => !job.cache && job.status === 'error').length,
  );

  const links = $derived.by(() => {
    const items: {
      id: string;
      to: string;
      label: string;
      kind: 'history' | 'downloads' | 'local' | 'cache' | 'spotify';
      badge?: string;
      errorBadge?: boolean;
    }[] = [
      { id: 'history', to: '/history', label: i18n.u('History'), kind: 'history' },
      {
        id: 'downloads',
        to: '/downloads',
        label: i18n.u('Downloads'),
        kind: 'downloads',
        badge:
          activeDownloads > 0
            ? String(activeDownloads)
            : failedDownloads > 0
              ? `${failedDownloads} failed`
              : undefined,
        errorBadge: activeDownloads === 0 && failedDownloads > 0,
      },
      { id: 'local-music', to: '/local-music', label: i18n.u('Local Music'), kind: 'local' },
    ];
    if ($preferences.values.showCacheFolder) {
      items.push({
        id: 'cached-songs',
        to: '/cached-songs',
        label: i18n.t('cached_songs', 'Cached songs'),
        kind: 'cache',
      });
    }
    if (spotifySignedIn.current) {
      items.push({
        id: 'spotify',
        to: '/library/spotify',
        label: i18n.t('spotify', 'Spotify'),
        kind: 'spotify',
      });
    }
    return items;
  });

  function itemsOf(
    data: ReturnType<typeof useLibrary>['data'],
  ): MusicItem[] {
    if (!data?.pages?.length) return [];
    const seen = new Set<string>();
    const out: MusicItem[] = [];
    for (const page of data.pages) {
      for (const item of [...page.data.grid, ...page.data.shelves.flatMap((s) => s.items)]) {
        if (!seen.has(item.id)) {
          seen.add(item.id);
          out.push(item);
        }
      }
    }
    return out;
  }

  const playlists = $derived(itemsOf(playlistsQuery.data));
  const albums = $derived(itemsOf(albumsQuery.data));
  const artists = $derived(itemsOf(artistsQuery.data));
  const subscriptions = $derived(itemsOf(subscriptionsQuery.data));
  const podcasts = $derived(itemsOf(podcastsQuery.data));

  const playlistsShelf = $derived<ShelfData>({
    title: 'Playlists',
    strapline: null,
    layout: 'square',
    items: playlists,
    seeAll: null,
  });
  const albumsShelf = $derived<ShelfData>({
    title: 'Albums',
    strapline: null,
    layout: 'square',
    items: albums,
    seeAll: null,
  });
  const artistsShelf = $derived<ShelfData>({
    title: 'Artists',
    strapline: null,
    layout: 'circle',
    items: artists,
    seeAll: null,
  });
  const subscriptionsShelf = $derived<ShelfData>({
    title: 'Subscriptions',
    strapline: null,
    layout: 'circle',
    items: subscriptions,
    seeAll: null,
  });
  const podcastsShelf = $derived<ShelfData>({
    title: 'Podcasts',
    strapline: null,
    layout: 'square',
    items: podcasts,
    seeAll: null,
  });

  const shelvesLoading = $derived(
    signedIn.current &&
      (playlistsQuery.isLoading ||
        albumsQuery.isLoading ||
        artistsQuery.isLoading ||
        subscriptionsQuery.isLoading) &&
      !playlists.length &&
      !albums.length &&
      !artists.length &&
      !subscriptions.length,
  );

  let creating = $state(false);
  async function handleNewPlaylist() {
    if (creating) return;
    const title = await dialogManager.prompt({
      title: 'New playlist',
      placeholder: 'Playlist name',
      confirmText: 'Create',
      validate: (value) => (value.trim() ? null : 'Enter a playlist name'),
    });
    const trimmed = title?.trim();
    if (!trimmed) return;
    creating = true;
    try {
      const id = await createPlaylist(trimmed, []);
      await queryClient.invalidateQueries({ queryKey: ['music', 'library'] });
      navigate(`/playlist/${encodeURIComponent(id.startsWith('VL') ? id : `VL${id}`)}`);
    } catch (error) {
      await dialogManager.alert({
        title: 'Couldn’t create playlist',
        message: error instanceof Error ? error.message : String(error),
      });
    } finally {
      creating = false;
    }
  }
</script>

<PageHeader title="Library" />

<ReplayCardRow events={$stats.events} {holder} />

<section class="mx-(--body-gutter) mt-2 mb-3" aria-label="Device library">
  <ul>
    {#each links as item, index (item.id)}
      <li>
        <a
          href={`#${item.to}`}
          class="-mx-2 flex min-h-[52px] items-center gap-4 rounded-lg px-2 text-primary transition-colors hover:bg-quinary"
        >
          {#if item.kind === 'history'}
            <History size={22} strokeWidth={1.9} class="shrink-0 text-key" />
          {:else if item.kind === 'downloads'}
            <Download size={22} strokeWidth={1.9} class="shrink-0 text-key" />
          {:else if item.kind === 'local'}
            <Folder size={22} strokeWidth={1.9} class="shrink-0 text-key" />
          {:else if item.kind === 'cache'}
            <ListMusic size={22} strokeWidth={1.9} class="shrink-0 text-key" />
          {:else}
            <svg
              class="size-[22px] shrink-0 text-primary"
              viewBox="0 0 24 24"
              fill="currentColor"
              aria-hidden="true"
            >
              <path
                d="M12 1.5C6.201 1.5 1.5 6.201 1.5 12S6.201 22.5 12 22.5 22.5 17.799 22.5 12 17.799 1.5 12 1.5zm4.813 15.146a.748.748 0 0 1-1.028.248c-2.817-1.72-6.363-2.109-10.54-1.155a.749.749 0 1 1-.334-1.46c4.571-1.045 8.492-.595 11.654 1.337a.748.748 0 0 1 .248 1.03zm1.285-2.859a.936.936 0 0 1-1.286.308c-3.225-1.983-8.141-2.557-11.955-1.399a.937.937 0 1 1-.544-1.793c4.356-1.322 9.771-.681 13.477 1.596a.936.936 0 0 1 .308 1.288zm.11-2.976c-3.868-2.297-10.25-2.509-13.943-1.388a1.124 1.124 0 1 1-.653-2.152c4.241-1.287 11.29-1.038 15.747 1.607a1.124 1.124 0 0 1-1.151 1.933z"
              />
            </svg>
          {/if}
          <span class="min-w-0 flex-1 truncate text-[16px] font-medium">{item.label}</span>
          {#if item.badge}
            <span
              class={`rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                item.errorBadge ? 'bg-key/15 text-key' : 'bg-quinary text-secondary'
              }`}>{item.badge}</span
            >
          {/if}
          <ChevronRight size={18} strokeWidth={2.2} class="shrink-0 text-secondary/60" />
        </a>
        {#if index < links.length - 1}
          <div class="ml-10 h-px bg-divider"></div>
        {/if}
      </li>
    {/each}
  </ul>
</section>

{#if !ytStatus.checking && !signedIn.current}
  <section class="mx-(--body-gutter) mt-6 rounded-xl border border-divider bg-quinary/40 p-6 text-center">
    <h2 class="type-title-2-emphasized">Your music, together</h2>
    <p class="mt-2 type-body text-secondary">
      Connect YouTube Music to browse your saved playlists, albums, artists, and subscriptions.
    </p>
    <a
      href="#/accounts"
      class="mt-4 inline-flex h-9 items-center rounded-pill bg-key-bg px-5 type-body-emphasized text-white hover:brightness-110"
      >Connect an account</a
    >
  </section>
{:else if shelvesLoading || ytStatus.checking}
  <ShelfSkeleton kind="square" />
  <ShelfSkeleton kind="circle" />
{:else}
  {#snippet newPlaylistTile()}
    <button
      type="button"
      class="flex w-full min-w-0 flex-col text-start"
      disabled={creating}
      onclick={handleNewPlaylist}
    >
      <div
        class="grid aspect-square w-full place-items-center rounded-artwork-md bg-quinary text-primary transition-colors hover:bg-quaternary"
      >
        <Plus size={36} strokeWidth={1.8} />
      </div>
      <div class="mt-2 flex min-w-0 w-full flex-col gap-px">
        <span class="truncate type-callout font-medium">New playlist</span>
        <span class="truncate type-callout text-secondary">Saved to YouTube Music</span>
      </div>
    </button>
  {/snippet}

  <Shelf
    shelf={playlistsShelf}
    leadingItem={newPlaylistTile}
    showAllHref={playlists.length > 0 ? '#/library/playlists' : undefined}
  />

  {#if albums.length > 0}
    <Shelf shelf={albumsShelf} showAllHref="#/library/albums" />
  {/if}
  {#if artists.length > 0}
    <Shelf shelf={artistsShelf} showAllHref="#/library/artists" />
  {/if}
  {#if subscriptions.length > 0}
    <Shelf shelf={subscriptionsShelf} showAllHref="#/library/subscriptions" />
  {/if}
  {#if podcasts.length > 0}
    <Shelf shelf={podcastsShelf} showAllHref="#/library/podcasts" />
  {/if}
{/if}
