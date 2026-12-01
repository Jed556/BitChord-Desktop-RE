<script lang="ts">
  import {
    Home,
    Compass,
    Library,
    Search,
    Heart,
    ListMusic,
    Settings,
    Sun,
    Moon,
  } from 'lucide-svelte';
  import { route } from '@/routes';
  import { useUi } from '@/state/ui';
  import { useTheme } from '@/state/theme';
  import { readableStore } from '@/lib/reactivity.svelte';
  import { desktop } from '@/desktop/api';
  import { handleWindowDrag } from '@/desktop/windowDrag';
  import { scrollFade } from '@/desktop/useScrollFade';
  import { useLibraryPlaylists, useSignedIn } from '@/data/music/queries';
  import { useSpotifyPlaylists } from '@/data/spotify/queries';
  import { useI18n } from '@/desktop/i18n';
  import LogoMark from '@/components/icons/LogoMark.svelte';
  import ListPin from '@/components/icons/ListPin.svelte';
  import MusicItemMenu from '@/components/music/MusicItemMenu.svelte';
  import {
    contextMenuPoint,
    spotifyPlaylistItem,
    type MusicMenuState,
  } from '@/components/music/trackMenuContext';
  import { playlistPinKey, sortWithPinned, usePinnedPlaylists } from '@/state/pinnedPlaylists';
  import type { MusicItem } from '@/data/music/types';
  import AccountButton from './AccountButton.svelte';
  const ui = readableStore(useUi),
    theme = readableStore(useTheme),
    pinnedPlaylists = readableStore(usePinnedPlaylists);
  const account = useLibraryPlaylists(),
    signedIn = useSignedIn(),
    spotify = useSpotifyPlaylists(),
    i18n = useI18n();
  const pinnedSet = $derived(new Set($pinnedPlaylists.pinned));
  const accountPlaylists = $derived(
    sortWithPinned(
      account.data?.filter((item) => item.id !== 'LM' && item.id !== 'VLLM') ?? [],
      'playlist',
      (item) => item.id,
      $pinnedPlaylists.pinned,
    ),
  );
  const spotifyPlaylists = $derived(
    sortWithPinned(
      spotify.data ?? [],
      'spotify-playlist',
      (item) => item.id,
      $pinnedPlaylists.pinned,
    ),
  );
  const primary = [
    { to: '/home', label: 'Home', Icon: Home },
    { to: '/explore', label: 'Explore', Icon: Compass },
    { to: '/library', label: 'Library', Icon: Library },
    { to: '/search', label: 'Search', Icon: Search },
  ];
  const libraryKinds = new Set([
    'library',
    'history',
    'downloads',
    'local-music',
    'cached-songs',
    'replay',
  ]);
  const row =
    'group flex h-9 items-center gap-2.5 rounded-nav px-2.5 type-body-reduced text-secondary hover:bg-quinary hover:text-primary aria-[current=page]:bg-nav-selected aria-[current=page]:text-primary';
  const close = () => useUi.getState().setDrawerOpen(false);
  let contextMenu = $state<MusicMenuState | null>(null);
  const likedItem: MusicItem = {
    kind: 'playlist',
    id: 'LM',
    title: 'Liked Music',
    subtitle: '',
    artists: [],
    album: null,
    thumbnail: null,
    wide: false,
    durationSec: null,
    explicit: false,
  };
  function openPlaylistContextMenu(event: MouseEvent, item: MusicItem) {
    event.preventDefault();
    const opener = event.currentTarget as HTMLElement;
    contextMenu = {
      target: { kind: 'item', item },
      point: contextMenuPoint(event, opener),
      opener,
    };
  }
</script>

<nav
  class="absolute inset-y-0 left-0 z-(--z-web-chrome) flex w-(--web-navigation-width) flex-col glass-material max-sm:w-[min(300px,82vw)] max-sm:-translate-x-full max-sm:shadow-glass max-sm:transition-transform max-sm:duration-(--duration-panel) max-sm:ease-panel max-sm:data-[open=true]:translate-none"
  data-open={$ui.drawerOpen}
  aria-label="Main"
