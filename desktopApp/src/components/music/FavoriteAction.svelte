<script lang="ts">
  import { Heart, ThumbsDown } from 'lucide-svelte';
  import { useLikeStatus, useSetDisliked, useSetLiked, useSignedIn } from '@/data/music/queries';
  let {
    videoId,
    dislike = false,
    class: className = '',
  }: { videoId: string | null; dislike?: boolean; class?: string } = $props();
  const signedIn = useSignedIn();
  const local = $derived(
    !videoId || videoId.startsWith('bcsrc:') || videoId.startsWith('bclocal:'),
  );
  const status = useLikeStatus(() => (signedIn.current && !local ? videoId : null));
  const liked = useSetLiked(),
    disliked = useSetDisliked();
  const active = $derived(status.data === (dislike ? 'DISLIKE' : 'LIKE'));
  const label = $derived(
    dislike ? (active ? 'Remove dislike' : 'Dislike') : active ? 'Unfavorite' : 'Favorite',
  );
</script>

{#if signedIn.current && !local}<button
    class={className}
    aria-label={label}
    title={label}
    aria-pressed={active}
    disabled={status.isPending}
    onclick={(event) => {
      event.stopPropagation();
      if (videoId) {
        if (dislike) disliked.mutate({ videoId, disliked: !active });
        else liked.mutate({ videoId, liked: !active });
      }
    }}
    >{#if dislike}<ThumbsDown size={18} fill={active ? 'currentColor' : 'none'} />{:else}<Heart
        size={18}
        fill={active ? 'currentColor' : 'none'}
      />{/if}</button
  >{/if}
