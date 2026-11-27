<script lang="ts">
  import { untrack } from 'svelte';
  import { useTopPicks } from '@/data/music/topPicks';
  import type { Shelf } from '@/data/music/types';
  let { shelves: initialShelves }: { shelves: Shelf[] } = $props();
  let shelves = $state(untrack(() => initialShelves));
  const picks = useTopPicks(() => shelves);
  export function setShelves(next: Shelf[]) {
    shelves = next;
  }
</script>

<output>{picks.loading ? 'loading' : 'ready'}:{picks.data?.length ?? 0}</output>
