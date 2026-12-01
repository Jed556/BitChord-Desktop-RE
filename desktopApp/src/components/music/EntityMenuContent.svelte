<script lang="ts">
  import Disc3 from 'lucide-svelte/icons/disc-3';
  import ListEnd from 'lucide-svelte/icons/list-end';
  import ListMusic from 'lucide-svelte/icons/list-music';
  import ListStart from 'lucide-svelte/icons/list-start';
  import Pin from 'lucide-svelte/icons/pin';
  import PinOff from 'lucide-svelte/icons/pin-off';
  import Play from 'lucide-svelte/icons/play';
  import Share2 from 'lucide-svelte/icons/share-2';
  import Shuffle from 'lucide-svelte/icons/shuffle';
  import UserRound from 'lucide-svelte/icons/user-round';
  import MenuItem from '@/components/MenuItem.svelte';
  import MenuSeparator from '@/components/MenuSeparator.svelte';
  import { fetchAlbum, fetchArtist, fetchPlaylist, findArtistPageId } from '@/data/music/api';
  import {
    activateMood,
    activateTopPick,
    buildMoodQueue,
    queueForTopPick,
    type TopPick,
    type TopPickMood,
  } from '@/data/music/topPicks';
  import type { MusicItem, Track } from '@/data/music/types';
  import { reportDeviceError } from '@/desktop/deviceLibrary';
  import { navigate } from '@/routes';
  import { readableStore } from '@/lib/reactivity.svelte';
  import {
    playlistPinKey,
    usePinnedPlaylists,
    type PinnablePlaylistKind,
  } from '@/state/pinnedPlaylists';
  import { usePlayer } from '@/state/player';
  import { useUi } from '@/state/ui';
  import { artistHref } from './links';
  import { playList, prepareTracks, shuffleList, type ListContext } from './play';
  import type { MusicMenuTarget } from './trackMenuContext';

  let {
    target,
    allowPin = false,
    onClose,
  }: {
    target: MusicMenuTarget | null;
    allowPin?: boolean;
    onClose: () => void;
  } = $props();

  const pinnedPlaylists = readableStore(usePinnedPlaylists);

  function go(href: string | null) {
    if (href) {
      useUi.getState().setFullScreen(false);
      navigate(href);
    }
  }

  function itemHref(item: MusicItem): string | null {
    if (item.kind === 'playlist' && (item.id === 'LM' || item.id === 'VLLM')) return '/liked';
    if (
      item.kind === 'album' ||
      item.kind === 'playlist' ||
      item.kind === 'spotify-playlist' ||
      item.kind === 'artist' ||
      item.kind === 'podcast'
    ) {
      return `/${item.kind}/${encodeURIComponent(item.id)}`;
    }
    return null;
  }

  function itemShareUrl(item: MusicItem): string | null {
    if (item.kind === 'playlist') {
      const listId = item.id === 'LM' || item.id === 'VLLM' ? 'LM' : item.id.replace(/^VL/, '');
      return `https://music.youtube.com/playlist?list=${encodeURIComponent(listId)}`;
    }
    if (item.kind === 'spotify-playlist') {
      return `https://open.spotify.com/playlist/${encodeURIComponent(item.id)}`;
    }
    if (item.kind === 'artist') {
      return `https://music.youtube.com/channel/${encodeURIComponent(item.id)}`;
    }
    if (item.kind === 'album' || item.kind === 'podcast') {
      return `https://music.youtube.com/browse/${encodeURIComponent(item.id)}`;
    }
    return null;
  }

  function topPickRoute(pick: TopPick): string | null {
    if (!pick.browseId) return null;
    const routeKind = pick.browseId.startsWith('UC')
      ? 'artist'
      : pick.browseId.startsWith('MPREb')
        ? 'album'
        : 'playlist';
    return `/${routeKind}/${encodeURIComponent(pick.browseId)}`;
  }

  async function loadTracksForItem(
    item: MusicItem,
  ): Promise<{ tracks: Track[]; context: ListContext } | null> {
    if (item.kind === 'album') {
      const page = await fetchAlbum(item.id);
      return {
        tracks: page.tracks.filter((t) => !t.unavailable),
        context: {
          source: { title: page.title || item.title, type: 'album', id: item.id },
          fallbackArtwork: page.thumbnail ?? item.thumbnail,
          fallbackArtists: page.artists.length ? page.artists : item.artists,
        },
      };
    }
    if (item.kind === 'playlist') {
      const playlistId = item.id === 'VLLM' ? 'LM' : item.id;
      const { page } = await fetchPlaylist(playlistId);
      return {
        tracks: page.tracks.filter((t) => !t.unavailable),
        context: {
          source: { title: page.title || item.title, type: 'playlist', id: playlistId },
          fallbackArtwork: page.thumbnail ?? item.thumbnail,
        },
      };
    }
    if (item.kind === 'artist') {
      const page = await fetchArtist(item.id);
      return {
        tracks: page.topSongs.filter((t) => !t.unavailable),
        context: {
          source: { title: page.name || item.title, type: 'artist', id: item.id },
          fallbackArtwork: page.heroImage ?? item.thumbnail,
          fallbackArtists: [{ name: page.name || item.title, id: item.id }],
        },
      };
    }
    return null;
  }

  function runItemPlayback(action: 'play' | 'shuffle' | 'next' | 'queue', item: MusicItem) {
    onClose();
    void loadTracksForItem(item)
      .then((loaded) => {
        if (!loaded || !loaded.tracks.length) return;
        const { tracks, context } = loaded;
        if (action === 'play') playList(tracks, 0, context);
        else if (action === 'shuffle') shuffleList(tracks, context);
        else if (action === 'next') usePlayer.getState().playNext(prepareTracks(tracks, context));
        else usePlayer.getState().addToQueue(prepareTracks(tracks, context));
      })
      .catch(reportDeviceError);
  }

  function goToAlbumArtist(item: MusicItem) {
    onClose();
    const artist = item.artists[0];
    const href = artistHref(artist?.id ?? null);
    if (href) go(href);
    else if (artist?.name) {
      void findArtistPageId(artist.name)
        .then((id) => go(artistHref(id)))
        .catch(reportDeviceError);
    }
  }

  function shareUrl(url: string) {
    onClose();
    void navigator.clipboard?.writeText(url).catch(reportDeviceError);
  }

  async function loadTracksForTopPick(pick: TopPick): Promise<Track[]> {
    if (pick.kind === 'LATEST_RELEASE' && pick.browseId && !pick.watch) {
      const page = await fetchAlbum(pick.browseId);
      return prepareTracks(
        page.tracks.filter((t) => !t.unavailable),
        {
          source: { title: page.title || pick.title, type: 'album', id: pick.browseId },
          fallbackArtwork: page.thumbnail ?? pick.artworkUrl,
          fallbackArtists: page.artists,
        },
      );
    }
    return queueForTopPick(pick);
  }

  function runTopPickAction(action: 'play' | 'next' | 'queue', pick: TopPick) {
    onClose();
    if (action === 'play') {
      void activateTopPick(pick).catch(reportDeviceError);
      return;
    }
    void loadTracksForTopPick(pick)
      .then((tracks) => {
        if (!tracks.length) return;
        if (action === 'next') usePlayer.getState().playNext(tracks);
        else usePlayer.getState().addToQueue(tracks);
      })
      .catch(reportDeviceError);
  }

  function runMoodAction(action: 'play' | 'next' | 'queue', mood: TopPickMood) {
    onClose();
    if (action === 'play') {
      void activateMood(mood).catch(reportDeviceError);
      return;
    }
    void buildMoodQueue(mood)
      .then((tracks) => {
        if (!tracks.length) return;
        if (action === 'next') usePlayer.getState().playNext(tracks);
        else usePlayer.getState().addToQueue(tracks);
      })
      .catch(reportDeviceError);
  }