>
  <div
    class="desktop-sidebar-brand mt-2 ml-2 flex h-18 items-center px-5"
    role="presentation"
    onmousedown={desktop ? handleWindowDrag : undefined}
  >
    <span class="inline-flex items-center gap-2"
      ><LogoMark size={22} class="text-primary" /><span
        class="type-[700_19px/24px] tracking-[-0.01em]">BitChord</span
      ></span
    >
  </div>
  <div class="shrink-0 pr-3 pl-5">
    <ul>
      {#each primary as item}<li>
          <a
            href={`#${item.to}`}
            class={row}
            aria-current={item.to === '/library'
              ? libraryKinds.has($route.kind)
                ? 'page'
                : undefined
              : $route.path === item.to
                ? 'page'
                : undefined}
            onclick={close}
            ><item.Icon size={17} strokeWidth={1.8} /><span class="min-w-0 truncate"
              >{i18n.u(item.label)}</span
            ></a
          >
        </li>{/each}
    </ul>
    <div class="mt-2 h-px bg-divider"></div>
  </div>
  <div
    class="min-h-0 flex-1 overflow-y-auto pt-2 pr-3 pl-5 [scrollbar-width:none]"
    use:scrollFade={{ enabled: true, showScrollbar: false }}
  >
    <ul>
      <li>
        <a
          href="#/liked"
          class={row}
          aria-current={$route.kind === 'liked' ? 'page' : undefined}
          onclick={close}
          oncontextmenu={(event) => openPlaylistContextMenu(event, likedItem)}
          ><Heart size={17} /><span>{i18n.u('Liked Music')}</span></a
        >
      </li>
      {#if signedIn.current}{#each accountPlaylists as playlist}<li
          >
            <a
              class={row}
              href={`#/playlist/${encodeURIComponent(playlist.id)}`}
              onclick={close}
              oncontextmenu={(event) =>
                openPlaylistContextMenu(event, { ...playlist, kind: 'playlist' })}
              >{#if pinnedSet.has(playlistPinKey('playlist', playlist.id))}<ListPin
                  size={17}
                />{:else}<ListMusic size={17} class="shrink-0" />{/if}<span class="truncate"
                >{playlist.title}</span
              ></a
            >
          </li>{/each}{/if}
    </ul>
    {#if spotifyPlaylists.length}<h2 class="mt-4 px-2 py-1 type-callout-emphasized text-secondary">
        Spotify
      </h2>
      <ul>
        {#each spotifyPlaylists as playlist}<li>
            <a
              class={row}
              href={`#/spotify-playlist/${encodeURIComponent(playlist.id)}`}
              onclick={close}
              oncontextmenu={(event) =>
                openPlaylistContextMenu(event, spotifyPlaylistItem(playlist))}
              >{#if pinnedSet.has(playlistPinKey('spotify-playlist', playlist.id))}<ListPin
                  size={17}
                />{:else}<ListMusic size={17} class="shrink-0" />{/if}<span class="truncate"
                >{playlist.name}</span
              ></a
            >
          </li>{/each}
      </ul>{/if}
  </div>
  <div class="flex flex-col gap-2 pt-3 pr-3 pb-5 pl-5">
    <div class="flex items-center justify-between gap-1 desktop-sidebar-footer">
      <div class="min-w-0 flex-1"><AccountButton /></div>
      <div class="flex flex-none items-center gap-1">
        <button
          class="grid size-7 place-items-center rounded-nav text-secondary hover:bg-quinary hover:text-primary"
          aria-label={$theme.theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          title={$theme.theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          onclick={(event) => useTheme.getState().toggle(event.currentTarget)}
          >{#if $theme.theme === 'dark'}<Sun size={17} strokeWidth={1.9} />{:else}<Moon
              size={17}
              strokeWidth={1.9}
            />{/if}</button
        ><a
          href="#/settings"
          class="grid size-7 place-items-center rounded-nav text-secondary hover:bg-quinary hover:text-primary aria-[current=page]:bg-quinary aria-[current=page]:text-primary"
          aria-label="Settings"
          title="Settings"
          onclick={close}><Settings size={17} strokeWidth={1.9} /></a
        >
      </div>
    </div>
  </div>
</nav>
{#if $ui.drawerOpen}<button
    class="absolute inset-0 z-[calc(var(--z-web-chrome)-1)] hidden bg-scrim max-sm:block"
    onclick={close}
    aria-label="Close navigation"
  ></button>{/if}
<MusicItemMenu menu={contextMenu} allowPin onClose={() => (contextMenu = null)} />
