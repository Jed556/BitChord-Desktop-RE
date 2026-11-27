<script lang="ts">
  import { useTrackCanvas, useSpotifyCanvas } from '@/data/canvas/useCanvas';

  let {
    title,
    artist,
    album = null,
    videoId = null,
    durationSec = null,
    spotifyEnabled = true,
  }: {
    title: string | null;
    artist: string | null;
    album?: string | null;
    videoId?: string | null;
    durationSec?: number | null;
    spotifyEnabled?: boolean;
  } = $props();

  const cover = useTrackCanvas(
    () => title,
    () => artist,
    () => album,
    () => videoId,
    () => durationSec,
  );
  const spotify = useSpotifyCanvas(
    () => title,
    () => artist,
    () => album,
    () => videoId,
    () => durationSec,
    { enabled: () => spotifyEnabled },
  );
</script>

<output data-cover={cover.current ? `${cover.current.source}:${cover.current.url}` : ''}
  >{cover.current ? `${cover.current.source}:${cover.current.url}` : 'none'}</output
>
<output data-spotify={spotify.current ? `${spotify.current.source}:${spotify.current.url}` : ''}
  >{spotify.current ? `${spotify.current.source}:${spotify.current.url}` : 'none'}</output
>
