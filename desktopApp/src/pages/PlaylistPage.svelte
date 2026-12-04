<script lang="ts">
  import DetailHeader from '@/components/music/DetailHeader.svelte';
  import TrackList from '@/components/music/TrackList.svelte';
  import PlaylistSkeleton from '@/components/music/PlaylistSkeleton.svelte';
  import TrackSkeleton from '@/components/music/TrackSkeleton.svelte';
  import { playList, shuffleList } from '@/components/music/play';
  import { usePlaylist, useRemoveFromPlaylist, useSignedIn, useYouTubeReady } from '@/data/music/queries';
  import { useArtworkColor } from '@/lib/artworkColor';
  import { usePageTint } from '@/lib/usePageTint';
  import { detailFooter } from './pageStyles';
  let { id }: { id: string } = $props();
  const status = useYouTubeReady(),
    playlist = usePlaylist(() => id);
  const signedIn = useSignedIn();
  const remove = useRemoveFromPlaylist();
  const header = $derived(playlist.data?.pages[0]?.header ?? null),
    tracks = $derived(playlist.data?.pages.flatMap((page) => page.tracks) ?? []);
  const color = useArtworkColor(() => header?.thumbnail);
  usePageTint(() => color.current);
  const source = $derived({ title: header?.title ?? 'Playlist', type: 'playlist' as const, id });
  const context = $derived({ source });
  const state =
    'mx-auto my-20 flex max-w-[420px] flex-col items-center gap-2 px-(--body-gutter) text-center';
  function onNearEnd() {
    if (playlist.hasNextPage && !playlist.isFetchingNextPage && !playlist.isFetchNextPageError)
      void playlist.fetchNextPage();
  }
</script>

{#if status.missing && !playlist.data}<div class={state}>
    <p class="type-title-2-emphasized">Browse YouTube Music with BitChord</p>
    <p class="type-body-tall text-secondary">
      Connect an account in the desktop app to browse your music.
    </p>
    <a
      href="#/settings/accounts"
      class="mt-3 inline-flex h-8 items-center rounded-pill bg-key-bg px-4 type-body-emphasized text-white"
      >Account settings</a
    >
  </div>
{:else if playlist.isError && !playlist.data}<div class={state} role="alert">
    <p class="type-title-2-emphasized">Couldn’t load this page</p>
    <p class="type-body-tall text-secondary">
      {playlist.error instanceof Error ? playlist.error.message : String(playlist.error)}
    </p>
    <button
      class="mt-3 inline-flex h-8 items-center rounded-pill bg-key-bg px-4 type-body-emphasized text-white"
      onclick={() => playlist.refetch()}>Try Again</button
    >
  </div>
{:else if !playlist.data || !header}<PlaylistSkeleton />
{:else}
  <DetailHeader
    info={header}
    canPlay={tracks.some((track) => !track.unavailable)}
    onPlay={() =>
      playList(
        tracks.filter((track) => !track.unavailable),
        0,
        context,
      )}
    onShuffle={() =>
      shuffleList(
        tracks.filter((track) => !track.unavailable),
        context,
      )}
  />
  <TrackList {tracks} variant="playlist" {onNearEnd} {source}
    onRemove={signedIn.current && header.editable && id.replace(/^VL/, '') !== 'LM'
      ? (track) => remove.mutateAsync({ playlistId: id, videoId: track.videoId, setVideoId: track.setVideoId })
      : undefined} />
  {#if playlist.isFetchingNextPage}<TrackSkeleton count={5} />{/if}
  {#if playlist.isFetchNextPageError}<div
      class="flex items-center justify-center gap-2.5 px-(--body-gutter) pt-6 pb-10 type-callout text-secondary"
      role="alert"
    >
      <span>Couldn’t load more.</span><button
        class="type-callout-emphasized text-key"
        onclick={() => playlist.fetchNextPage()}>Try Again</button
      >
    </div>{/if}
  <footer class={detailFooter}><p>{header.meta}</p></footer>
{/if}
