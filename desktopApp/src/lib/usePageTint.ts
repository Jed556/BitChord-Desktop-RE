import { effect, read, type Value } from '@/lib/reactivity.svelte';
import type { ArtworkColor } from './artworkColor';

/**
 * Tints the whole scrolling page with the artwork's colour while a detail
 * page is open, as Apple's album and playlist pages do (report §3,
 * `has-theme-override`). The text colours that sit on it are switched in
 * tokens.css by `data-tint`.
 */
export function usePageTint(input: Value<ArtworkColor | null>) {
  effect(() => {
    const color = read(input);
    const page = document.getElementById('scrollable-page');
    if (!page || !color) return;
    const root = document.documentElement;
    const tint = color.dark ? 'dark' : 'light';
    page.style.setProperty('--page-tint', color.background);
    page.dataset.tint = tint;
    root.style.setProperty('--page-tint', color.background);
    root.dataset.pageTint = tint;
    return () => {
      page.style.removeProperty('--page-tint');
      delete page.dataset.tint;
      root.style.removeProperty('--page-tint');
      delete root.dataset.pageTint;
    };
  });
}
