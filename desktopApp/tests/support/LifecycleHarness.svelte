<script lang="ts">
  import { QueryClientProvider } from '@tanstack/svelte-query';
  import { queryClient } from '@/lib/queryClient';
  import AuthProbe from './AuthProbe.svelte';
  import PermissionProbe from './PermissionProbe.svelte';
  let { mode }: { mode: 'auth' | 'permissions' } = $props();
  let origins = $state(['first']);
  export function setOrigins(next: string[]) {
    origins = next;
  }
</script>

<QueryClientProvider client={queryClient}
  >{#if mode === 'auth'}<AuthProbe />{:else}<PermissionProbe {origins} />{/if}</QueryClientProvider
>
