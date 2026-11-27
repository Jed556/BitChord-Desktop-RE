import { computed, effect, read, state, type Value } from '@/lib/reactivity.svelte';
import { artworkAtPixels } from './artwork';
import { LruCache } from './lruCache';

export interface ArtworkColor {
  /** The background colour behind the page ("joe colour", report §3). */
  background: string;
  /** Whether text on it should be light (a dark colour) or dark. */
  dark: boolean;
}

type ColorEntry = { promise: Promise<ArtworkColor>; value?: ArtworkColor };
const cache = new LruCache<string, ColorEntry>(64);

export function clearArtworkColorCache(): void {
  cache.clear();
}

/**
 * The artwork's average colour, drawn from a tiny copy of it on a canvas.
 * YouTube's image hosts send `Access-Control-Allow-Origin: *`, so the canvas
 * stays readable without the extension.
 */
async function measure(url: string): Promise<ArtworkColor> {
  const image = new Image();
  image.crossOrigin = 'anonymous';
  image.referrerPolicy = 'no-referrer';
  image.decoding = 'async';
  // 60px: a size YouTube's pages request, so the CDN has it cached (lib/artwork.ts).
  image.src = artworkAtPixels(url, 60);
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 8;
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  context.drawImage(image, 0, 0, 8, 8);
  const { data } = context.getImageData(0, 0, 8, 8);
  let r = 0;
  let g = 0;
  let b = 0;
  for (let i = 0; i < data.length; i += 4) {
    r += data[i]!;
    g += data[i + 1]!;
    b += data[i + 2]!;
  }
  const n = data.length / 4;
  [r, g, b] = [r / n, g / n, b / n];
  // Apple darkens the colour behind its dark layout; keep text legible.
  const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  const dark = luminance < 0.6;
  const k = dark ? Math.min(1, 0.55 / Math.max(luminance, 0.05)) * 0.6 : 1;
  const scale = (v: number) => Math.round(dark ? Math.min(v * k, 90) : v);
  return { background: `rgb(${scale(r)}, ${scale(g)}, ${scale(b)})`, dark };
}

export function useArtworkColor(input: Value<string | null | undefined>) {
  const color = state<ArtworkColor | null>(null);
  effect(() => {
    const url = read(input);
    let entry = url ? cache.get(url) : undefined;
    color.current = entry?.value ?? null;
    if (!url) return;
    let active = true;
    if (!entry) {
      const created: ColorEntry = { promise: measure(url) };
      entry = created;
      cache.set(url, created);
      void created.promise.then(
        (value) => (created.value = value),
        () => {
          if (cache.peek(url) === created) cache.delete(url);
        },
      );
    }
    void entry.promise
      .then((value) => {
        if (active) color.current = value;
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  });
  return computed(() => color.current);
}
