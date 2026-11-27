<script lang="ts">
  import { Heart } from 'lucide-svelte';
  import Transport from '@/components/icons/Transport.svelte';
  import { useLikeStatus, useSetLiked, useSignedIn } from '@/data/music/queries';

  let {
    videoId,
    class: className = '',
    size = 18,
    shape = 'heart',
  }: {
    videoId: string | null;
    class?: string;
    size?: number;
    shape?: 'star' | 'heart';
  } = $props();

  const signedIn = useSignedIn();
  const isLocal = $derived(!videoId || videoId.startsWith('bcsrc:') || videoId.startsWith('bclocal:'));
  const status = useLikeStatus(() => (signedIn.current && !isLocal ? videoId : null));
  const setLiked = useSetLiked();
  const liked = $derived(status.data === 'LIKE');
</script>

{#if signedIn.current && !isLocal}
  <button
    class={className}
    aria-label={liked ? 'Unfavorite' : 'Favorite'}
    title={liked ? 'Unfavorite' : 'Favorite'}
    aria-pressed={liked}
    disabled={status.isPending}
    onclick={(event) => {
      event.stopPropagation();
      if (videoId) {
        setLiked.mutate({ videoId, liked: !liked });
      }
    }}
  >
    {#if shape === 'heart'}
      <Heart {size} fill={liked ? 'currentColor' : 'none'} />
    {:else if liked}
      <Transport name="StarFilledIcon" {size} />
    {:else}
      <Transport name="StarIcon" {size} />
    {/if}
  </button>
{/if}
