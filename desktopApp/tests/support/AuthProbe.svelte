<script lang="ts">
  import { useSpotifyAuth } from '@/extension/useSpotifyAuth';
  const auth = useSpotifyAuth();
</script>

<output
  >{auth.current.state === 'ready'
    ? auth.current.auth.signedIn
      ? auth.current.auth.user?.name
      : 'Signed out'
    : auth.current.state}</output
>
