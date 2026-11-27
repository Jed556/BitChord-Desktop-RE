<script lang="ts">
  import { QueryClientProvider } from '@tanstack/svelte-query';
  import { queryClient } from '@/lib/queryClient';
  import SuggestionProbe from './SuggestionProbe.svelte';
  let query = $state('');
  export function setQuery(value: string) {
    query = value;
  }
</script>

<QueryClientProvider client={queryClient}><SuggestionProbe {query} /></QueryClientProvider>
