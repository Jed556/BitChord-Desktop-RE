<script lang="ts">
  import type { ArtistRef } from '@/data/music/types';
  import { artistHref } from './links';
  let { artists }: { artists: ArtistRef[] } = $props();
</script>

{#each artists as artist, i (`${artist.name}-${i}`)}{@const href = artistHref(artist.id)}<span
    >{#if i > 0},
    {/if}{#if href}<a
        href={`#${href}`}
        class="text-inherit hover:underline group-data-current/row:text-primary">{artist.name}</a
      >{:else}{artist.name}{/if}</span
  >{/each}
