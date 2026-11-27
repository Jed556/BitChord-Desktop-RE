<script lang="ts">
  import type { Track } from '@/data/music/types';
  import { artistCredits, creditSegments } from '@/lib/artistCredits';
  import { artistHref } from '@/components/music/links';
  import { artistPageFor } from './nowPlayingLinks';
  import PageLink from './PageLink.svelte';
  import { pageLink } from './pageLink';

  let {
    videoId,
    line,
    artists = [],
    class: className = pageLink,
    onNavigate,
  }: {
    videoId: string;
    line: string;
    artists?: Track['artists'];
    class?: string;
    onNavigate?: (to: string) => void | Promise<void>;
  } = $props();

  const segments = $derived(creditSegments(line, artistCredits(line, artists)));
</script>

{#each segments as segment, i (`${segment.text}-${i}`)}
  {#if segment.credit}
    <PageLink
      class={className}
      {onNavigate}
      href={artistHref(segment.credit.id)}
      resolve={() => artistPageFor(videoId, segment.credit!)}
    >
      {segment.text}
    </PageLink>
  {:else}
    {segment.text}
  {/if}
{/each}
