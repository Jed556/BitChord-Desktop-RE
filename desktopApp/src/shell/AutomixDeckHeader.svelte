<script lang="ts">
  import Artwork from '@/components/music/Artwork.svelte';
  import { formatDuration } from '@/components/music/links';
  import type { AutomixOverviewDeck } from '@/playback/automix/engine/autodj';
  let {
    deck,
    artwork,
    incoming = false,
  }: { deck: AutomixOverviewDeck; artwork: string | null; incoming?: boolean } = $props();
</script>

<section class="deck-header" aria-label={incoming ? 'Incoming song' : 'Outgoing song'}>
  <div class="cover"><Artwork url={artwork} title="" size={92} maxPixels={226} radius={6} eager /></div>
  <div class="song">
    <h3 title={deck.title}>{deck.title || (incoming ? 'Upcoming song' : 'Current song')}</h3>
    <p title={deck.artist}>
      {deck.artist || (deck.analyzing ? 'Waiting for analysis' : 'Artist unavailable')}
    </p>
  </div>
  <div class="metadata">
    <p>{deck.bpm ? `${Math.round(deck.bpm)} bpm` : '— bpm'}</p>
    <div class="key-duration">
      {#if deck.key}<span class="key" class:major={deck.key.endsWith('B')}>{deck.key}</span>{/if}
      <span>{deck.durationSec ? formatDuration(deck.durationSec) : '—:—'}</span>
    </div>
  </div>
</section>

<style>
  .deck-header {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 0 14px;
    min-width: 0;
  }
  .cover {
    width: 46px;
    flex: 0 0 46px;
  }
  .song {
    flex: 1;
    min-width: 0;
  }
  h3,
  p {
    margin: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  h3 {
    font-size: 15px;
    line-height: 21px;
    font-weight: 600;
    letter-spacing: -0.025em;
  }
  .song p {
    color: #ffffff8c;
    font-size: 13px;
    line-height: 19px;
  }
  .metadata {
    flex-shrink: 0;
    text-align: right;
    font-size: 12px;
    line-height: 19px;
    font-variant-numeric: tabular-nums;
  }
  .key-duration {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 7px;
    color: #ffffff8c;
  }
  .key {
    padding: 0 4px;
    border-radius: 4px;
    background: #c1b4f8;
    color: #181522;
    font-size: 10px;
    line-height: 15px;
    font-weight: 600;
  }
  .key.major {
    background: #f0a7df;
  }
  @media (max-width: 420px) {
    .deck-header {
      gap: 9px;
      padding: 0 12px;
    }
    .cover {
      width: 40px;
      flex-basis: 40px;
    }
    h3 {
      font-size: 13px;
    }
    .song p {
      font-size: 11px;
    }
    .metadata {
      font-size: 11px;
    }
  }
</style>
