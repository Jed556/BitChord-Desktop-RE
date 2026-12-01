import { computed, effect, read, state, type Value } from '@/lib/reactivity.svelte';
import {
  infiniteQueryOptions,
  queryOptions,
  useInfiniteQuery,
  useMutation,
  useQuery,
  type InfiniteData,
} from '@/lib/query';
import type { DetectedExtension } from '@bitchord/shared/bridge';
import { extensionQueryKey, useExtension } from '@/extension/useExtension';
import { useYtAuth, ytAuthSnapshot } from '@/extension/useYtAuth';
import { queryClient } from '@/lib/queryClient';
import { syncLastfmLove } from '@/desktop/scrobbling';
import { usePlayer } from '@/state/player';
import {
  addToPlaylist,
  fetchAlbum,
  fetchArtist,
  fetchBrowse,
  fetchCategories,
  fetchExplore,
  fetchHome,
  fetchLibrary,
  fetchLibraryPlaylists,
  fetchLikeStatus,
  fetchPlaylist,
  fetchPlaylistOptions,
  fetchSearch,
  fetchSuggestions,
  removeFromPlaylist,
  setListSaved,
  setTrackDisliked,
  setTrackLiked,
  type LikeStatus,
  type Paged,
  type PlaylistOption,
} from './api';
import { isLibrarySection, LIKED_MUSIC_PLAYLIST, type LibrarySection } from './library';
import type {
  AlbumPage,
  BrowseLink,
  BrowsePage,
  HeaderInfo,
  MusicItem,
  PlaylistPage,
  Shelf,
  Track,
} from './types';

// TanStack Query for every browse request (prompt §1: caching, dedupe,
// retries). YouTube requests need the extension, so every query waits for it;
// pages render their install prompt instead when it's missing.

const STALE = 10 * 60_000;

export const albumQuery = (id: string) =>
  queryOptions({
    queryKey: ['music', 'album', id],
    queryFn: () => fetchAlbum(id),
    staleTime: STALE,
  });
export const artistQuery = (id: string) =>
  queryOptions({
    queryKey: ['music', 'artist', id],
    queryFn: () => fetchArtist(id),
    staleTime: STALE,
  });
export const exploreQuery = () =>
  queryOptions({ queryKey: ['music', 'explore'], queryFn: fetchExplore, staleTime: STALE });
export const categoriesQuery = () =>
  queryOptions({
    queryKey: ['music', 'categories'],
    queryFn: fetchCategories,
    staleTime: 60 * 60_000,
  });
export const searchQuery = (query: string) =>
  queryOptions({
    queryKey: ['music', 'search', query],
    queryFn: () => fetchSearch(query),
    staleTime: STALE,
  });
export const browseQuery = (link: BrowseLink) =>
  queryOptions({
    queryKey: ['music', 'browse', link.browseId, link.params],
    queryFn: () => fetchBrowse(link),
    staleTime: STALE,
  });

type HomePageParam = (() => Promise<Paged<Shelf[]>>) | null;
export const homeQuery = () =>
  infiniteQueryOptions({
    queryKey: ['music', 'home'],
    queryFn: ({ pageParam }: { pageParam: HomePageParam }) =>
      pageParam ? pageParam() : fetchHome(),
    initialPageParam: null as HomePageParam,
    getNextPageParam: (last) => last.next ?? undefined,
    staleTime: STALE,
  });

interface PlaylistChunk {
  header: PlaylistPage | null;
  tracks: Track[];
  next: (() => Promise<Paged<Track[]>>) | null;
}
type PlaylistPageParam = (() => Promise<Paged<Track[]>>) | null;
export const playlistQuery = (id: string) =>
  infiniteQueryOptions({
    queryKey: ['music', 'playlist', id],
    queryFn: async ({ pageParam }: { pageParam: PlaylistPageParam }): Promise<PlaylistChunk> => {
      if (pageParam) {
        const page = await pageParam();
        return { header: null, tracks: page.data, next: page.next };
      }
      const { page, more } = await fetchPlaylist(id);
      return { header: page, tracks: page.tracks, next: more };
    },
    initialPageParam: null as PlaylistPageParam,
    getNextPageParam: (last) => last.next ?? undefined,
    staleTime: STALE,
  });

/** True once the extension has answered; queries wait on it. */
export function useYouTubeReady() {
  const extension = useExtension();
  return {
    get checking() {
      return extension.current.state === 'checking';
    },
    get ready() {
      return (
        extension.current.state === 'present' &&
        extension.current.extension.info.capabilities.includes('yt')
      );
    },
    get missing() {
      return extension.current.state === 'missing';
    },
  };
}

