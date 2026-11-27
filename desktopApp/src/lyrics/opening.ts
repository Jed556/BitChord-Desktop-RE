type OpeningLyrics = HTMLElement & {
  currentTime: number;
  lineMotion: 'staggered' | 'uniform' | 'instant';
  updateComplete?: Promise<unknown>;
};

/** Position a newly mounted renderer before enabling its playback cascade. */
export function mountLyricsAt(host: HTMLElement, lyrics: OpeningLyrics, time: number) {
  const motion = lyrics.lineMotion;
  lyrics.lineMotion = 'instant';
  lyrics.currentTime = Math.max(0, time);
  host.appendChild(lyrics);
  let disposed = false;

  const ready = (async () => {
    // TTML parsing schedules another Lit update from updated(). Wait for that
    // render too, so its first scroll cannot animate from the start of the song.
    while ((await lyrics.updateComplete) === false) {
      if (disposed) return;
    }
    if (!disposed) lyrics.lineMotion = motion;
  })();

  return {
    ready,
    dispose() {
      disposed = true;
    },
  };
}
