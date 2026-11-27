<script lang="ts">
  import { QueryClientProvider } from '@tanstack/svelte-query';
  import { queryClient } from '@/lib/queryClient';
  import AccountButton from '@/shell/AccountButton.svelte';
</script>

<QueryClientProvider client={queryClient}><AccountButton /></QueryClientProvider>
