import { computed, effect, state } from '@/lib/reactivity.svelte';

/** Shared by lyric lines and their loading/instrumental placeholders. */
export const LYRIC_FONT = "'BitChord SF Pro Display', 'DM Sans', system-ui, sans-serif";

/**
 * Both weights (400 and 700), fetched once. am-lyrics and the current lyric strip measure lines
 * and render text with SF Pro Display; with font-display: block, the first render
 * was out in the fallback and then jumped when the font arrived. A slow network
 * falls back to whatever the browser picked after 1.5s so the lyrics still show.
 */
let lyricFont: Promise<void> | null = null;
let lyricFontLoaded = false;

export function loadLyricFont(): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts?.load) return Promise.resolve();
  lyricFont ??= Promise.race([
    Promise.all([
      document.fonts.load(`700 28px ${LYRIC_FONT}`),
      document.fonts.load(`400 28px ${LYRIC_FONT}`),
    ]),
    new Promise((resolve) => setTimeout(resolve, 1500)),
  ])
    .catch(() => undefined)
    .then(() => {
      lyricFontLoaded = true;
    });
  return lyricFont;
}

export function useLyricFont() {
  const ready = state(lyricFontLoaded);
  effect(() => {
    let active = true;
    void loadLyricFont().then(() => {
      if (active) ready.current = true;
    });
    return () => {
      active = false;
    };
  });
  return computed(() => ready.current);
}
