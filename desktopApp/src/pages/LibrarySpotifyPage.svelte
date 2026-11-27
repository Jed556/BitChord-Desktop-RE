<script lang="ts">
  import { ChevronLeft } from 'lucide-svelte';
  import { useSpotifyPlaylists } from '@/data/spotify/queries';
  import { useSpotifySignedIn } from '@/extension/useSpotifyAuth';
  import Artwork from '@/components/music/Artwork.svelte';
  import MusicItemMenu from '@/components/music/MusicItemMenu.svelte';
  import {
    contextMenuPoint,
    spotifyPlaylistItem,
    type MusicMenuState,
  } from '@/components/music/trackMenuContext';
  import ShelfSkeleton from '@/components/music/ShelfSkeleton.svelte';
  import QueryState from '@/components/common/QueryState.svelte';

  const signedIn = useSpotifySignedIn();
  const playlists = useSpotifyPlaylists();
  let contextMenu = $state<MusicMenuState | null>(null);

  function openContextMenu(
    event: MouseEvent,
    playlist: { id: string; name: string; owner?: string | null; imageUrl?: string | null },
  ) {
    event.preventDefault();
    const opener = event.currentTarget as HTMLElement;
    contextMenu = {
      target: { kind: 'item', item: spotifyPlaylistItem(playlist) },
      point: contextMenuPoint(event, opener),
      opener,
    };
  }
</script>

<div class="mx-(--body-gutter) pt-6 pb-4">
  <a
    href="#/library"
    class="mb-2 inline-flex items-center gap-1 type-callout-emphasized text-key hover:underline"
  >
    <ChevronLeft size={16} strokeWidth={2.3} />Library
  </a>
  <h1 class="type-header-emphasized">Spotify</h1>
</div>

{#if !signedIn.current}
  <div class="empty-state">
    <h2>Sign in to Spotify</h2>
    <p>Open Spotify in Account &amp; integrations to connect your account.</p>
    <a href="#/settings/accounts">Account settings</a>
  </div>
{:else if playlists.isLoading || playlists.isError || !playlists.data?.length}
  <QueryState
    pending={playlists.isLoading}
    error={playlists.error}
    empty={!!playlists.data && playlists.data.length === 0}
    retry={() => playlists.refetch()}
  />
  {#if playlists.isLoading}
    <ShelfSkeleton kind="square" title={false} />
  {/if}
{:else}
  <ul
    class="mx-(--body-gutter) grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-5 pt-2"
  >
    {#each playlists.data as playlist (playlist.id)}
      <li>
        <a
          href={`#/spotify-playlist/${encodeURIComponent(playlist.id)}`}
          class="flex w-full min-w-0 flex-col text-start"
          oncontextmenu={(event) => openContextMenu(event, playlist)}
        >
          <Artwork url={playlist.imageUrl} title={playlist.name} size={160} maxPixels={226} />
          <div class="mt-2 flex min-w-0 w-full flex-col gap-px">
            <span class="truncate type-callout">{playlist.name}</span>
            {#if playlist.owner}
              <span class="truncate type-callout text-secondary">{playlist.owner}</span>
            {/if}
          </div>
        </a>
      </li>
    {/each}
  </ul>
{/if}
<MusicItemMenu menu={contextMenu} onClose={() => (contextMenu = null)} />