export function useAlbum(input: Value<string>) {
  const status = useYouTubeReady();
  return useQuery(() => ({ ...albumQuery(read(input)), enabled: status.ready }));
}
export function useArtist(input: Value<string>) {
  const status = useYouTubeReady();
  return useQuery(() => ({ ...artistQuery(read(input)), enabled: status.ready }));
}
export function useExplore() {
  const status = useYouTubeReady();
  return useQuery(() => ({ ...exploreQuery(), enabled: status.ready }));
}
export function useCategories() {
  const status = useYouTubeReady();
  return useQuery(() => ({ ...categoriesQuery(), enabled: status.ready }));
}
export function useSearch(input: Value<string>) {
  const status = useYouTubeReady();
  return useQuery(() => ({
    ...searchQuery(read(input)),
    enabled: status.ready && read(input).trim().length > 0,
    placeholderData: (previous) => (read(input).trim().length > 0 ? previous : undefined),
  }));
}
export function useBrowse(input: Value<BrowseLink>) {
  const status = useYouTubeReady();
  return useQuery(() => ({ ...browseQuery(read(input)), enabled: status.ready }));
}
export function useHome() {
  const status = useYouTubeReady();
  return useInfiniteQuery(() => ({ ...homeQuery(), enabled: status.ready }));
}

/** Home's optional shelves load independently from the core feed. */
export function useHomeSupplement(browseId: string, enabled = true) {
  const status = useYouTubeReady();
  const link = { browseId, params: null };
  return useQuery(() => ({ ...browseQuery(link), enabled: enabled && status.ready }));
}

export function useHomeRecents(enabled = true) {
  const signedIn = useSignedIn();
  const status = useYouTubeReady();
  return useInfiniteQuery(() => ({
    ...libraryQuery('recent'),
    enabled: enabled && status.ready && signedIn.current,
  }));
}
export function usePlaylist(input: Value<string>) {
  const status = useYouTubeReady();
  return useInfiniteQuery(() => ({ ...playlistQuery(read(input)), enabled: status.ready }));
}

/** Typeahead: debounced, and anonymous like the app's (Innertube.searchTypeahead). */
export function useSuggestions(input: Value<string>) {
  const status = useYouTubeReady();
  const debounced = state(read(input).trim());
  effect(() => {
    const next = read(input).trim();
    const timer = setTimeout(() => (debounced.current = next), 150);
    return () => clearTimeout(timer);
  });
  return useQuery(() => ({
    queryKey: ['music', 'suggestions', debounced.current],
    queryFn: () => fetchSuggestions(debounced.current),
    enabled: status.ready && debounced.current.length > 0,
    staleTime: STALE,
    placeholderData: (previous) => previous,
  }));
}

/** Warms the first query of a page, for links' hover/focus prefetch (prompt §3). */
export function prefetchPageData(pathname: string): void {
  const detected = queryClient.getQueryData<DetectedExtension | null>(extensionQueryKey);
  if (!detected?.info.capabilities.includes('yt')) return;
  const [, kind, id] = pathname.split('/');
  if (!id) {
    if (kind === 'home') void queryClient.prefetchInfiniteQuery(homeQuery());
    if (kind === 'new') void queryClient.prefetchQuery(exploreQuery());
    return;
  }
  const decoded = decodeURIComponent(id);
  if (kind === 'album') void queryClient.prefetchQuery(albumQuery(decoded));
  else if (kind === 'artist') void queryClient.prefetchQuery(artistQuery(decoded));
  else if (kind === 'playlist') void queryClient.prefetchInfiniteQuery(playlistQuery(decoded));
  else if (kind === 'library' && isLibrarySection(decoded) && ytAuthSnapshot().signedIn) {
    void queryClient.prefetchInfiniteQuery(libraryQuery(decoded));
  }
}

// ---- Signed in (prompt §5.3) ------------------------------------------------------

/** True when YouTube requests are made as the user (the extension reports a chosen channel). */
export function useSignedIn() {
  const auth = useYtAuth();
  return computed(() => auth.current.state === 'ready' && auth.current.auth.signedIn);
}

type LibraryPageParam = (() => Promise<Paged<BrowsePage>>) | null;
export const libraryQuery = (section: LibrarySection) =>
  infiniteQueryOptions({
    queryKey: ['music', 'library', section],
    queryFn: ({ pageParam }: { pageParam: LibraryPageParam }) =>
      pageParam ? pageParam() : fetchLibrary(section),
    initialPageParam: null as LibraryPageParam,
    getNextPageParam: (last) => last.next ?? undefined,
    staleTime: 2 * 60_000,
  });

export function useLibrary(input: Value<LibrarySection>) {
  const signedIn = useSignedIn();
  return useInfiniteQuery(() => ({ ...libraryQuery(read(input)), enabled: signedIn.current }));
}

