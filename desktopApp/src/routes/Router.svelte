<script lang="ts">
  import { route } from './index';
  import HomePage from '@/pages/HomePage.svelte';
  import SearchPage from '@/pages/SearchPage.svelte';
  import BrowsePage from '@/pages/BrowsePage.svelte';
  import LibraryPage from '@/pages/LibraryPage.svelte';
  import LibrarySpotifyPage from '@/pages/LibrarySpotifyPage.svelte';
  import SettingsPage from '@/pages/SettingsPage.svelte';
  import AccountsPage from '@/pages/AccountsPage.svelte';
  import DevicePage from '@/pages/DevicePage.svelte';
  import SourcesPage from '@/pages/SourcesPage.svelte';
  import SpotifyPage from '@/pages/SpotifyPage.svelte';
  import EqualizerPage from '@/pages/EqualizerPage.svelte';
  import DiscordSettingsPage from '@/pages/DiscordSettingsPage.svelte';
  import ListenTogetherPage from '@/pages/ListenTogetherPage.svelte';
  import PlaylistPage from '@/pages/PlaylistPage.svelte';
  import MoodsPage from '@/pages/MoodsPage.svelte';
</script>

{#key $route.kind === 'library' ? `${$route.kind}:${$route.id}` : $route.kind}
  {#if ['home', 'explore', 'new'].includes($route.kind)}<HomePage
      explore={$route.kind !== 'home'}
    />
  {:else if $route.kind === 'moods'}<MoodsPage />
  {:else if $route.kind === 'search'}<SearchPage query={$route.query.get('q') ?? ''} />
  {:else if $route.kind === 'playlist' || $route.kind === 'liked'}<PlaylistPage
      id={$route.kind === 'liked' ? 'LM' : $route.id}
    />
  {:else if $route.kind === 'library'}
    {#if !$route.id}<LibraryPage />
    {:else if $route.id === 'spotify'}<LibrarySpotifyPage />
    {:else}<BrowsePage kind={$route.kind} id={$route.id} params={$route.query.get('params')} />{/if}
  {:else if ['album', 'artist', 'browse'].includes($route.kind)}<BrowsePage
      kind={$route.kind}
      id={$route.id}
      params={$route.query.get('params')}
    />
  {:else if $route.kind === 'settings'}
    {#if $route.id === 'accounts'}<AccountsPage />
    {:else if $route.id === 'sources'}<SourcesPage />
    {:else if $route.id === 'equalizer'}<EqualizerPage />
    {:else if $route.id === 'discord'}<DiscordSettingsPage />
    {:else if $route.id === 'listen-together'}<ListenTogetherPage />
    {:else}<SettingsPage />{/if}
  {:else if $route.kind === 'discord'}<DiscordSettingsPage />
  {:else if $route.kind === 'equalizer'}<EqualizerPage />
  {:else if $route.kind === 'invite'}<ListenTogetherPage />
  {:else if $route.kind === 'accounts'}<AccountsPage />
  {:else if ['history', 'downloads', 'local-music', 'cached-songs', 'replay'].includes($route.kind)}<DevicePage
      kind={$route.kind}
    />
  {:else if $route.kind === 'sources'}<SourcesPage />
  {:else if $route.kind === 'spotify-playlist'}<SpotifyPage id={$route.id} />
  {:else}<div class="empty-state">
      <h1>Page not found</h1>
      <a href="#/home">Go home</a>
    </div>{/if}
{/key}