</script>

{#if target?.kind === 'item'}
  {@const item = target.item}
  {@const canQueue = item.kind === 'album' || item.kind === 'playlist' || item.kind === 'artist'}
  {@const openHref = itemHref(item)}
  {@const share = itemShareUrl(item)}
  {@const pinKind: PinnablePlaylistKind | null =
    allowPin && item.kind === 'playlist' && item.id !== 'LM' && item.id !== 'VLLM'
      ? 'playlist'
      : allowPin && item.kind === 'spotify-playlist'
        ? 'spotify-playlist'
        : null}
  {@const isPinned = pinKind ? $pinnedPlaylists.pinned.includes(playlistPinKey(pinKind, item.id)) : false}
  {#if canQueue}
    <MenuItem onSelect={() => runItemPlayback('play', item)}>
      {#snippet icon()}<Play size={15} />{/snippet}{item.kind === 'artist'
        ? 'Play Top Songs'
        : 'Play'}
    </MenuItem>
    <MenuItem onSelect={() => runItemPlayback('shuffle', item)}>
      {#snippet icon()}<Shuffle size={15} />{/snippet}Shuffle
    </MenuItem>
    <MenuItem onSelect={() => runItemPlayback('next', item)}>
      {#snippet icon()}<ListStart size={15} />{/snippet}Play Next
    </MenuItem>
    <MenuItem onSelect={() => runItemPlayback('queue', item)}>
      {#snippet icon()}<ListEnd size={15} />{/snippet}Add to Queue
    </MenuItem>
    <MenuSeparator />
  {/if}
  {#if pinKind}
    <MenuItem
      onSelect={() => {
        usePinnedPlaylists.getState().togglePin(pinKind, item.id);
        onClose();
      }}
    >
      {#snippet icon()}{#if isPinned}<PinOff size={15} />{:else}<Pin size={15} />{/if}{/snippet}
      {isPinned ? 'Unpin' : 'Pin to Top'}
    </MenuItem>
  {/if}
  {#if openHref}
    <MenuItem
      onSelect={() => {
        const href = openHref;
        onClose();
        go(href);
      }}
    >
      {#snippet icon()}
        {#if item.kind === 'artist'}
          <UserRound size={15} />
        {:else if item.kind === 'playlist' || item.kind === 'spotify-playlist'}
          <ListMusic size={15} />
        {:else}
          <Disc3 size={15} />
        {/if}
      {/snippet}
      {item.kind === 'artist'
        ? 'Open Artist'
        : item.kind === 'album'
          ? 'Open Album'
          : item.kind === 'podcast'
            ? 'Open Podcast'
            : 'Open Playlist'}
    </MenuItem>
  {/if}
  {#if item.kind === 'album' && item.artists.length}
    <MenuItem onSelect={() => goToAlbumArtist(item)}>
      {#snippet icon()}<UserRound size={15} />{/snippet}Go to Artist
    </MenuItem>
  {/if}
  {#if share}
    <MenuItem
      onSelect={() => {
        const url = share;
        shareUrl(url);
      }}
    >
      {#snippet icon()}<Share2 size={15} />{/snippet}Share
    </MenuItem>
  {/if}
{:else if target?.kind === 'top-pick'}
  {@const pick = target.pick}
  {@const route = topPickRoute(pick)}
  <MenuItem onSelect={() => runTopPickAction('play', pick)}>
    {#snippet icon()}<Play size={15} />{/snippet}Play
  </MenuItem>
  <MenuItem onSelect={() => runTopPickAction('next', pick)}>
    {#snippet icon()}<ListStart size={15} />{/snippet}Play Next
  </MenuItem>
  <MenuItem onSelect={() => runTopPickAction('queue', pick)}>
    {#snippet icon()}<ListEnd size={15} />{/snippet}Add to Queue
  </MenuItem>
  {#if route}
    <MenuSeparator />
    <MenuItem
      onSelect={() => {
        const targetRoute = route;
        onClose();
        go(targetRoute);
      }}
    >
      {#snippet icon()}
        {#if pick.browseId?.startsWith('UC')}
          <UserRound size={15} />
        {:else if pick.browseId?.startsWith('MPREb')}
          <Disc3 size={15} />
        {:else}
          <ListMusic size={15} />
        {/if}
      {/snippet}
      {pick.browseId?.startsWith('UC')
        ? 'Open Artist'
        : pick.browseId?.startsWith('MPREb')
          ? 'Open Album'
          : 'Open Playlist'}
    </MenuItem>
  {/if}
{:else if target?.kind === 'mood'}
  {@const mood = target.mood}
  <MenuItem onSelect={() => runMoodAction('play', mood)}>
    {#snippet icon()}<Play size={15} />{/snippet}Play
  </MenuItem>
  <MenuItem onSelect={() => runMoodAction('next', mood)}>
    {#snippet icon()}<ListStart size={15} />{/snippet}Play Next
  </MenuItem>
  <MenuItem onSelect={() => runMoodAction('queue', mood)}>
    {#snippet icon()}<ListEnd size={15} />{/snippet}Add to Queue
  </MenuItem>
{/if}