/** The sidebar's playlist list. */
export function useLibraryPlaylists() {
  const signedIn = useSignedIn();
  return useQuery(() => ({
    queryKey: ['music', 'library', 'sidebar-playlists'],
    queryFn: fetchLibraryPlaylists,
    enabled: signedIn.current,
    staleTime: 2 * 60_000,
  }));
}

const likeKey = (videoId: string) => ['music', 'like', videoId] as const;

function findCachedTrack(videoId: string): Pick<Track, 'title' | 'artists'> | null {
  const state = usePlayer.getState();
  const fromQueue = state.queue.find((entry) => entry.track.videoId === videoId)?.track;
  if (fromQueue) return fromQueue;
  if (state.nowPlaying?.videoId === videoId && state.nowPlaying.title && state.nowPlaying.artist) {
    return {
      title: state.nowPlaying.title,
      artists: [{ name: state.nowPlaying.artist, id: null }],
    };
  }
  const searchNode = (node: unknown, depth = 0): Pick<Track, 'title' | 'artists'> | null => {
    if (!node || typeof node !== 'object' || depth > 6) return null;
    if (Array.isArray(node)) {
      for (const item of node) {
        const hit = searchNode(item, depth + 1);
        if (hit) return hit;
      }
      return null;
    }
    const obj = node as Record<string, unknown>;
    if (
      obj.videoId === videoId &&
      typeof obj.title === 'string' &&
      Array.isArray(obj.artists) &&
      obj.artists.length > 0
    ) {
      return { title: obj.title, artists: obj.artists as Track['artists'] };
    }
    for (const val of Object.values(obj)) {
      const hit = searchNode(val, depth + 1);
      if (hit) return hit;
    }
    return null;
  };
  for (const query of queryClient.getQueryCache().findAll({ queryKey: ['music'] })) {
    const hit = searchNode(query.state.data);
    if (hit) return hit;
  }
  return null;
}

export function useLikeStatus(input: Value<string | null>) {
  const signedIn = useSignedIn();
  return useQuery(() => ({
    queryKey: likeKey(read(input) ?? ''),
    queryFn: () => fetchLikeStatus(read(input)!),
    enabled: signedIn.current && !!read(input),
    staleTime: 5 * 60_000,
  }));
}

/** Like or unlike, shown at once and put back if YouTube refuses. */
export function useSetLiked() {
  return useMutation(() => ({
    mutationFn: ({
      videoId,
      liked,
    }: {
      videoId: string;
      liked: boolean;
      track?: Pick<Track, 'title' | 'artists'> | null;
    }) => setTrackLiked(videoId, liked),
    onMutate: ({ videoId, liked, track }) => {
      const previous = queryClient.getQueryData<LikeStatus>(likeKey(videoId));
      queryClient.setQueryData<LikeStatus>(likeKey(videoId), liked ? 'LIKE' : 'INDIFFERENT');
      return { previous, resolvedTrack: track ?? findCachedTrack(videoId) };
    },
    onSuccess: (_data, { videoId, liked }, context) => {
      syncLastfmLove(context?.resolvedTrack ?? findCachedTrack(videoId), liked);
    },
    onError: (_error, { videoId }, context) =>
      queryClient.setQueryData(likeKey(videoId), context?.previous),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['music', 'library', 'songs'] });
      void queryClient.invalidateQueries({ queryKey: ['music', 'playlist', LIKED_MUSIC_PLAYLIST] });
      void queryClient.invalidateQueries({
        queryKey: ['music', 'playlist', `VL${LIKED_MUSIC_PLAYLIST}`],
      });
    },
  }));
}

/** Dislike or undo dislike on YouTube Music, shown at once and reverted on error. */
export function useSetDisliked() {
  return useMutation(() => ({
    mutationFn: ({
      videoId,
      disliked,
    }: {
      videoId: string;
      disliked: boolean;
      track?: Pick<Track, 'title' | 'artists'> | null;
    }) => setTrackDisliked(videoId, disliked),
    onMutate: ({ videoId, disliked, track }) => {
      const previous = queryClient.getQueryData<LikeStatus>(likeKey(videoId));
      queryClient.setQueryData<LikeStatus>(likeKey(videoId), disliked ? 'DISLIKE' : 'INDIFFERENT');
      return { previous, resolvedTrack: track ?? findCachedTrack(videoId) };
    },
    onSuccess: (_data, { videoId, disliked }, context) => {
      if (disliked && context?.previous === 'LIKE') {
        syncLastfmLove(context?.resolvedTrack ?? findCachedTrack(videoId), false);
      }
    },
    onError: (_error, { videoId }, context) =>
      queryClient.setQueryData(likeKey(videoId), context?.previous),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['music', 'library', 'songs'] });
      void queryClient.invalidateQueries({ queryKey: ['music', 'playlist', LIKED_MUSIC_PLAYLIST] });
      void queryClient.invalidateQueries({
        queryKey: ['music', 'playlist', `VL${LIKED_MUSIC_PLAYLIST}`],
      });
    },
  }));
}

