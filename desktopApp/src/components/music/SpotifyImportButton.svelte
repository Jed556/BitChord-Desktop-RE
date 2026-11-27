<script lang="ts">
  import ListPlus from 'lucide-svelte/icons/list-plus';
  import { useMutation } from '@/lib/query';
  import { createPlaylist } from '@/data/music/api';
  import { useSignedIn } from '@/data/music/queries';
  import { navigate } from '@/routes';
  let { title, videoIds, ready }: { title: string; videoIds: string[]; ready: boolean } = $props();
  let confirming = $state(false);
  const signedIn = useSignedIn(),
    create = useMutation(() => ({
      mutationFn: () => createPlaylist(title, videoIds, 'Imported from Spotify with BitChord'),
      onSuccess: (playlistId: string) =>
        navigate(`/playlist/${encodeURIComponent(`VL${playlistId}`)}`),
    }));
  const label = $derived(
    !ready
      ? 'Import to YouTube Music (matching…)'
      : create.isPending
        ? 'Importing…'
        : create.isError
          ? 'Import failed. Try again'
          : confirming
            ? `Make a private playlist of ${videoIds.length} songs?`
            : 'Import to YouTube Music',
  );
</script>

{#if signedIn.current}<button
    class={confirming
      ? 'inline-flex h-9 min-w-[150px] items-center justify-center gap-1.5 rounded-[24px] bg-pill-bg px-3 type-title-3-emphasized text-pill disabled:opacity-40 enabled:hover:opacity-90'
      : 'grid size-9 place-items-center rounded-full border-[0.75px] border-quaternary bg-quinary text-primary disabled:opacity-40 enabled:hover:bg-quaternary'}
    aria-label={label}
    title={label}
    disabled={!ready || !videoIds.length || create.isPending}
    onclick={() => {
      if (confirming) {
        confirming = false;
        create.mutate();
      } else confirming = true;
    }}
    onblur={() => (confirming = false)}
    ><ListPlus size={18} strokeWidth={2.2} />{#if confirming}<span>Make Playlist</span>{/if}</button
  >{/if}
