<script lang="ts">
  import { tick } from 'svelte';
  import ChevronLeft from 'lucide-svelte/icons/chevron-left';
  import ChevronRight from 'lucide-svelte/icons/chevron-right';
  import Disc3 from 'lucide-svelte/icons/disc-3';
  import Film from 'lucide-svelte/icons/film';
  import Gauge from 'lucide-svelte/icons/gauge';
  import Heart from 'lucide-svelte/icons/heart';
  import Info from 'lucide-svelte/icons/info';
  import ListEnd from 'lucide-svelte/icons/list-end';
  import ListMusic from 'lucide-svelte/icons/list-music';
  import ListPlus from 'lucide-svelte/icons/list-plus';
  import ListStart from 'lucide-svelte/icons/list-start';
  import Moon from 'lucide-svelte/icons/moon';
  import Music from 'lucide-svelte/icons/music';
  import Radio from 'lucide-svelte/icons/radio';
  import Share2 from 'lucide-svelte/icons/share-2';
  import Sparkles from 'lucide-svelte/icons/sparkles';
  import ThumbsDown from 'lucide-svelte/icons/thumbs-down';
  import Undo2 from 'lucide-svelte/icons/undo-2';
  import UserRound from 'lucide-svelte/icons/user-round';
  import Download from 'lucide-svelte/icons/download';
  import Play from 'lucide-svelte/icons/play';
  import Trash2 from 'lucide-svelte/icons/trash-2';
  import MenuItem from '@/components/MenuItem.svelte';
  import ListPin from '@/components/icons/ListPin.svelte';
  import Spinner from '@/components/common/Spinner.svelte';
  import { albumHref, artistHref } from './links';
  import { fetchRadio, findArtistPageId } from '@/data/music/api';
  import {
    useAddToPlaylist,
    useLikeStatus,
    usePlaylistOptions,
    useSetDisliked,
    useSetLiked,
    useSignedIn,
  } from '@/data/music/queries';
  import type { Track } from '@/data/music/types';
  import { albumPageFor } from '@/shell/nowPlayingLinks';
  import { PLAYBACK_SPEED_CHOICES, usePlayer } from '@/state/player';
  import { playlistPinKey, sortWithPinned, usePinnedPlaylists } from '@/state/pinnedPlaylists';
  import { useUi } from '@/state/ui';
  import { navigate } from '@/routes';
  import { readableStore } from '@/lib/reactivity.svelte';
  import { counterpartVersion } from '@/desktop/musicVersions';
  import { SLEEP_TIMER_PRESETS, formatSleepRemaining, useSleepTimer } from '@/desktop/sleepTimer';
  import {
    qualityUpgradeSources,
    requestQualityUpgrade,
    setOriginalBypassed,
    useSources,
  } from '@/desktop/sources';
  import { downloadTrack, reportDeviceError, useDeviceLibrary } from '@/desktop/deviceLibrary';
  import { desktop } from '@/desktop/api';
  let {
    track,
    onRemove,
    queueIndex,
    onClose,
    onOpenInfo,
  }: {
    track: Track;
    onRemove?: (track: Track) => Promise<void>;
    queueIndex?: number;
    onClose: () => void;
    onOpenInfo: (track: Track) => void;
  } = $props();
  let view = $state<'main' | 'playlists' | 'sleep-timer' | 'playback-speed'>('main'),
    viewChanged = $state(false),
    counterpart = $state<Track | null>(null),
    resolvingVersion = $state(false),
    container = $state<HTMLDivElement>(),
    removing = $state(false),
    problem = $state('');
  const switchView = (next: typeof view) => {
    viewChanged = true;
    view = next;
  };
  const player = readableStore(usePlayer),
    sleep = readableStore(useSleepTimer),
    sources = readableStore(useSources),
    device = readableStore(useDeviceLibrary),
    pinnedPlaylists = readableStore(usePinnedPlaylists),
    signedIn = useSignedIn();
  const isCurrent = $derived($player.nowPlaying?.videoId === track.videoId),
    isLocal = $derived(track.videoId.startsWith('bcsrc:') || track.videoId.startsWith('bclocal:'));
  const status = useLikeStatus(() => (isLocal ? null : track.videoId)),
    setLiked = useSetLiked(),
    setDisliked = useSetDisliked(),
    options = usePlaylistOptions(
      () => track.videoId,
      () => !isLocal,
    ),
    add = useAddToPlaylist();
  const pinnedSet = $derived(new Set($pinnedPlaylists.pinned));
  const sortedPlaylistOptions = $derived(
    sortWithPinned(
      options.data ?? [],
      'playlist',
      (option) => option.playlistId,
      $pinnedPlaylists.pinned,
    ),
  );
  const canRevert = $derived($player.nowPlaying?.stream?.mode === 'addon'),
    canUpgrade = $derived(
      qualityUpgradeSources($sources.sources, $player.nowPlaying?.stream).length > 0,
    );
  const sleepRemaining = $derived(formatSleepRemaining($sleep.remainingMs, $sleep.afterTrack)),
    timerActive = $derived(
      $sleep.afterTrack || ($sleep.remainingMs !== null && $sleep.remainingMs > 0),
    );
  const downloaded = $derived(
    $device.jobs.some(
      (j) =>
        !j.cache &&
        j.track.videoId === track.videoId &&
        ['queued', 'downloading', 'pausing', 'completed'].includes(j.status),
    ),
  );
  const noDownload = $derived('allowDownloads' in track && track.allowDownloads === false);
  $effect(() => {
    const current = track;
    counterpart = null;
    resolvingVersion = false;
    if (!isCurrent || isLocal) return;
    resolvingVersion = true;
    let live = true;
    void counterpartVersion(current)
      .then((found) => {
        if (live) {
          counterpart = found;
          resolvingVersion = false;
        }
      })
      .catch(() => {
        if (live) resolvingVersion = false;
      });
    return () => {
      live = false;
    };
  });
  $effect(() => {
    view;
    void tick().then(() =>
      container
        ?.querySelector<HTMLElement>('[role^="menuitem"]:not(:disabled)')
        ?.focus({ preventScroll: true }),
    );
  });
  const done = (work: () => void) => {
    onClose();
    work();
  };
  function go(href: string | null) {
    if (href) {
      useUi.getState().setFullScreen(false);
      navigate(href);
    }
  }
  function startRadio() {
    const selected = track;
    onClose();
    void fetchRadio(selected.videoId)
      .then((radio) =>
        usePlayer
          .getState()
          .playTracks(
            [
              selected,
              ...radio.candidates
                .map((c) => c.track)
                .filter((t) => t.videoId !== selected.videoId),
            ],
            0,
            { title: `${selected.title} Radio`, type: 'radio', id: `RDAMVM${selected.videoId}` },
          ),
      )
      .catch(reportDeviceError);
  }
  function goToAlbum() {
    const selected = track;
    onClose();
    const href = albumHref(selected.album?.id ?? null);
    if (href) go(href);
    else
      void albumPageFor(
        selected.videoId,
        selected.album,
        [selected.title, ...selected.artists.map((a) => a.name)].filter(Boolean).join(' '),
      )
        .then(go)
        .catch(reportDeviceError);
  }
  function goToArtist() {
    const selected = track;
    onClose();
    const artist = selected.artists[0],
      href = artistHref(artist?.id ?? null);
    if (href) go(href);
    else if (artist?.name)
      void findArtistPageId(artist.name)
        .then((id) => go(artistHref(id)))
        .catch(reportDeviceError);
  }
  function share() {
    const selected = track;
    const local = isLocal;
    onClose();
    const value = local
      ? `${selected.title} — ${selected.artists.map((a) => a.name).join(', ')}`
      : `https://music.youtube.com/watch?v=${encodeURIComponent(selected.videoId)}`;
    void navigator.clipboard?.writeText(value).catch(reportDeviceError);
  }
