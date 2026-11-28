<script lang="ts">
  import { untrack } from 'svelte';
  import { Search } from 'lucide-svelte';
  import { useSearch, useSuggestions } from '@/data/music/queries';
  import { navigate } from '@/routes';
  import Shelves from '@/components/music/Shelves.svelte';
  import QueryState from '@/components/common/QueryState.svelte';
  import type { Shelf } from '@/data/music/types';
  let { query = '' }: { query?: string } = $props();
  let input = $state('');
  let liveQuery = $state('');
  let renderedSuggestions = $state<{ text: string }[]>([]);
  $effect(() => {
    input = query;
    liveQuery = query.trim();
  });
  $effect(() => {
    const trimmed = input.trim();
    if (!trimmed) {
      liveQuery = '';
      return;
    }
    if (trimmed === untrack(() => liveQuery)) return;
    const timer = setTimeout(() => {
      liveQuery = trimmed;
    }, 300);
    return () => clearTimeout(timer);
  });
  const results = useSearch(() => liveQuery),
    suggestions = useSuggestions(() => input);
  $effect(() => {
    const list = suggestions.data?.queries;
    if (list?.length) renderedSuggestions = list;
  });
  const showSuggestions = $derived(
    input.trim().length > 0 && input.trim() !== query.trim() && !!suggestions.data?.queries.length,
  );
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
    const trimmed = value.trim();
    input = trimmed;
    liveQuery = trimmed;
    navigate(`/search${trimmed ? `?q=${encodeURIComponent(trimmed)}` : ''}`);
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
  />
</form>
<div class="suggestions-reveal" data-open={showSuggestions} aria-hidden={!showSuggestions}>
  <div class="suggestions-mask">
    <div class="suggestions">
      {#each renderedSuggestions as suggestion (suggestion.text)}<button
          type="button"
          tabindex={showSuggestions ? 0 : -1}
          onclick={() => submit(suggestion.text)}>{suggestion.text}</button
        >{/each}
    </div>
  </div>
</div>
{#if liveQuery}<QueryState
    pending={results.isLoading}
    error={results.error}
    empty={!!results.data && !shelves.length}
    retry={() => results.refetch()}
  /><Shelves {shelves} />{:else}<div class="empty-state">
    <h2>Find your next song</h2>
    <p>Search YouTube Music for songs, artists, albums, and playlists.</p>
  </div>{/if}
