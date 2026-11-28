<script lang="ts">
  import '@uimaxbai/am-lyrics/am-lyrics.js';
  import { useLyrics } from './useLyrics';
  import { useTranslatedLyrics } from '@/desktop/translatedLyrics';
  import { useLyricFont, LYRIC_FONT } from './font';
  import { getAudio, getPlayhead, usePlayer } from '@/state/player';
  import { preferences } from '@/desktop/preferences';
  import { readableStore } from '@/lib/reactivity.svelte';
  import { useDocumentVisible } from '@/lib/documentVisibility.svelte';
  import { LyricClock } from './clock';
  import QueryState from '@/components/common/QueryState.svelte';
  const query = useLyrics(),
    translated = useTranslatedLyrics(() => query.data?.ttml),
    font = useLyricFont();
  const docVisible = useDocumentVisible();
  const player = readableStore(usePlayer);
  let host: HTMLDivElement;
  type LyricElement = HTMLElement & {
    ttml?: string;
    currentTime: number;
    interpolate: boolean;
    fontFamily?: string;
  };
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
    const visible = docVisible.current;
    const lyrics = element,
      audio = getAudio();
    if (!visible || !lyrics || !audio) {
      if (lyrics) lyrics.interpolate = false;
      return;
    }
    const clock = new LyricClock((getPlayhead()?.sec ?? 0) * 1000);
    let frame = 0,
      timer: ReturnType<typeof setTimeout> | null = null,
      discontinuity = 0;
    const clearLoop = () => {
      if (frame) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };
    const tick = (now: number) => {
      frame = 0;
      const playhead = getPlayhead();
      const position = Math.trunc((playhead?.sec ?? 0) * 1000);
      if (!playhead || playhead.paused) {
        lyrics.interpolate = false;
        clock.hold(position, now);
        lyrics.currentTime = Math.max(0, position - preferences().lyricsOffsetMs);
        return;
      }
      const current = clock.frame(now, position, now, discontinuity);
      lyrics.currentTime = Math.max(0, current - preferences().lyricsOffsetMs);
      timer = setTimeout(() => {
        timer = null;
        frame = requestAnimationFrame(tick);
      }, 32);
    };
    const hold = () => {
      clearLoop();
      lyrics.interpolate = false;
      const position = Math.trunc((getPlayhead()?.sec ?? audio.currentTime) * 1000);
      clock.hold(position, performance.now());
      lyrics.currentTime = Math.max(0, position - preferences().lyricsOffsetMs);
    };
    const resume = () => {
      clearLoop();
      lyrics.interpolate = true;
      clock.restart();
      frame = requestAnimationFrame(tick);
    };
    const seek = () => {
      discontinuity++;
      if (audio.paused) hold();
    };
    audio.addEventListener('seeking', seek);
    audio.addEventListener('seeked', seek);
    audio.addEventListener('pause', hold);
    audio.addEventListener('play', resume);
    if (audio.paused && !$player.mixing) hold();
    else resume();
    return () => {
      clearLoop();
      audio.removeEventListener('seeking', seek);
      audio.removeEventListener('seeked', seek);
      audio.removeEventListener('pause', hold);
      audio.removeEventListener('play', resume);
    };
  });
</script>

<QueryState pending={query.isLoading} error={query.error} retry={() => query.refetch()} />
{#if !query.isLoading && !query.data}<div class="empty-state">
    <h3>{$player.nowPlaying ? 'No lyrics found' : 'Play a song to see its lyrics'}</h3>
  </div>{/if}
<div class="lyrics-host" bind:this={host}></div>
