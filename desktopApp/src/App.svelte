<script lang="ts">
  import { QueryClientProvider } from '@tanstack/svelte-query';
  import { queryClient } from '@/lib/queryClient';
  import AppShell from '@/shell/AppShell.svelte';
</script>

<QueryClientProvider client={queryClient}>
  <AppShell />
</QueryClientProvider>
