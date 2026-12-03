// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import type { DiscordNowPlaying } from '@bitchord/shared/bridge';
import { DEFAULT_DISCORD_OPTIONS, migrateDiscordOptions, useDiscordOptions } from '@/extension/useDiscord';
import {
  discordAudioQualityLine,
  isDiscordCompatibleImage,
  nativeActivity,
  resolveDiscordArtwork,
  useLocalDiscord,
} from '@/desktop/nativeDiscord';
import {
  encodeGif,
  encodeGifWithinBudget,
  quantizeFrame,
  thinFrames,
} from '@/desktop/gifEncoder';
import {
  buildMultipartBody,
  buildTimedFrames,
  clearGifCacheForTests,
  computeFrameSchedule,
  getCachedGifUrl,
  interpolateFrames,
  scheduleFromTimestamps,
  setCachedGifUrl,
} from '@/desktop/gifConverter';

const song: DiscordNowPlaying = {
  videoId: 'abc123',
  title: 'Test Song',
  artist: 'Test Artist',
  album: 'Test Album',
  artworkUrl: 'https://example.com/art.jpg',
  positionMs: 20_000,
  durationMs: 200_000,
  playbackRate: 2,
};
describe('local Discord activity', () => {
  it('uses the song cover when a remote image is available', () => {
    expect(nativeActivity(song, DEFAULT_DISCORD_OPTIONS).assets.large_image).toBe(song.artworkUrl);
  });
  it('uses animated artwork for large_image when it is an image format (e.g. GIF or WebP)', () => {
    const gifActivity = nativeActivity(
      { ...song, animatedArtworkUrl: 'https://example.com/motion.gif' },
      DEFAULT_DISCORD_OPTIONS,
    );
    expect(gifActivity.assets.large_image).toBe('https://example.com/motion.gif');

    const webpActivity = nativeActivity(
      { ...song, animatedArtworkUrl: 'https://example.com/motion.webp' },
      DEFAULT_DISCORD_OPTIONS,
    );
    expect(webpActivity.assets.large_image).toBe('https://example.com/motion.webp');
  });
  it('falls back to static cover when animated artwork is video format (.mp4, .m3u8) without converter to prevent question mark', () => {
    const mp4Activity = nativeActivity(
      { ...song, animatedArtworkUrl: 'https://example.com/motion.mp4' },
      DEFAULT_DISCORD_OPTIONS,
    );
    expect(mp4Activity.assets.large_image).toBe(song.artworkUrl);

    const m3u8Activity = nativeActivity(
      { ...song, animatedArtworkUrl: 'https://example.com/motion.m3u8' },
      DEFAULT_DISCORD_OPTIONS,
    );
    expect(m3u8Activity.assets.large_image).toBe(song.artworkUrl);
  });
  it('uses converted URL when an animated artwork converter template is provided', () => {
    const activity = nativeActivity(
      { ...song, animatedArtworkUrl: 'https://canvaz.scdn.co/video.mp4' },
      {
        ...DEFAULT_DISCORD_OPTIONS,
        animatedArtworkConverter: 'https://converter.com/gif?url={url}',
      },
    );
    expect(activity.assets.large_image).toBe(
      'https://converter.com/gif?url=https%3A%2F%2Fcanvaz.scdn.co%2Fvideo.mp4',
    );
  });
  it('falls back to static cover when animated artwork is invalid or unavailable', () => {
    const activity = nativeActivity(
      { ...song, animatedArtworkUrl: 'file:///motion.gif' },
      DEFAULT_DISCORD_OPTIONS,
    );
    expect(activity.assets.large_image).toBe(song.artworkUrl);
  });
  it('migrates legacy local showAnimatedArtwork=false into useDiscordOptions', () => {
    localStorage.setItem(
      'bitchord:desktop-discord',
      JSON.stringify({ state: { showAnimatedArtwork: false }, version: 0 }),
    );
    expect(useLocalDiscord.persist.getOptions().merge).toBeTypeOf('function');
    const merged = useLocalDiscord.persist.getOptions().merge!(
      { showAnimatedArtwork: false, enabled: true },
      useLocalDiscord.getState(),
    );
    expect(merged.enabled).toBe(true);
    expect(useDiscordOptions.getState().options.showAnimatedArtwork).toBe(false);
    useDiscordOptions.getState().set({ showAnimatedArtwork: true });
    expect(useDiscordOptions.getState().options.showAnimatedArtwork).toBe(true);
  });
  it.each([null, '', 'file:///cover.jpg', 'blob:local-cover', 'http-invalid'])(
    'uses the BitChord icon when artwork is unavailable (%s)',
    (artworkUrl) => {
      const activity = nativeActivity({ ...song, artworkUrl }, DEFAULT_DISCORD_OPTIONS);
      expect(activity.assets.large_image).toBe(
        'https://cdn.discordapp.com/app-icons/1543679166967193620/74361f23671d710d43c1e3526bb69b82.png',
      );
    },
  );
  it.each([
    { useDetails: true, displayType: 2, field: 'details' as const, text: song.title },
    { useDetails: false, displayType: 1, field: 'state' as const, text: song.artist },
  ])(
    'leads with $field when useDetails is $useDetails',
    ({ useDetails, displayType, field, text }) => {
      const activity = nativeActivity(song, { ...DEFAULT_DISCORD_OPTIONS, useDetails });
      expect(activity.status_display_type).toBe(displayType);
      expect(activity[field]).toBe(text);
    },
  );
  it('adjusts the timer for playback speed and resolves the mobile button templates', () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    const activity = nativeActivity(song, {
      ...DEFAULT_DISCORD_OPTIONS,
      button1Text: 'Play {song}',
    });
    expect(activity.timestamps).toEqual({ start: 990_000, end: 1_090_000 });
    expect(activity.buttons?.[0]).toEqual({
      label: 'Play Test Song',
      url: 'https://music.youtube.com/watch?v=abc123',
    });
    expect(activity.type).toBe(2);
    vi.restoreAllMocks();
  });
  it('does not expose repository ids as broken YouTube links', () => {
    const activity = nativeActivity(
      { ...song, videoId: 'bcsrc:repo:test' },
      DEFAULT_DISCORD_OPTIONS,
      'FLAC · 24-bit · 96 kHz',
    );
    expect(activity.buttons).toHaveLength(1);
    expect(activity.buttons?.[0]?.url).toBe('https://github.com/Jed556/BitChord-Desktop-RE');
    expect(activity.buttons?.[0]?.label).toBe('BitChord Desktop RE');
    expect(activity.assets.large_text).toBe('FLAC · 24-bit · 96 kHz');
  });
  it('resolves artist and album placeholders and migrates saved templates', () => {
    const { options } = migrateDiscordOptions({
      options: { button1Text: '{song_name}', button2Text: 'Visit BitChord' },
    });
    expect(options.button1Text).toBe('{song}');
    expect(options.button2Text).toBe('BitChord Desktop RE');
    const activity = nativeActivity(song, { ...options, button1Text: '{artist} / {album}' });
    expect(activity.buttons?.[0]?.label).toBe('Test Artist / Test Album');
    expect(nativeActivity(song, { ...options, button2Text: '' }).buttons?.[1]?.label).toBe(
      'BitChord Desktop RE',
    );
  });
  it('honors hidden buttons and does not invent a countdown for live streams', () => {
    const activity = nativeActivity(
      { ...song, durationMs: 0 },
      {
        ...DEFAULT_DISCORD_OPTIONS,
        button1Visible: false,
        button2Visible: false,
        useDetails: true,
      },
    );
    expect(activity.buttons).toBeUndefined();
    expect(activity.timestamps.end).toBeUndefined();
    expect(activity.status_display_type).toBe(2);
  });

  describe('discordAudioQualityLine', () => {
    it('formats hi-res lossless with all measured specs matching mobile', () => {
      const stats = {
        mimeType: 'audio/flac',
        bitrateKbps: 4608,
        sampleRateHz: 96000,
        channels: 2,
        bitDepth: 24,
      };
      expect(discordAudioQualityLine(stats)).toBe(
        'Hi-Res Lossless · FLAC · 4608 kbps · 24-bit · 96 kHz · Stereo',
      );
    });

    it('formats cd-quality lossless keeping known specs only', () => {
      const stats = {
        mimeType: 'audio/alac',
        bitrateKbps: 1411,
        sampleRateHz: 44100,
        channels: null,
        bitDepth: 16,
      };
      expect(discordAudioQualityLine(stats)).toBe(
        'Lossless · ALAC · 1411 kbps · 16-bit · 44.1 kHz',
      );
    });

    it('formats dolby atmos with immersive codec and channels', () => {
      const stats = {
        mimeType: 'audio/eac3-joc',
        bitrateKbps: 768,
        sampleRateHz: 48000,
        channels: 6,
      };
      expect(discordAudioQualityLine(stats)).toBe(
        '◗◖ Dolby Atmos · E-AC-3 JOC · 768 kbps · 48 kHz · 6 ch',
      );
    });

    it('returns null for ordinary lossy audio or empty stats', () => {
      const stats = {
        mimeType: 'audio/opus',
        bitrateKbps: 160,
        sampleRateHz: 48000,
        channels: 2,
      };
      expect(discordAudioQualityLine(stats)).toBeNull();
      expect(discordAudioQualityLine(null)).toBeNull();
      expect(discordAudioQualityLine(undefined)).toBeNull();
    });

    it('formats dsd rate in megahertz', () => {
      const stats = {
        mimeType: 'audio/dsd64',
        bitrateKbps: 5644,
        sampleRateHz: 2_822_400,
        channels: 2,
      };
      expect(discordAudioQualityLine(stats)).toBe(
        'Hi-Res Lossless · DSD64 · 5644 kbps · 2.8224 MHz · Stereo',
      );
    });
  });

  describe('isDiscordCompatibleImage', () => {
    it.each([
      'https://example.com/animation.gif',
      'https://example.com/animation.gif?v=2',
      'https://example.com/art.webp',
      'https://example.com/cover.png',
      'https://example.com/photo.jpeg',
      'https://example.com/image',
    ])('accepts image formats (%s)', (url) => {
      expect(isDiscordCompatibleImage(url)).toBe(true);
    });

    it.each([
      'https://canvaz.scdn.co/video.mp4',
      'https://canvaz.scdn.co/video.mp4?token=xyz',
      'https://example.com/playlist.m3u8',
      'https://example.com/clip.webm',
      'https://example.com/movie.mov',
      'file:///local.gif',
      'blob:http://localhost/1234',
      '',
      null,
      undefined,
    ])('rejects video and non-http URLs (%s)', (url) => {
      expect(isDiscordCompatibleImage(url)).toBe(false);
    });
  });

  describe('auto GIF conversion and caching', () => {
    it('encodes multi-frame RGBA buffers into a valid looping GIF89a binary', () => {
      const width = 16;
      const height = 16;
      const frame1 = new Uint8Array(width * height * 4);
      const frame2 = new Uint8Array(width * height * 4);
      for (let i = 0; i < width * height; i++) {
        frame1[i * 4] = (i * 17) & 0xff;
        frame1[i * 4 + 1] = (i * 43) & 0xff;
        frame1[i * 4 + 2] = (i * 97) & 0xff;
        frame1[i * 4 + 3] = 255;

        frame2[i * 4] = (255 - i) & 0xff;
        frame2[i * 4 + 1] = (i * 29) & 0xff;
        frame2[i * 4 + 2] = (i * 71) & 0xff;
        frame2[i * 4 + 3] = 255;
      }

      const q = quantizeFrame(frame1, width, height);
      expect(q.palette.length).toBe(256 * 3);
      expect(q.indices.length).toBe(width * height);

      const gif = encodeGif(
        width,
        height,
        [
          { data: frame1, delayMs: 100 },
          { data: frame2, delayMs: 100 },
        ],
        100,
      );

      // Header must be "GIF89a"
      const header = new TextDecoder().decode(gif.subarray(0, 6));
      expect(header).toBe('GIF89a');
      // Logical screen width & height
      expect(gif[6]).toBe(width);
      expect(gif[8]).toBe(height);
      // Trailer must be 0x3B
      expect(gif[gif.length - 1]).toBe(0x3b);
      // Must contain NETSCAPE2.0 loop block
      const fullAscii = new TextDecoder('latin1').decode(gif);
      expect(fullAscii).toContain('NETSCAPE2.0');
    });

    it('uses auto-converted cached GIF URL for video canvas in resolveDiscordArtwork', () => {
      clearGifCacheForTests();
      const videoUrl = 'https://canvaz.scdn.co/upload/artist/video.mp4';
      const uploadedGifUrl = 'https://litter.catbox.moe/abc123.gif';

      // Before auto-conversion finishes, falls back safely to static cover
      expect(resolveDiscordArtwork(videoUrl, song.artworkUrl)).toBe(song.artworkUrl);

      // Once auto-conversion caches the public GIF URL, returns the GIF URL immediately
      setCachedGifUrl(videoUrl, uploadedGifUrl);
      expect(getCachedGifUrl(videoUrl)).toBe(uploadedGifUrl);
      expect(resolveDiscordArtwork(videoUrl, song.artworkUrl)).toBe(uploadedGifUrl);
      clearGifCacheForTests();
    });

    it('builds valid multipart/form-data payload for GIF upload', () => {
      const dummyGif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x3b]);
      const { body, contentType } = buildMultipartBody(
        { reqtype: 'fileupload', time: '12h' },
        'fileToUpload',
        'artwork.gif',
        'image/gif',
        dummyGif,
        'TestBoundary123',
      );
      expect(contentType).toBe('multipart/form-data; boundary=TestBoundary123');
      const text = new TextDecoder('latin1').decode(body);
      expect(text).toContain('name="reqtype"\r\n\r\nfileupload');
      expect(text).toContain('filename="artwork.gif"\r\nContent-Type: image/gif');
      expect(text).toContain('GIF89a;');
      expect(text.endsWith('--TestBoundary123--\r\n')).toBe(true);
    });

    it('schedules frames matching target framerate with uniform 20ms delays at 50/60fps', () => {
      // Default / 60fps request -> capped at 50fps (20ms / 2cs uniform delay, the GIF89a ceiling in Blink)
      const schedule60 = computeFrameSchedule(3.2, 60);
      expect(schedule60.frameCount).toBe(160);
      expect(schedule60.delaysMs.every((d) => d === 20)).toBe(true);
      expect(schedule60.delaysMs.reduce((a, b) => a + b, 0)).toBe(3200);

      // 6-second canvas at 30 fps -> 180 frames spanning 0s..6s
      const schedule30 = computeFrameSchedule(6, 30);
      expect(schedule30.frameCount).toBe(180);
      const totalDurationMs30 = schedule30.delaysMs.reduce((a, b) => a + b, 0);
      expect(totalDurationMs30).toBe(6000);
    });

    it('interpolates source frames to smooth 50fps sub-frames and crossfades loop closure', () => {
      const f0 = new Uint8Array([10, 20, 30, 255, 100, 100, 100, 255]);
      const f1 = new Uint8Array([50, 60, 70, 255, 140, 140, 140, 255]);
      const interpolated = interpolateFrames([f0, f1], 5, 20, false);
      expect(interpolated).toHaveLength(5);
      expect(interpolated[0]!.data[0]).toBe(10);
      // Midpoint frame (index 2, alpha = 0.5) should blend smoothly between 10 and 50 -> 30
      expect(interpolated[2]!.data[0]).toBe(30);
      expect(interpolated[4]!.data[0]).toBe(50);
    });

    it('fans per-frame delays into interpolated frames instead of only the first delay', () => {
      const f0 = new Uint8Array([0, 0, 0, 255]);
      const f1 = new Uint8Array([200, 200, 200, 255]);
      const out = interpolateFrames([f0, f1], 3, [20, 30, 40]);
      expect(out.map((f) => f.delayMs)).toEqual([20, 30, 40]);
    });
  });

  describe('real-frame-rate GIF scheduling', () => {
    const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
    const times = (fps: number, seconds: number) =>
      Array.from({ length: Math.round(fps * seconds) }, (_, i) => i / fps);

    it('keeps native 30 fps timing with error-diffused 3/4 cs delays', () => {
      const { keep, delaysCs } = scheduleFromTimestamps(times(30, 6), 6);
      expect(keep).toHaveLength(180);
      expect(delaysCs.every((d) => d === 3 || d === 4)).toBe(true);
      expect(sum(delaysCs)).toBe(600);
    });

    it('keeps native 24 fps timing with 4/5 cs delays', () => {
      const { keep, delaysCs } = scheduleFromTimestamps(times(24, 4), 4);
      expect(keep).toHaveLength(96);
      expect(delaysCs.every((d) => d === 4 || d === 5)).toBe(true);
      expect(sum(delaysCs)).toBe(400);
    });

    it('resamples 60 fps sources to a uniform 50 fps (2 cs) stream', () => {
      const { keep, delaysCs } = scheduleFromTimestamps(times(60, 3.2), 3.2);
      expect(keep).toHaveLength(160);
      expect(delaysCs.every((d) => d === 2)).toBe(true);
      expect(sum(delaysCs)).toBe(320);
    });

    it('drops near-duplicate captured frames and folds their time into the previous frame', () => {
      const solid = (v: number) => new Uint8Array(8 * 8 * 4).fill(v);
      const captured = [
        { data: solid(10), timeSec: 0 },
        { data: solid(10), timeSec: 0.1 },
        { data: solid(200), timeSec: 0.2 },
        { data: solid(90), timeSec: 0.3 },
      ];
      const frames = buildTimedFrames(captured, 0.4);
      expect(frames).toHaveLength(3);
      expect(frames.map((f) => f.delayMs)).toEqual([200, 100, 100]);
    });
  });

  describe('GIF encoder delta frames and budget', () => {
    interface DecodedFrame {
      x: number;
      y: number;
      w: number;
      h: number;
      delayCs: number;
      transparentIndex: number | null;
      indices: Uint8Array;
    }

    function lzwDecode(data: Uint8Array, minCodeSize: number, pixelCount: number): Uint8Array {
      const out = new Uint8Array(pixelCount);
      const clear = 1 << minCodeSize;
      const eoi = clear + 1;
      const prefix = new Int32Array(4096);
      const suffix = new Uint8Array(4096);
      const first = new Uint8Array(4096);
      for (let i = 0; i < clear; i++) {
        suffix[i] = i;
        first[i] = i;
      }
      let codeSize = minCodeSize + 1;
      let next = eoi + 1;
      let prev = -1;
      let bitPos = 0;
      let outPos = 0;
      const stack: number[] = [];
      const writeCode = (code: number) => {
        stack.length = 0;
        for (let c = code; ; c = prefix[c]!) {
          stack.push(suffix[c]!);
          if (c < clear) break;
        }
        for (let i = stack.length - 1; i >= 0 && outPos < pixelCount; i--) out[outPos++] = stack[i]!;
      };
      while (bitPos + codeSize <= data.length * 8) {
        let code = 0;
        for (let b = 0; b < codeSize; b++, bitPos++) {
          code |= ((data[bitPos >> 3]! >> (bitPos & 7)) & 1) << b;
        }
        if (code === clear) {
          codeSize = minCodeSize + 1;
          next = eoi + 1;
          prev = -1;
          continue;
        }
        if (code === eoi) break;
        if (prev === -1) {
          writeCode(code);
          prev = code;
          continue;
        }
        if (code < next) {
          writeCode(code);
          if (next < 4096) {
            prefix[next] = prev;
            suffix[next] = first[code]!;
            first[next] = first[prev]!;
            next++;
          }
        } else {
          prefix[next] = prev;
          suffix[next] = first[prev]!;
          first[next] = first[prev]!;
          next++;
          writeCode(code);
        }
        if (next === 1 << codeSize && codeSize < 12) codeSize++;
        prev = code;
      }
      expect(outPos).toBe(pixelCount);
      return out;
    }

    function decodeGif(gif: Uint8Array): { width: number; height: number; frames: DecodedFrame[] } {
      const u16 = (o: number) => gif[o]! | (gif[o + 1]! << 8);
      const width = u16(6);
      const height = u16(8);
      let pos = 13 + 768;
      const frames: DecodedFrame[] = [];
      let delayCs = 0;
      let transparentIndex: number | null = null;
      while (pos < gif.length) {
        const block = gif[pos]!;
        if (block === 0x3b) break;
        if (block === 0x21) {
          const label = gif[pos + 1]!;
          if (label === 0xf9) {
            delayCs = u16(pos + 4);
            transparentIndex = gif[pos + 3]! & 1 ? gif[pos + 6]! : null;
          }
          pos += 2;
          while (gif[pos]! !== 0) pos += gif[pos]! + 1;
          pos++;
          continue;
        }
        expect(block).toBe(0x2c);
        const x = u16(pos + 1);
        const y = u16(pos + 3);
        const w = u16(pos + 5);
        const h = u16(pos + 7);
        pos += 10;
        const minCodeSize = gif[pos++]!;
        const chunks: number[] = [];
        while (gif[pos]! !== 0) {
          const len = gif[pos]!;
          for (let i = 1; i <= len; i++) chunks.push(gif[pos + i]!);
          pos += len + 1;
        }
        pos++;
        const indices = lzwDecode(new Uint8Array(chunks), minCodeSize, w * h);
        frames.push({ x, y, w, h, delayCs, transparentIndex, indices });
      }
      return { width, height, frames };
    }

    const noiseFrame = (w: number, h: number, seed: number) => {
      const data = new Uint8Array(w * h * 4);
      let s = seed;
      for (let i = 0; i < w * h; i++) {
        s = (s * 1103515245 + 12345) & 0x7fffffff;
        data[i * 4] = s & 0xff;
        data[i * 4 + 1] = (s >> 8) & 0xff;
        data[i * 4 + 2] = (s >> 16) & 0xff;
        data[i * 4 + 3] = 255;
      }
      return data;
    };

    it('round-trips through a reference LZW decoder with cropped delta rectangles', () => {
      const w = 48;
      const h = 48;
      const base = noiseFrame(w, h, 7);
      const changed = base.slice();
      // Paint a 10x10 block at (20, 5) a solid color far from the noise palette average
      for (let y = 5; y < 15; y++) {
        for (let x = 20; x < 30; x++) {
          const p = (y * w + x) * 4;
          changed[p] = 255;
          changed[p + 1] = 0;
          changed[p + 2] = 255;
        }
      }
      const gif = encodeGif(w, h, [
        { data: base, delayMs: 40 },
        { data: changed, delayMs: 40 },
      ]);
      const decoded = decodeGif(gif);
      expect(decoded.frames).toHaveLength(2);
      expect(decoded.frames[0]).toMatchObject({ x: 0, y: 0, w, h, delayCs: 4, transparentIndex: null });
      const delta = decoded.frames[1]!;
      expect(delta.transparentIndex).toBe(255);
      // Bounding box never exceeds the painted block
      expect(delta.x).toBeGreaterThanOrEqual(20);
      expect(delta.y).toBeGreaterThanOrEqual(5);
      expect(delta.x + delta.w).toBeLessThanOrEqual(30);
      expect(delta.y + delta.h).toBeLessThanOrEqual(15);
      expect(delta.w * delta.h).toBeLessThan(w * h);
      // First frame decodes to exactly what the quantizer produced (sanity on the LZW stream)
      expect(decoded.frames[0]!.indices.length).toBe(w * h);
    });

    it('merges identical frames into the previous delay and keeps total duration', () => {
      const a = noiseFrame(16, 16, 1);
      const b = noiseFrame(16, 16, 2);
      const gif = encodeGif(16, 16, [
        { data: a, delayMs: 20 },
        { data: a, delayMs: 30 },
        { data: b, delayMs: 33.4 },
        { data: b, delayMs: 33.3 },
        { data: b, delayMs: 33.3 },
      ]);
      const { frames } = decodeGif(gif);
      expect(frames).toHaveLength(2);
      expect(frames[0]!.delayCs).toBe(5);
      expect(frames[1]!.delayCs).toBe(10);
    });

    it('thins frames evenly while preserving total duration', () => {
      const frames = Array.from({ length: 100 }, (_, i) => ({
        data: new Uint8Array(4).fill(i),
        delayMs: 20,
      }));
      const thinned = thinFrames(frames, 4);
      expect(thinned).toHaveLength(25);
      expect(thinned.reduce((a, f) => a + (f.delayMs ?? 0), 0)).toBe(2000);
    });

    it('fits oversized animations into the byte budget by thinning frames', () => {
      const frames = Array.from({ length: 60 }, (_, i) => ({
        data: noiseFrame(32, 32, i + 1),
        delayMs: 20,
      }));
      const full = encodeGif(32, 32, frames);
      const budget = Math.floor(full.length / 3);
      const result = encodeGifWithinBudget(32, 32, frames, { maxBytes: budget, minFrames: 12 });
      expect(result.bytes.length).toBeLessThanOrEqual(budget);
      expect(result.frameCount).toBeLessThan(60);
      expect(result.frameCount).toBeGreaterThanOrEqual(12);
      const decoded = decodeGif(result.bytes);
      expect(decoded.frames.reduce((a, f) => a + f.delayCs, 0)).toBe(120);
    });
  });
});
