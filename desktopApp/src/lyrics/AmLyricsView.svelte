<script lang="ts">
  import '@uimaxbai/am-lyrics/am-lyrics.js';
  import { useLyrics } from './useLyrics';
  import { useTranslatedLyrics } from '@/desktop/translatedLyrics';
  import { useLyricFont, LYRIC_FONT } from './font';
  import { getAudio, getPlayhead, usePlayer } from '@/state/player';
  import { preferences } from '@/desktop/preferences';
  import { readableStore } from '@/lib/reactivity.svelte';
  import { LyricClock } from './clock';
  import QueryState from '@/components/common/QueryState.svelte';
  const query = useLyrics(),
    translated = useTranslatedLyrics(() => query.data?.ttml),
    font = useLyricFont();
  const player = readableStore(usePlayer);
  let host: HTMLDivElement;
  type LyricElement = HTMLElement & { ttml?: string; currentTime: number; fontFamily?: string };
  let element = $state.raw<LyricElement | null>(null);
  $effect(() => {
    const ttml = translated.ttml;
    if (!host || !ttml || !font.current) return;
    const lyrics = document.createElement('am-lyrics') as LyricElement;
    lyrics.ttml = ttml;
    lyrics.style.cssText = `display:block;height:100%;font-family:${LYRIC_FONT}`;
    const seek = (event: Event) => {
      const timestamp = (event as CustomEvent<{ timestamp: number }>).detail?.timestamp;
      if (typeof timestamp === 'number')
        usePlayer.getState().seek(Math.max(0, timestamp + preferences().lyricsOffsetMs) / 1000);
    };
    lyrics.addEventListener('line-click', seek);
    host.append(lyrics);
    element = lyrics;
    return () => {
      lyrics.removeEventListener('line-click', seek);
      lyrics.remove();
      element = null;
    };
  });
  $effect(() => {
    $player.deck;
    const lyrics = element,
      audio = getAudio();
    if (!lyrics || !audio) return;
    const clock = new LyricClock((getPlayhead()?.sec ?? 0) * 1000);
    let frame = 0,
      discontinuity = 0;
    const seek = () => {
      discontinuity++;
    };
    audio.addEventListener('seeking', seek);
    const tick = (now: number) => {
      const playhead = getPlayhead();
      const position = Math.trunc((playhead?.sec ?? 0) * 1000);
      if (!playhead || playhead.paused) clock.hold(position, now);
      const current = clock.frame(now, position, now, discontinuity);
      lyrics.currentTime = Math.max(0, current - preferences().lyricsOffsetMs);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      audio.removeEventListener('seeking', seek);
    };
  });
</script>

<QueryState pending={query.isLoading} error={query.error} retry={() => query.refetch()} />
{#if !query.isLoading && !query.data}<div class="empty-state">
    <h3>{$player.nowPlaying ? 'No lyrics found' : 'Play a song to see its lyrics'}</h3>
  </div>{/if}
<div class="lyrics-host" bind:this={host}></div>
