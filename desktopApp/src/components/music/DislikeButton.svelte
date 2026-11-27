<script lang="ts">
  import { ThumbsDown } from 'lucide-svelte';
  import { useLikeStatus, useSetDisliked, useSignedIn } from '@/data/music/queries';

  let {
    videoId,
    class: className = '',
    size = 18,
  }: {
    videoId: string | null;
    class?: string;
    size?: number;
  } = $props();

  const signedIn = useSignedIn();
  const isLocal = $derived(!videoId || videoId.startsWith('bcsrc:') || videoId.startsWith('bclocal:'));
  const status = useLikeStatus(() => (signedIn.current && !isLocal ? videoId : null));
  const setDisliked = useSetDisliked();
  const disliked = $derived(status.data === 'DISLIKE');
</script>

{#if signedIn.current && !isLocal}
  <button
    class={className}
    aria-label={disliked ? 'Remove dislike' : 'Dislike'}
    title={disliked ? 'Remove dislike' : 'Dislike'}
    aria-pressed={disliked}
    disabled={status.isPending}
    onclick={(event) => {
      event.stopPropagation();
      if (videoId) {
        setDisliked.mutate({ videoId, disliked: !disliked });
      }
    }}
  >
    <ThumbsDown {size} fill={disliked ? 'currentColor' : 'none'} />
  </button>
{/if}
