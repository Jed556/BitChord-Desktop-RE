<script lang="ts">
  import { QueryClientProvider } from '@tanstack/svelte-query';
  import { queryClient } from '@/lib/queryClient';
  import Lcd from '@/shell/Lcd.svelte';
  import DesktopNowPlaying from '@/desktop/DesktopNowPlaying.svelte';
</script>

<QueryClientProvider client={queryClient}>
  <Lcd />
  <DesktopNowPlaying />
</QueryClientProvider>
