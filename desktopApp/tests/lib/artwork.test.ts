import { afterEach, describe, expect, it, vi } from 'vitest';
import { artworkAtPixels, originalArtwork, sizedArtwork } from '@/lib/artwork';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('artwork sizing helpers', () => {
  it('preserves full-screen sizing when maxPx is omitted', () => {
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    const yt = 'https://lh3.googleusercontent.com/abc=w60-h60-l90-rj';
    expect(sizedArtwork(yt, 540, 1)).toBe(
      'https://lh3.googleusercontent.com/abc=w544-h544-l90-rj',
    );
    expect(originalArtwork(yt)).toBe(
      'https://lh3.googleusercontent.com/abc=w1200-h1200-l90-rj',
    );

    vi.stubGlobal('window', { devicePixelRatio: 2 });
    expect(sizedArtwork(yt, 540, 1)).toBe(
      'https://lh3.googleusercontent.com/abc=w1200-h1200-l90-rj',
    );
  });

  it('clamps googleusercontent square artwork to valid CDN sizes when maxPx is set', () => {
    vi.stubGlobal('window', { devicePixelRatio: 2 });
    const yt = 'https://lh3.googleusercontent.com/abc=w1200-h1200-l90-rj';
    expect(sizedArtwork(yt, 40, 1, 120)).toBe(artworkAtPixels(yt, 120));
    expect(sizedArtwork(yt, 180, 1, 226)).toBe(artworkAtPixels(yt, 226));
    expect(sizedArtwork(yt, 226, 3 / 4, 320)).toBe(artworkAtPixels(yt, 226));

    // Wide hero banners keep their original aspect ratio / URL.
    const wideHero = 'https://lh3.googleusercontent.com/hero=w1440-h600-p-l90-rj';
    expect(sizedArtwork(wideHero, 226, 3 / 4, 320)).toBe(wideHero);
  });

  it('downsizes ytimg, Spotify, and Apple Music URLs when maxPx is set', () => {
    vi.stubGlobal('window', { devicePixelRatio: 2 });
    expect(sizedArtwork('https://i.ytimg.com/vi/abc/maxresdefault.jpg', 220, 16 / 9, 320)).toBe(
      'https://i.ytimg.com/vi/abc/mqdefault.jpg',
    );
    expect(sizedArtwork('https://i.ytimg.com/vi/abc/hqdefault.jpg', 220, 16 / 9, 320)).toBe(
      'https://i.ytimg.com/vi/abc/mqdefault.jpg',
    );
    expect(sizedArtwork('https://i.scdn.co/image/ab67616d0000b273deadbeef', 40, 1, 120)).toBe(
      'https://i.scdn.co/image/ab67616d00004851deadbeef',
    );
    expect(sizedArtwork('https://i.scdn.co/image/ab67616d0000b273deadbeef', 180, 1, 226)).toBe(
      'https://i.scdn.co/image/ab67616d00001e02deadbeef',
    );
    expect(
      sizedArtwork(
        'https://is1-ssl.mzstatic.com/image/thumb/Music126/v4/aa/bb/1200x1200bb.jpg',
        180,
        1,
        226,
      ),
    ).toBe('https://is1-ssl.mzstatic.com/image/thumb/Music126/v4/aa/bb/226x226bb.jpg');
    expect(
      sizedArtwork(
        'https://is1-ssl.mzstatic.com/image/thumb/Features126/v4/aa/bb/1200x800bb.jpg',
        180,
        1,
        300,
      ),
    ).toBe('https://is1-ssl.mzstatic.com/image/thumb/Features126/v4/aa/bb/300x200bb.jpg');
  });
});
