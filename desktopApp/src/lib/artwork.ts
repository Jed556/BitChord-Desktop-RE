/**
 * The square sizes YouTube Music's own pages request. googleusercontent
 * resizes on demand, and answers bursts of uncached sizes with 429 (measured:
 * 68 of 73 artwork requests on Home refused when each asked for its exact
 * displayed size). Snapping to these keeps requests on cached variants.
 */
const SQUARE_SIZES = [60, 120, 226, 544, 1200];

const RESIZABLE = /googleusercontent\.com|ggpht\.com/;

function pickSquareSize(needed: number, maxPx?: number): number {
  if (maxPx !== undefined) {
    const allowed = SQUARE_SIZES.filter((s) => s <= maxPx);
    const pool = allowed.length ? allowed : [SQUARE_SIZES[0]!];
    const clamped = Math.min(needed, maxPx);
    return pool.find((s) => s >= clamped) ?? pool[pool.length - 1]!;
  }
  return SQUARE_SIZES.find((s) => s >= needed) ?? SQUARE_SIZES[SQUARE_SIZES.length - 1]!;
}

/**
 * Asks YouTube's image CDN for a size close to what's displayed (prompt §3):
 * the smallest standard size at least as large as the rendered pixels.
 * When `maxPx` is provided (browsing shelves/lists), clamps square artwork and
 * downsizes fixed CDN variants (YouTube video thumbs, Spotify, Apple Music) to
 * avoid retaining oversized decoded bitmaps in memory.
 */
export function sizedArtwork(url: string, cssPx: number, aspect = 1, maxPx?: number): string {
  const dpr = Math.min(typeof window === 'undefined' ? 2 : window.devicePixelRatio || 1, 3);
  const needed = cssPx * dpr;
  if (RESIZABLE.test(url)) {
    if (Math.abs(aspect - 1) <= 0.01) {
      return artworkAtPixels(url, pickSquareSize(needed, maxPx));
    }
    if (maxPx !== undefined && /=w(\d+)-h\1(?:-|$)/.test(url)) {
      return artworkAtPixels(url, pickSquareSize(needed, maxPx));
    }
    return url;
  }
  if (maxPx !== undefined) {
    if (url.includes('ytimg.com/vi/') && maxPx <= 320) {
      return url.replace(/\/(?:maxresdefault|sddefault|hqdefault)\.jpg/i, '/mqdefault.jpg');
    }
    if (url.includes('i.scdn.co/image/ab67616d0000b273')) {
      if (maxPx <= 120) return url.replace('ab67616d0000b273', 'ab67616d00004851');
      if (maxPx <= 300) return url.replace('ab67616d0000b273', 'ab67616d00001e02');
    }
    if (url.includes('mzstatic.com/image/thumb/')) {
      return url.replace(
        /\/(\d+)x(\d+)([a-z]+)\.(jpg|jpeg|png|webp)(\?.*)?$/i,
        (match, wStr: string, hStr: string, mode: string, ext: string, query = '') => {
          const w = Number(wStr);
          const h = Number(hStr);
          const peak = Math.max(w, h);
          if (!peak || peak <= maxPx) return match;
          const scale = maxPx / peak;
          return `/${Math.max(1, Math.round(w * scale))}x${Math.max(1, Math.round(h * scale))}${mode}.${ext}${query}`;
        },
      );
    }
  }
  return url;
}

/** A square artwork at an exact pixel size (Media Session, canvases). */
export function artworkAtPixels(url: string, px: number): string {
  if (!RESIZABLE.test(url)) return url;
  return `${url.replace(/=[^/=]*$/, '')}=w${px}-h${px}-l90-rj`;
}

/**
 * Returns the highest resolution / original size for player artwork right away,
 * avoiding lower-resolution intermediate fetches that cause flickering or
 * quality jumps when expanding to full-screen.
 */
export function originalArtwork(url: string | null | undefined): string {
  if (!url) return '';
  if (RESIZABLE.test(url)) {
    return artworkAtPixels(url, 1200);
  }
  if (url.includes('ytimg.com/vi/')) {
    return url.replace(/\/(?:hqdefault|mqdefault|sddefault|default)\.jpg/i, '/maxresdefault.jpg');
  }
  return url;
}
