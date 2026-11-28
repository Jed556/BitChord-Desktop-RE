<script lang="ts">
  import { QueryClientProvider } from '@tanstack/svelte-query';
  import { queryClient } from '@/lib/queryClient';
  import PlayerBar from '@/shell/PlayerBar.svelte';
  import SidePanel from '@/shell/SidePanel.svelte';
  import FullScreenPlayer from '@/shell/FullScreenPlayer.svelte';
  import { useUi } from '@/state/ui';
  import { readableStore } from '@/lib/reactivity.svelte';

  const ui = readableStore(useUi);
</script>

<QueryClientProvider client={queryClient}>
  <PlayerBar />
  <SidePanel />
  {#if $ui.fullScreen}
    <FullScreenPlayer />
  {/if}
</QueryClientProvider>
