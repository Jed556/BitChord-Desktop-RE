<script lang="ts">
  import { ChevronLeft } from 'lucide-svelte';
  import { createInfiniteQuery } from '@tanstack/svelte-query';
  import {
    fetchAlbum,
    fetchArtist,
    fetchBrowse,
    fetchLibrary,
    fetchPlaylist,
  } from '@/data/music/api';
  import { useYouTubeReady, useSignedIn } from '@/data/music/queries';
  import { isLibrarySection, LIBRARY_SECTIONS } from '@/data/music/library';
  import type { MusicItem, Shelf, Track } from '@/data/music/types';
  import { usePlayer } from '@/state/player';
  import { navigate } from '@/routes';
  import { useArtworkColor } from '@/lib/artworkColor';
  import { usePageTint } from '@/lib/usePageTint';
  import DetailHeader from '@/components/music/DetailHeader.svelte';
  import SongShelf from '@/components/music/Shelf.svelte';
  import { playList, shuffleList } from '@/components/music/play';
  import Shelves from '@/components/music/Shelves.svelte';
  import TrackList from '@/components/music/TrackList.svelte';
  import Artwork from '@/components/music/Artwork.svelte';
  import MusicItemMenu from '@/components/music/MusicItemMenu.svelte';
  import { contextMenuPoint, type MusicMenuState } from '@/components/music/trackMenuContext';
  import QueryState from '@/components/common/QueryState.svelte';
  import TrackSkeleton from '@/components/music/TrackSkeleton.svelte';
  import ShelfSkeleton from '@/components/music/ShelfSkeleton.svelte';
  let { kind, id, params = null }: { kind: string; id: string; params?: string | null } = $props();
  interface Content {
    title: string;
    meta?: string;
    description?: string | null;
    artwork?: string | null;
    topSongsLink?: Shelf['seeAll'];
    tracks: Track[];
    shelves: Shelf[];
    grid: MusicItem[];
    next?: () => Promise<Content>;
  }
  const status = useYouTubeReady(),
    signedIn = useSignedIn();
  const section = $derived(isLibrarySection(id) ? id : 'playlists');
  const query = createInfiniteQuery(() => ({
    queryKey: ['desktop', 'browse', kind, id, params],
    enabled: status.ready && (!['library', 'liked'].includes(kind) || signedIn.current),
    initialPageParam: undefined as (() => Promise<Content>) | undefined,
    queryFn: async ({ pageParam }): Promise<Content> => {
      if (pageParam) return pageParam();
      if (kind === 'album') {
        const data = await fetchAlbum(id);
        return {
          title: data.title,
          meta: data.meta,
          description: data.description,
          artwork: data.thumbnail,
          tracks: data.tracks,
          shelves: data.more,
          grid: [],
        };
      }
      if (kind === 'artist') {
        const data = await fetchArtist(id);
        return {
          title: data.name,
          meta: [data.monthlyListenerCount, data.audience].filter(Boolean).join(' · '),
          topSongsLink: data.topSongsSeeAll,
          description: data.description,
          artwork: data.heroImage,
          tracks: data.topSongs,
          shelves: data.shelves,
          grid: [],
        };
      }
      if (kind === 'playlist' || kind === 'liked') {
        const { page, more } = await fetchPlaylist(kind === 'liked' ? 'LM' : id);
        const continuation = (next: typeof more): (() => Promise<Content>) | undefined =>
          next
            ? async () => {
                const result = await next();
                return {
                  title: page.title,
                  tracks: result.data,
                  shelves: [],
                  grid: [],
                  next: continuation(result.next),
                };
              }
            : undefined;
        return {
          title: page.title,
          meta: page.meta,
          description: page.description,
          artwork: page.thumbnail,
          tracks: page.tracks,
          shelves: [],
          grid: [],
          next: continuation(more),
        };
      }
      if (kind === 'library') {
        const data = await fetchLibrary(section);
        const content = (result: typeof data): Content => ({
          title: LIBRARY_SECTIONS[section].title,
          tracks: result.data.tracks,
          shelves: result.data.shelves,
          grid: result.data.grid,
          next: result.next ? async () => content(await result.next!()) : undefined,
        });
        return content(data);
      }
      const data = await fetchBrowse({ browseId: id, params });
      return {
        title: data.title,
        tracks: data.tracks,
        grid: [],
        shelves: [
          ...data.shelves,
          ...(data.grid.length
            ? [
                {
                  title: '',
                  items: data.grid,
                  layout: 'square' as const,
                  strapline: null,
                  seeAll: null,
                },
              ]
            : []),
        ],
      };
    },
    getNextPageParam: (last) => last.next,
    staleTime: 10 * 60_000,
  }));
  const header = $derived(query.data?.pages[0]);
  const artistColor = useArtworkColor(() => kind === 'artist' ? header?.artwork : null);
  usePageTint(() => artistColor.current);
  const tracks = $derived(query.data?.pages.flatMap((page) => page.tracks) ?? []);
  const topSongs = $derived<Shelf>({
    title: 'Top Songs',
    layout: 'tracks',
    strapline: null,
    seeAll: header?.topSongsLink ?? null,
    items: kind === 'artist' ? tracks.map((track) => ({
      ...track, id: track.videoId, kind: track.musicVideo ? 'video' : 'song',
      wide: false, subtitle: track.artists.map((artist) => artist.name).join(', '),
    })) : [],
  });
  const shelves = $derived(query.data?.pages.flatMap((page) => page.shelves) ?? []);
  const gridItems = $derived.by(() => {
    const seen = new Set<string>();
    const out: MusicItem[] = [];
    for (const page of query.data?.pages ?? []) {
      for (const item of page.grid) {
        if (!seen.has(item.id)) {
          seen.add(item.id);
          out.push(item);
        }
      }
    }
    return out;
  });
  const circularGrid = $derived(
    kind === 'library' && (section === 'artists' || section === 'subscriptions'),
  );
  const loading = $derived(!header && (query.isLoading || status.checking));
  const skeletonLayout = $derived(
    kind === 'album'
      ? 'album'
      : kind === 'artist'
        ? 'artist'
        : kind === 'liked' || (kind === 'library' && section === 'songs')
          ? 'tracks'
          : 'shelves',
  );
  const source = $derived({
    title: header?.title ?? kind,
    type: ['album', 'artist', 'playlist', 'library'].includes(kind)
      ? (kind as 'album' | 'artist' | 'playlist' | 'library')
      : ('other' as const),
    id,
  });
  let sentinel = $state<HTMLDivElement>();
  let contextMenu = $state<MusicMenuState | null>(null);

  function openGridContextMenu(event: MouseEvent, item: MusicItem) {
    if (item.kind === 'unknown') return;
    event.preventDefault();
    const opener = event.currentTarget as HTMLElement;
    contextMenu = {
      target: { kind: 'item', item },
      point: contextMenuPoint(event, opener),
      opener,
    };
  }

  function openGridItem(item: MusicItem) {
    if (['song', 'video', 'episode'].includes(item.kind)) {
      usePlayer.getState().playTrack(
        {
          videoId: item.id,
          title: item.title,
          artists: item.artists,
          album: item.album,
          durationSec: item.durationSec,
          explicit: item.explicit,
          thumbnail: item.thumbnail,
          index: null,
          plays: null,
        },
        { title: header?.title ?? 'Library', type: 'library' },
      );
    } else {
      navigate(`/${item.kind}/${encodeURIComponent(item.id)}`);
    }
  }

  // Match Home: fetch before the page bottom is visible, and pause on errors.
  $effect(() => {
    const el = sentinel;
    if (!el || !query.hasNextPage || query.isFetchNextPageError) return;
    const root = document.getElementById('scrollable-page');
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

{#if kind === 'library'}<div class="mx-(--body-gutter) pt-6">
    <a
      href="#/library"
      class="inline-flex items-center gap-1 type-callout-emphasized text-key hover:underline"
    >
      <ChevronLeft size={16} strokeWidth={2.3} />Library
    </a>
  </div>{/if}
{#if kind === 'artist'}
  {#if header}
    <DetailHeader info={{
      title: header.title, thumbnail: header.artwork ?? null, subtitle: 'Artist',
      meta: header.meta ?? '', description: header.description ?? null,
      artists: [], explicit: false, library: null,
    }} canPlay={!!tracks.length}
      onPlay={() => playList(tracks, 0, { source })}
      onShuffle={() => shuffleList(tracks, { source })}
    />
  {/if}
{:else if !loading || kind !== 'album'}<div class="detail-heading">
    {#if header?.artwork}<Artwork url={header.artwork} title={header.title} size={226} maxPixels={226} />{/if}
    <div class="detail-heading-content">
      {#if kind !== 'library'}<p class="eyebrow">{kind === 'liked' ? 'Your library' : kind}</p>{/if}
      <h1>
        {header?.title ??
          (kind === 'library' ? 'Library' : kind === 'liked' ? 'Liked Music' : 'Music')}
      </h1>
      {#if header?.meta}<p class="muted">{header.meta}</p>{/if}{#if tracks.length}<button
          class="primary"
          onclick={() => usePlayer.getState().playTracks(tracks, 0, source)}>Play</button
        >{/if}
    </div>
  </div>{/if}
{#if ['library', 'liked'].includes(kind) && !signedIn.current}<div class="empty-state">
    <h2>Your music, together</h2>
    <p>Connect YouTube to browse your saved music.</p>
    <a href="#/accounts">Connect an account</a>
  </div>{:else}<QueryState
    pending={loading}
    layout={skeletonLayout}
    circle={circularGrid}
    error={query.error}
    empty={!!header && !tracks.length && !shelves.length && !gridItems.length}
    retry={() => query.refetch()}
  />{/if}
{#if kind !== 'artist' && header?.description}<p class="description">{header.description}</p>{/if}
{#if kind === 'artist' && tracks.length}
  {#key id}<SongShelf shelf={topSongs} onSelect={(index) => playList(tracks, index, { source })} />{/key}
{:else if tracks.length}<TrackList
    {tracks}
    {source}
    variant={kind === 'album' ? 'album' : 'playlist'}
    fallbackArtwork={header?.artwork}
  />{/if}
{#if gridItems.length}
  <ul
    class={`mx-(--body-gutter) grid gap-5 ${
      circularGrid
        ? 'grid-cols-[repeat(auto-fill,minmax(140px,1fr))]'
        : 'grid-cols-[repeat(auto-fill,minmax(160px,1fr))]'
    }`}
  >
    {#each gridItems as item (item.id)}
      <li>
        <button
          type="button"
          class="flex w-full min-w-0 flex-col text-start"
          onclick={() => openGridItem(item)}
          oncontextmenu={(event) => openGridContextMenu(event, item)}
        >
          <div class:round={circularGrid} class="relative w-full aspect-square">
            <Artwork url={item.thumbnail} title="" size={160} maxPixels={226} />
          </div>
          <div class="mt-2 flex min-w-0 w-full flex-col gap-px">
            <span class="truncate type-callout">{item.title}</span>
            {#if item.subtitle || item.artists.length}
              <span class="truncate type-callout text-secondary"
                >{item.subtitle || item.artists.map((a) => a.name).join(', ')}</span
              >
            {/if}
          </div>
        </button>
      </li>
    {/each}
  </ul>
{/if}
{#key `${kind}:${id}:${params}`}<Shelves {shelves} />{/key}
<div bind:this={sentinel}></div>
{#if query.isFetchingNextPage}
  {#if tracks.length}<TrackSkeleton count={5} />{:else}<ShelfSkeleton
      kind={circularGrid ? 'circle' : 'square'}
    />{/if}
{/if}
{#if query.isFetchNextPageError}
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
<MusicItemMenu menu={contextMenu} onClose={() => (contextMenu = null)} />
