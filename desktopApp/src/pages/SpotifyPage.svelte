<script lang="ts">
  import { useSpotifyPlaylistInfo, useSpotifyRows } from '@/data/spotify/queries';
  import TrackList from '@/components/music/TrackList.svelte';
  import QueryState from '@/components/common/QueryState.svelte';
  import DetailHeader from '@/components/music/DetailHeader.svelte';
  import PlaylistSkeleton from '@/components/music/PlaylistSkeleton.svelte';
  import SpotifyImportButton from '@/components/music/SpotifyImportButton.svelte';
  import { playList, shuffleList } from '@/components/music/play';
  import { useArtworkColor } from '@/lib/artworkColor';
  import { usePageTint } from '@/lib/usePageTint';
  import { detailFooter } from './pageStyles';
  import { useSpotifySignedIn } from '@/extension/useSpotifyAuth';
  import { useExtension } from '@/extension/useExtension';
  let { id }: { id: string } = $props();
  const info = useSpotifyPlaylistInfo(() => id),
    rows = useSpotifyRows(() => id);
  const signedIn = useSpotifySignedIn(), extension = useExtension();
  const color = useArtworkColor(() => info.data?.imageUrl);
  usePageTint(() => color.current);
  const playable = $derived(rows.current.rows.filter((t) => !t.unavailable)),
    missing = $derived(rows.current.rows.filter((t) => t.unavailable === 'missing'));
  const total = $derived(Math.max(rows.current.total, info.data?.total ?? 0));
  const meta = $derived(
    [
      `${total} ${total === 1 ? 'song' : 'songs'}`,
      rows.current.matching > 0
        ? `finding on YouTube Music, ${rows.current.rows.length - rows.current.matching} of ${rows.current.rows.length}`
        : null,
      rows.current.matching === 0 && missing.length > 0
        ? `${missing.length} not on YouTube Music`
        : null,
    ]
      .filter(Boolean)
      .join(' • '),
  );
  const header = $derived({
    title: info.data?.name ?? 'Playlist',
    subtitle: 'Spotify Playlist',
    meta,
    description: null,
    thumbnail: info.data?.imageUrl ?? null,
    artists: info.data?.owner ? [{ name: info.data.owner, id: null }] : [],
    explicit: false,
    library: null,
  });
  const source = $derived({
    title: info.data?.name ?? 'Spotify',
    type: 'playlist' as const,
    id: `spotify:${id}`,
  });
</script>

{#if !info.data && (extension.current.state === 'missing' || !signedIn.current)}
  <div class="mx-auto my-20 flex max-w-[420px] flex-col items-center gap-2 px-(--body-gutter) text-center"><p class="type-title-2-emphasized">Sign in to Spotify</p><p class="type-body-tall text-secondary">Open Spotify in Account &amp; integrations to connect your account.</p><a href="#/settings/accounts" class="mt-3 inline-flex h-8 items-center rounded-pill bg-key-bg px-4 type-body-emphasized text-white">Account settings</a></div>
{:else if rows.current.status === 'error' && !rows.current.rows.length}
  <QueryState error={rows.current.error} retry={rows.retry} />
{:else if !info.data || (rows.current.status === 'loading' && !rows.current.rows.length)}<PlaylistSkeleton
  />
{:else}
  <DetailHeader
    info={header}
    canPlay={playable.length > 0}
    onPlay={() => playList(playable, 0, { source })}
    onShuffle={() => shuffleList(playable, { source })}
    >{#snippet extra()}<SpotifyImportButton
        title={info.data.name}
        videoIds={playable.map((t) => t.videoId)}
        ready={rows.current.matching === 0}
      />{/snippet}</DetailHeader
  >
  <TrackList tracks={rows.current.rows} variant="playlist" {source} />
  <footer class={detailFooter}>
    <p>From Spotify. Songs are matched to YouTube Music by title, artist and length.</p>
  </footer>
{/if}