</script>

{#snippet separator()}<div
    class="mx-2 my-[5px] border-t-[0.5px] border-t-vibrant-divider"
    role="separator"
  ></div>{/snippet}
{#snippet heading(title: string)}<div
    class="px-2 pt-1.5 pb-1 type-subhead-emphasized text-secondary"
  >
    {title}
  </div>{/snippet}
<div bind:this={container} data-current-player-menu={isCurrent ? '' : undefined}>
  {#key view}
    <div class={viewChanged ? 'animate-fade' : undefined}>
      {#if view !== 'main'}<MenuItem onSelect={() => switchView('main')}
          >{#snippet icon()}<ChevronLeft size={14} />{/snippet}Back</MenuItem
        >{@render separator()}
    {#if view === 'playlists'}
      {@render heading('Add to Playlist')}
      {#if sortedPlaylistOptions.length === 0 && (options.isPending || options.isError || options.data?.length === 0)}<MenuItem
          disabled
          onSelect={() => {}}
          >{options.isPending
            ? 'Loading…'
            : options.isError
              ? 'Couldn’t load your playlists'
              : 'No playlists yet'}</MenuItem
        >{/if}
      {#each sortedPlaylistOptions as option (option.playlistId)}<MenuItem
          disabled={add.isPending}
          onSelect={() =>
            add.mutate(
              { playlistId: option.playlistId, videoId: track.videoId },
              { onSuccess: onClose, onError: (error) => (problem = String(error)) },
            )}
          >{#snippet icon()}{#if pinnedSet.has(playlistPinKey('playlist', option.playlistId))}<ListPin
                size={15}
              />{:else}<ListMusic size={15} />{/if}{/snippet}{option.title}</MenuItem
        >{/each}
    {:else if view === 'sleep-timer'}
      {@render heading(`Sleep Timer${sleepRemaining ? ` · ${sleepRemaining}` : ''}`)}
      {#each SLEEP_TIMER_PRESETS as preset}<MenuItem
          checked={!$sleep.afterTrack && $sleep.minutes === preset && timerActive}
          onSelect={() => done(() => $sleep.start(preset))}>{preset} minutes</MenuItem
        >{/each}
      <MenuItem checked={$sleep.afterTrack} onSelect={() => done($sleep.startAfterTrack)}
        >End of this track</MenuItem
      >
      {#if timerActive}{@render separator()}<MenuItem
          destructive
          onSelect={() => done($sleep.cancel)}>Turn off sleep timer</MenuItem
        >{/if}
    {:else}
      {@render heading('Playback Speed')}
      {#each PLAYBACK_SPEED_CHOICES as speed}<MenuItem
          checked={Math.abs($player.playbackRate - speed) < 0.01}
          onSelect={() => done(() => $player.setPlaybackRate(speed))}
          >{speed === 1 ? '1.0× (Normal)' : `${speed}×`}</MenuItem
        >{/each}
    {/if}
  {:else}
    {#if isCurrent && !isLocal && canUpgrade}<MenuItem
        onSelect={() => {
          requestQualityUpgrade(track.videoId);
          onClose();
          $player.reloadCurrentTrack();
        }}>{#snippet icon()}<Sparkles size={15} />{/snippet}Upgrade Quality</MenuItem
      >{/if}
    {#if isCurrent && !isLocal && canRevert}<MenuItem
        onSelect={() => {
          setOriginalBypassed(track.videoId, true);
          onClose();
          $player.reloadCurrentTrack();
        }}>{#snippet icon()}<Undo2 size={15} />{/snippet}Revert to Original</MenuItem
      >{/if}
    {#if isCurrent && !isLocal}<MenuItem
        disabled={resolvingVersion ||
          !counterpart ||
          $player.status === 'loading' ||
          Boolean($player.switchingVersion)}
        onSelect={() => {
          const replacement = counterpart!;
          onClose();
          void $player.replaceCurrentTrack(replacement).catch(reportDeviceError);
        }}
        >{#snippet icon()}{#if counterpart?.musicVideo ?? !track.musicVideo}<Film
              size={15}
            />{:else}<Music
              size={15}
            />{/if}{/snippet}{#snippet trailing()}{#if resolvingVersion || Boolean($player.switchingVersion)}<span
              aria-label="Finding alternate version"><Spinner size={14} /></span
            >{/if}{/snippet}{!resolvingVersion && !counterpart
          ? track.musicVideo
            ? 'Audio Unavailable'
            : 'Video Unavailable'
          : (counterpart?.musicVideo ?? !track.musicVideo)
            ? 'Switch to Video'
            : 'Switch to Audio'}</MenuItem
      >
      {@render separator()}
    {/if}
    {#if queueIndex !== undefined}
      {#if queueIndex !== $player.index}
        <MenuItem
          onSelect={() => {
            const at = queueIndex;
            done(() => $player.jumpTo(at));
          }}
          >{#snippet icon()}<Play size={15} />{/snippet}Play Now</MenuItem
        >
        {#if queueIndex !== $player.index + 1}
          <MenuItem
            onSelect={() => {
              const at = queueIndex;
              const selected = track;
              done(() => {
                $player.removeAt(at);
                $player.playNext([selected]);
              });
            }}
            >{#snippet icon()}<ListStart size={15} />{/snippet}Play Next</MenuItem
          >
        {/if}
        <MenuItem
          destructive
          onSelect={() => {
            const at = queueIndex;
            done(() => $player.removeAt(at));
          }}
          >{#snippet icon()}<Trash2 size={15} />{/snippet}Remove from Queue</MenuItem
        >
        {@render separator()}
      {/if}
    {:else}
      <MenuItem
        onSelect={() => {
          const selected = track;
          done(() => $player.playNext([selected]));
        }}
        >{#snippet icon()}<ListStart size={15} />{/snippet}Play Next</MenuItem
      >
      <MenuItem
        onSelect={() => {
          const selected = track;
          done(() => $player.addToQueue([selected]));
        }}
        >{#snippet icon()}<ListEnd size={15} />{/snippet}Add to Queue</MenuItem
      >
    {/if}
    {#if !isLocal}<MenuItem onSelect={startRadio}
        >{#snippet icon()}<Radio size={15} />{/snippet}Start Radio</MenuItem
      >{/if}
    {#if signedIn.current && !isLocal}
      {@render separator()}
      <MenuItem
        disabled={status.isPending}
        onSelect={() => {
          setLiked.mutate({ videoId: track.videoId, liked: status.data !== 'LIKE', track });
          onClose();
        }}
        >{#snippet icon()}<Heart
            size={15}
            fill={status.data === 'LIKE' ? 'currentColor' : 'none'}
          />{/snippet}{status.data === 'LIKE' ? 'Unfavorite' : 'Favorite'}</MenuItem
      >
      <MenuItem
        disabled={status.isPending}
        onSelect={() => {
          setDisliked.mutate({
            videoId: track.videoId,
            disliked: status.data !== 'DISLIKE',
            track,
          });
          onClose();
        }}
        >{#snippet icon()}<ThumbsDown
            size={15}
            fill={status.data === 'DISLIKE' ? 'currentColor' : 'none'}
          />{/snippet}{status.data === 'DISLIKE' ? 'Remove dislike' : 'Dislike'}</MenuItem
      >
      <MenuItem onSelect={() => switchView('playlists')}
        >{#snippet icon()}<ListPlus size={15} />{/snippet}{#snippet trailing()}<ChevronRight
            size={14}
          />{/snippet}Add to Playlist</MenuItem
      >
      {#if onRemove}
        <MenuItem destructive disabled={removing} onSelect={async () => {
          removing = true;
          try {
            await onRemove?.(track);
            onClose();
          } catch (error) {
            problem = String(error);
          } finally {
            removing = false;
          }
        }}>{#snippet icon()}<Trash2 size={15} />{/snippet}Remove from Playlist</MenuItem>
      {/if}
    {/if}
    {#if desktop && !track.videoId.startsWith('bclocal:')}<MenuItem
        disabled={downloaded || noDownload}
        onSelect={() => {
          const selected = track;
          done(() => {
            void downloadTrack(selected).catch(reportDeviceError);
          });
        }}
        >{#snippet icon()}<Download size={15} />{/snippet}{downloaded
          ? 'Saved for offline playback'
          : noDownload
            ? 'Downloads disabled by source'
            : 'Download'}</MenuItem
      >{/if}
    {@render separator()}
    {#if !isLocal}<MenuItem onSelect={goToAlbum}
        >{#snippet icon()}<Disc3 size={15} />{/snippet}Go to Album</MenuItem
      >{#if track.artists.length}<MenuItem onSelect={goToArtist}
          >{#snippet icon()}<UserRound size={15} />{/snippet}Go to Artist</MenuItem
        >{/if}{/if}
    {#if desktop && isCurrent}<MenuItem
        onSelect={() => {
          onClose();
          useUi.setState({ automixOverviewOpen: true });
        }}>{#snippet icon()}<Sparkles size={15} />{/snippet}Automix overview</MenuItem
      >{/if}
    <MenuItem onSelect={() => switchView('sleep-timer')}
      >{#snippet icon()}<Moon size={15} />{/snippet}{#snippet trailing()}<span
          class="flex items-center gap-1 text-xs"
          >{sleepRemaining ?? 'Off'}<ChevronRight size={14} /></span
        >{/snippet}Sleep Timer</MenuItem
    >
    <MenuItem onSelect={() => switchView('playback-speed')}
      >{#snippet icon()}<Gauge size={15} />{/snippet}{#snippet trailing()}<span
          class="flex items-center gap-1 text-xs"
          >{$player.playbackRate}×<ChevronRight size={14} /></span
        >{/snippet}Playback Speed</MenuItem
    >
    {@render separator()}
    <MenuItem
      onSelect={() => {
        const selected = track;
        onClose();
        onOpenInfo(selected);
      }}>{#snippet icon()}<Info size={15} />{/snippet}Song Info</MenuItem
    >
    <MenuItem onSelect={share}>{#snippet icon()}<Share2 size={15} />{/snippet}Share</MenuItem>
      {/if}
    </div>
  {/key}
  {#if problem}<p class="px-2 py-1 type-callout text-destructive" role="alert">{problem}</p>{/if}
</div>
