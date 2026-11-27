<script lang="ts">
  import { QueryClientProvider } from '@tanstack/svelte-query';
  import { queryClient } from '@/lib/queryClient';
  import CanvasHookProbe from './CanvasHookProbe.svelte';

  let title = $state<string | null>('Song');
  let artist = $state<string | null>('Artist');
  let album = $state<string | null>('Album');
  let videoId = $state<string | null>('vid-1');
  let durationSec = $state<number | null>(200);
  let spotifyEnabled = $state(true);

  export function setTrack(next: {
    title?: string | null;
    artist?: string | null;
    album?: string | null;
    videoId?: string | null;
    durationSec?: number | null;
    spotifyEnabled?: boolean;
  }) {
    if ('title' in next) title = next.title ?? null;
    if ('artist' in next) artist = next.artist ?? null;
    if ('album' in next) album = next.album ?? null;
    if ('videoId' in next) videoId = next.videoId ?? null;
    if ('durationSec' in next) durationSec = next.durationSec ?? null;
    if ('spotifyEnabled' in next) spotifyEnabled = Boolean(next.spotifyEnabled);
  }
</script>

<QueryClientProvider client={queryClient}>
  <CanvasHookProbe {title} {artist} {album} {videoId} {durationSec} {spotifyEnabled} />
</QueryClientProvider>
