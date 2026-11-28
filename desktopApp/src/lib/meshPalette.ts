import { artworkAtPixels } from './artwork';
import { LruCache } from './lruCache';

export type Rgb = [number, number, number];

/** The mesh is the artwork averaged into a GRID × GRID square of means. */
export const GRID = 4;

const cache = new LruCache<string, Promise<Rgb[]>>(32);

export function clearMeshPaletteCache(): void {
  cache.clear();
}

/**
 * Pushes a cell's colour toward something white text stands on: a little more
 * saturated, and no brighter than a mid-dark tone. Dark cells stay as they are,
 * so a mostly black sleeve still makes a mostly black backdrop.
 */
function shape([r, g, b]: Rgb): Rgb {
  const gray = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const saturated = [r, g, b].map((v) => gray + (v - gray) * 1.3) as Rgb;
  const luminance = gray / 255;
  const k = luminance > 0.38 ? 0.38 / luminance : 1;
  return saturated.map((v) => Math.round(Math.min(255, Math.max(0, v * k)))) as Rgb;
}

/**
 * The artwork's colours, roughly where and in the proportions they are on the
 * sleeve, as GRID² cells read row by row (the approach of the desktop's
 * ArtworkMeshBackdrop.kt; no quantiser, so nine-tenths black stays black).
 * YouTube's image hosts send `Access-Control-Allow-Origin: *`, so the canvas
 * stays readable without the extension.
 */
async function measure(url: string): Promise<Rgb[]> {
  const image = new Image();
  image.crossOrigin = 'anonymous';
  image.referrerPolicy = 'no-referrer';
  image.decoding = 'async';
  // 60px: a size YouTube's pages request, so the CDN has it cached (lib/artwork.ts).
  image.src = artworkAtPixels(url, 60);
  await image.decode();
  const side = GRID * 3;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = side;
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  context.drawImage(image, 0, 0, side, side);
  const { data } = context.getImageData(0, 0, side, side);
  const cells: Rgb[] = [];
  for (let row = 0; row < GRID; row++) {
    for (let col = 0; col < GRID; col++) {
      const sum: Rgb = [0, 0, 0];
      for (let y = row * 3; y < row * 3 + 3; y++) {
        for (let x = col * 3; x < col * 3 + 3; x++) {
          const i = (y * side + x) * 4;
          sum[0] += data[i]!;
          sum[1] += data[i + 1]!;
          sum[2] += data[i + 2]!;
        }
      }
      cells.push(shape(sum.map((v) => v / 9) as Rgb));
    }
  }
  return cells;
}

export function meshPalette(url: string): Promise<Rgb[]> {
  const known = cache.get(url);
  if (known) return known;
  const request = measure(url);
  cache.set(url, request);
  void request.catch(() => {
    if (cache.peek(url) === request) cache.delete(url);
  });
  return request;
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h / 6, s, l];
}

function hslToRgb(h: number, s: number, l: number): Rgb {
  if (s === 0) {
    const v = Math.round(l * 255);
    return [v, v, v];
  }
  const hue2rgb = (p: number, q: number, t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    Math.round(hue2rgb(p, q, h + 1 / 3) * 255),
    Math.round(hue2rgb(p, q, h) * 255),
    Math.round(hue2rgb(p, q, h - 1 / 3) * 255),
  ];
}

/** Pale artwork-derived tint matching mobile's ArtworkPalette.playerTint. */
export async function playerTint(url: string): Promise<string> {
  const cells = await meshPalette(url);
  let wr = 0;
  let wg = 0;
  let wb = 0;
  let total = 0;
  for (const [r, g, b] of cells) {
    const chroma = (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
    if (chroma < 0.08) continue;
    wr += r * chroma;
    wg += g * chroma;
    wb += b * chroma;
    total += chroma;
  }
  if (total <= 0) return '#ffffff';
  const [h, s] = rgbToHsl(wr / total / 255, wg / total / 255, wb / total / 255);
  const clampedS = Math.max(0.18, Math.min(0.4, s));
  const [rr, gg, bb] = hslToRgb(h, clampedS, 0.88);
  return `rgb(${rr} ${gg} ${bb})`;
}