/** Writes an album's or playlist's "in library" state into whichever cached page shows it. */
function markSaved(playlistId: string, saved: boolean) {
  const apply = <T extends { library: HeaderInfo['library'] }>(
    page: T | null | undefined,
  ): T | null | undefined =>
    page?.library?.playlistId === playlistId ? { ...page, library: { playlistId, saved } } : page;
  queryClient.setQueriesData<AlbumPage>(
    { queryKey: ['music', 'album'] },
    (page) => apply(page) ?? undefined,
  );
  queryClient.setQueriesData<InfiniteData<PlaylistChunk>>(
    { queryKey: ['music', 'playlist'] },
    (data) =>
      data && {
        ...data,
        pages: data.pages.map((chunk) => ({ ...chunk, header: apply(chunk.header) ?? null })),
      },
  );
}

/** "Add to Library" on an album or playlist header. */
export function useSetListSaved() {
  return useMutation(() => ({
    mutationFn: ({ playlistId, saved }: { playlistId: string; saved: boolean }) =>
      setListSaved(playlistId, saved),
    onMutate: ({ playlistId, saved }) => markSaved(playlistId, saved),
    onError: (_error, { playlistId, saved }) => markSaved(playlistId, !saved),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['music', 'library'] });
    },
  }));
}

function sidebarPlaylistsAsOptions(): PlaylistOption[] | undefined {
  const sidebar = queryClient.getQueryData<MusicItem[]>(['music', 'library', 'sidebar-playlists']);
  if (!sidebar?.length) return undefined;
  const options = sidebar
    .filter((item) => item.id !== LIKED_MUSIC_PLAYLIST && item.id !== `VL${LIKED_MUSIC_PLAYLIST}`)
    .map((item) => ({ playlistId: item.id.replace(/^VL/, ''), title: item.title }));
  return options.length ? options : undefined;
}

export function usePlaylistOptions(videoId: Value<string>, enabled: Value<boolean>) {
  const signedIn = useSignedIn();
  return useQuery(() => ({
    queryKey: ['music', 'library', 'playlist-options'],
    queryFn: () => fetchPlaylistOptions(read(videoId)),
    enabled: signedIn.current && read(enabled),
    staleTime: 2 * 60_000,
    placeholderData: (previous) => previous ?? sidebarPlaylistsAsOptions(),
  }));
}

export function useAddToPlaylist() {
  return useMutation(() => ({
    mutationFn: ({ playlistId, videoId }: { playlistId: string; videoId: string }) =>
      addToPlaylist(playlistId, videoId),
    onSettled: (_data, _error, { playlistId }) => {
      void queryClient.invalidateQueries({ queryKey: ['music', 'playlist', playlistId] });
      void queryClient.invalidateQueries({
        queryKey: ['music', 'playlist', `VL${playlistId.replace(/^VL/, '')}`],
      });
    },
  }));
}

export function useRemoveFromPlaylist() {
  return useMutation(() => ({
    mutationFn: ({
      playlistId,
      videoId,
      setVideoId,
    }: {
      playlistId: string;
      videoId: string;
      setVideoId?: string | null;
    }) => removeFromPlaylist(playlistId, videoId, setVideoId),
    onMutate: async ({ playlistId, videoId, setVideoId }) => {
      const keys = [
        ['music', 'playlist', playlistId],
        ['music', 'playlist', `VL${playlistId.replace(/^VL/, '')}`],
        ['music', 'playlist', playlistId.replace(/^VL/, '')],
      ];
      for (const queryKey of keys) {
        queryClient.setQueriesData<InfiniteData<PlaylistChunk>>(
          { queryKey },
          (data) =>
            data && {
              ...data,
              pages: data.pages.map((chunk) => ({
                ...chunk,
                tracks: chunk.tracks.filter((t) =>
                  setVideoId && t.setVideoId
                    ? t.setVideoId !== setVideoId
                    : t.videoId !== videoId,
                ),
              })),
            },
        );
      }
    },
    onSettled: (_data, _error, { playlistId }) => {
      void queryClient.invalidateQueries({ queryKey: ['music', 'playlist', playlistId] });
      void queryClient.invalidateQueries({
        queryKey: ['music', 'playlist', `VL${playlistId.replace(/^VL/, '')}`],
      });
      void queryClient.invalidateQueries({
        queryKey: ['music', 'playlist', playlistId.replace(/^VL/, '')],
      });
    },
  }));
}
