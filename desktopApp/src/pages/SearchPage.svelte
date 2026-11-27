<script lang="ts">
  import { Search } from 'lucide-svelte';
  import { useSearch, useSuggestions } from '@/data/music/queries';
  import { navigate } from '@/routes';
  import Shelves from '@/components/music/Shelves.svelte';
  import QueryState from '@/components/common/QueryState.svelte';
  import type { Shelf } from '@/data/music/types';
  let { query = '' }: { query?: string } = $props();
  let input = $state('');
  $effect(() => {
    input = query;
  });
  const results = useSearch(() => query),
    suggestions = useSuggestions(() => input);
  const shelves = $derived.by(() => {
    if (!results.data) return [];
    const data = results.data;
    return [
      ['Top Results', data.top],
      ['Songs', data.songs],
      ['Albums', data.albums],
      ['Artists', data.artists],
      ['Playlists', data.playlists],
      ['Videos', data.videos],
    ]
      .filter(([, items]) => (items as unknown[]).length)
      .map(([title, items]) => ({
        title,
        items,
        layout: 'square',
        strapline: null,
        seeAll: null,
      })) as Shelf[];
  });
  function submit(value = input) {
    navigate(`/search?q=${encodeURIComponent(value.trim())}`);
  }
</script>

<div class="page-heading"><h1>Search</h1></div>
<form
  class="search-field"
  role="search"
  onsubmit={(event) => {
    event.preventDefault();
    submit();
  }}
>
  <Search size={21} /><input
    aria-label="Search songs, albums, artists"
    type="search"
    placeholder="Songs, albums, artists"
    bind:value={input}
  /><button class="primary" type="submit">Search</button>
</form>
{#if input.trim() && input !== query && suggestions.data?.queries.length}<div class="suggestions">
    {#each suggestions.data.queries as suggestion}<button onclick={() => submit(suggestion.text)}
        >{suggestion.text}</button
      >{/each}
  </div>{/if}
{#if query}<QueryState
    pending={results.isLoading}
    error={results.error}
    empty={!!results.data && !shelves.length}
    retry={() => results.refetch()}
  />{#key query}<Shelves {shelves} />{/key}{:else}<div class="empty-state">
    <h2>Find your next song</h2>
    <p>Search YouTube Music for songs, artists, albums, and playlists.</p>
  </div>{/if}
