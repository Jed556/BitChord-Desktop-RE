<script lang="ts">
  import { QueryClientProvider } from '@tanstack/svelte-query';
  import { queryClient } from '@/lib/queryClient';
  import HomePage from '@/pages/HomePage.svelte';
  let { explore = false }: { explore?: boolean } = $props();
</script>

<QueryClientProvider client={queryClient}><HomePage {explore} /></QueryClientProvider>
