import { effect, state } from '@/lib/reactivity.svelte';
import { createStore as create } from 'zustand/vanilla';
import { persist } from 'zustand/middleware';
import type { DiscordNowPlaying, DiscordPresenceOptions } from '@bitchord/shared/bridge';
import { DEFAULT_DISCORD_OPTIONS, useDiscordOptions } from '@/extension/useDiscord';
import { getAudio, usePlayer } from '@/state/player';
import { desktop, invoke } from './api';
import { convertVideoToGifUrl, getCachedGifUrl } from './gifConverter';
import { canvasForTrack, getCachedCanvas, trackCanvasCacheKey } from '@/data/canvas/repository';

// Public icon for BitChord's registered Discord application.
const DISCORD_APP_ICON =
  'https://cdn.discordapp.com/app-icons/1543679166967193620/74361f23671d710d43c1e3526bb69b82.png';

export interface LocalDiscordUser {
  id: string;
  username: string;
  name: string;
  avatarUrl: string | null;
}

interface LocalStatus {
  connected: boolean;
  problem: string | null;
  user: LocalDiscordUser | null;
}
export const useLocalDiscord = create<
  LocalStatus & {
    enabled: boolean;
    showQuality: boolean;
    setEnabled: (enabled: boolean) => void;
    setQuality: (showQuality: boolean) => void;
  }
>()(
  persist(
    (set) => ({
      connected: false,
      problem: null,
      user: null,
      enabled: false,
      showQuality: true,
      setEnabled: (enabled) => set({ enabled }),
      setQuality: (showQuality) => set({ showQuality }),
    }),
    {
      name: 'bitchord:desktop-discord',
      partialize: ({ enabled, showQuality }) => ({
        enabled,
        showQuality,
      }),
      merge: (persistedState, currentState) => {
        if (persistedState && typeof persistedState === 'object') {
          const legacy = persistedState as { showAnimatedArtwork?: unknown } & Partial<LocalStatus>;
          if (
            legacy.showAnimatedArtwork === false &&
            useDiscordOptions.getState().options.showAnimatedArtwork !== false
          ) {
            useDiscordOptions.getState().set({ showAnimatedArtwork: false });
          }
          const { showAnimatedArtwork: _dropped, ...rest } = legacy;
          return { ...currentState, ...rest };
        }
        return currentState;
      },
    },
  ),
);

/**
 * The audio quality line shown on BitChord's Discord Rich Presence card,
 * matching mobile's DiscordAudioQuality.kt and NerdStats.
 *
 * Only premium formats (Dolby Atmos, Hi-Res Lossless, Lossless) earn a line.
 */
export function discordAudioQualityLine(
  stream?: {
    codec?: string | null;
    mimeType?: string | null;
    bitrateKbps?: number | null;
    sampleRateHz?: number | null;
    channels?: number | null;
    bitDepth?: number | null;
  } | null,
): string | null {
  if (!stream) return null;

  const rawCodec = (stream.codec ?? stream.mimeType ?? '').toLowerCase();
  if (!rawCodec) return null;

  const isDolbyAtmos = /eac3-joc|eac3|atmos|joc/i.test(rawCodec);
  const isDsd = /dsd/i.test(rawCodec);
  const isLossless = /flac|alac|raw|pcm|wav|aiff/i.test(rawCodec) || isDsd;

  let quality: string;
  if (isDolbyAtmos) {
    quality = '◗◖ Dolby Atmos';
  } else if (isLossless) {
    const isHiRes = (stream.bitDepth ?? 0) > 16 || (stream.sampleRateHz ?? 0) > 48_000 || isDsd;
    quality = isHiRes ? 'Hi-Res Lossless' : 'Lossless';
  } else {
    return null;
  }

  let codecLabel: string | null = null;
  if (/eac3-joc|atmos.*joc/i.test(rawCodec)) codecLabel = 'E-AC-3 JOC';
  else if (/eac3|ec-?3/i.test(rawCodec)) codecLabel = 'E-AC-3';
  else if (/flac/i.test(rawCodec)) codecLabel = 'FLAC';
  else if (/alac/i.test(rawCodec)) codecLabel = 'ALAC';
  else if (/raw|pcm|wav/i.test(rawCodec)) codecLabel = 'PCM';
  else if (/dsd\d+/i.test(rawCodec)) codecLabel = rawCodec.replace(/^audio\//i, '').toUpperCase();
  else if (/dsd/i.test(rawCodec)) codecLabel = 'DSD';
  else if (rawCodec.includes('/')) codecLabel = rawCodec.split('/').pop()!.toUpperCase();
  else codecLabel = rawCodec.toUpperCase();

  const parts: string[] = [quality];
  if (codecLabel) parts.push(codecLabel);

  if (stream.bitrateKbps && stream.bitrateKbps > 0) {
    parts.push(`${stream.bitrateKbps} kbps`);
  }

  if (stream.bitDepth && stream.bitDepth > 0) {
    parts.push(`${stream.bitDepth}-bit`);
  }

  if (stream.sampleRateHz && stream.sampleRateHz > 0) {
    if (stream.sampleRateHz >= 1_000_000) {
      const mhz = (stream.sampleRateHz / 1_000_000).toString();
      parts.push(`${mhz} MHz`);
    } else {
      const khz = (stream.sampleRateHz / 1000).toFixed(1).replace(/\.0$/, '');
      parts.push(`${khz} kHz`);
    }
  }

  if (stream.channels && stream.channels > 0) {
    if (stream.channels === 1) parts.push('Mono');
    else if (stream.channels === 2) parts.push('Stereo');
    else parts.push(`${stream.channels} ch`);
  }

  return parts.join(' · ').slice(0, 128).trimEnd();
}

/**
 * Discord Rich Presence large_image renders in an <img> tag in Discord's desktop/web client
 * and is fetched via Discord's media proxy (media.discordapp.net).
 * Discord accepts animated GIF and WebP image formats, but rejects raw video (.mp4, .m3u8, .webm),
 * which results in Discord displaying a broken / missing question mark icon.
 */
export function isDiscordCompatibleImage(url: string | null | undefined): boolean {
  if (!url || !/^https?:\/\//i.test(url)) return false;
  try {
    const pathname = new URL(url).pathname.toLowerCase();
    return !/\.(mp4|m3u8|webm|mov|m4v|ts|mkv)$/i.test(pathname);
  } catch {
    return false;
  }
}

/**
 * Synchronously resolves an animated artwork URL if it is already a Discord-compatible
 * image (GIF/WebP), already cached as a converted GIF, or convertible via a URL template.
 */
export function getSyncDiscordAnimatedUrl(
  canvasUrl: string | null | undefined,
  converterTemplate?: string | null,
): string | null {
  if (!canvasUrl || !/^https?:\/\//i.test(canvasUrl)) return null;
  if (isDiscordCompatibleImage(canvasUrl)) return canvasUrl;
  const cachedGif = getCachedGifUrl(canvasUrl);
  if (cachedGif) return cachedGif;
  if (converterTemplate && converterTemplate.includes('{url}')) {
    const converted = converterTemplate.replace('{url}', encodeURIComponent(canvasUrl));
    if (/^https?:\/\//i.test(converted)) return converted;
  }
  return null;
}

/**
 * Resolves a canvas artwork object to a Discord-compatible animated image URL,
 * automatically converting video streams (.mp4, .m3u8) into a public animated GIF when needed.
 */
export async function resolveCanvasToDiscordGif(
  canvas: { url: string; fallbackUrl?: string | null } | null | undefined,
  converterTemplate?: string | null,
): Promise<string | null> {
  if (!canvas?.url) return null;
  const syncUrl = getSyncDiscordAnimatedUrl(canvas.url, converterTemplate);
  if (syncUrl) return syncUrl;
  return convertVideoToGifUrl(canvas.url, canvas.fallbackUrl);
}

/**
 * Resolves the URL for Discord RPC large_image.
 * - If animated artwork is an image format (e.g. GIF or WebP) or already converted/cached, it is used directly.
 * - If animated artwork is a video format and a converter template is provided,
 *   the URL is transformed via the converter (e.g. "https://my-service.com/gif?url={url}").
 * - If animated artwork is an unconverted video format or invalid, falls back to the static cover
 *   to avoid showing Discord's broken question mark placeholder.
 */
export function resolveDiscordArtwork(
  animatedArtworkUrl: string | null | undefined,
  artworkUrl: string | null | undefined,
  converterTemplate?: string | null,
): string {
  const anim = getSyncDiscordAnimatedUrl(animatedArtworkUrl, converterTemplate);
  if (anim) return anim;
  if (artworkUrl && /^https?:\/\//i.test(artworkUrl)) {
    return artworkUrl;
  }
  return DISCORD_APP_ICON;
}

export function formatDiscordButtonLabel(
  template: string,
  fallback: string,
  track: Pick<DiscordNowPlaying, 'title' | 'artist' | 'album'>,
) {
  return (template.trim() || fallback)
    .replace(
      /\{(song|artist|album)\}/g,
      (_, key: string) =>
        ({ song: track.title, artist: track.artist, album: track.album ?? '' })[key] ?? '',
    )
    .slice(0, 32);
}
export function discordActivityButtons(
  track: Pick<DiscordNowPlaying, 'videoId' | 'title' | 'artist' | 'album'>,
  options: DiscordPresenceOptions,
) {
  const buttons: { label: string; url: string }[] = [];
  // Repository track ids aren't YouTube ids, so never publish broken watch links.
  if (options.button1Visible && !track.videoId.startsWith('bcsrc:'))
    buttons.push({
      label: formatDiscordButtonLabel(options.button1Text, 'Listen on YouTube Music', track),
      url: `https://music.youtube.com/watch?v=${encodeURIComponent(track.videoId)}`,
    });
  if (options.button2Visible)
    buttons.push({
      label: formatDiscordButtonLabel(options.button2Text, DEFAULT_DISCORD_OPTIONS.button2Text, track),
      url: 'https://github.com/Jed556/BitChord-Desktop-RE',
    });
  return buttons;
}

export function nativeActivity(
  track: DiscordNowPlaying,
  options: DiscordPresenceOptions,
  quality?: string | null,
) {
  const start = Date.now() - Math.round(track.positionMs / track.playbackRate);
  const buttons = discordActivityButtons(track, options);
  return {
    type: { playing: 0, listening: 2, watching: 3, competing: 5 }[options.activityType],
    details: track.title.slice(0, 128),
    state: track.artist.slice(0, 128),
    // Discord: 2 = details (song title), 1 = state (artist).
    status_display_type: options.useDetails ? 2 : 1,
    timestamps: {
      start,
      ...(track.durationMs > 0
        ? { end: start + Math.round(track.durationMs / track.playbackRate) }
        : {}),
    },
    assets: {
      large_image: resolveDiscordArtwork(
        track.animatedArtworkUrl,
        track.artworkUrl,
        options.animatedArtworkConverter,
      ),
      ...(quality ? { large_text: quality.slice(0, 128) } : {}),
    },
    ...(buttons.length ? { buttons } : {}),
  };
}

async function update(activity: ReturnType<typeof nativeActivity> | null, probe = false) {
  const status = await invoke<LocalStatus>('desktop_discord', { activity, probe });
  useLocalDiscord.setState(status);
  return status;
}
export function refreshLocalDiscord() {
  void update(null, true).catch((e: unknown) =>
    useLocalDiscord.setState({ connected: false, user: null, problem: String(e) }),
  );
}

export function useNativeDiscordPresence() {
  effect(() => {
    if (!desktop) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let serial = Promise.resolve();
    let lastKey: string | null = null;
    let published = false;
    let currentAnimVideoId: string | null = null;
    let resolvedAnimUrl: string | null = null;

    const publish = (force = false) => {
      const { enabled, showQuality } = useLocalDiscord.getState();
      const { status, nowPlaying: np, queue, index } = usePlayer.getState();
      const options = useDiscordOptions.getState().options;
      if (!enabled || !np || ['idle', 'paused', 'error'].includes(status)) {
        if (published) {
          published = false;
          lastKey = null;
          currentAnimVideoId = null;
          resolvedAnimUrl = null;
          serial = serial
            .then(async () => {
              if (!disposed) await update(null);
            })
            .catch(() => {});
        }
        return;
      }
      if (status !== 'playing') return;

      if (currentAnimVideoId !== np.videoId) {
        currentAnimVideoId = np.videoId;
        resolvedAnimUrl = null;
      }

      const album = queue[index]?.track.album?.name ?? null;

      // Check synchronous cache first if animated artwork is enabled
      const allowAnimated = options.showAnimatedArtwork !== false;
      if (allowAnimated && !resolvedAnimUrl) {
        const keyForCache = trackCanvasCacheKey(np.title, np.artist, np.videoId);
        const cached = keyForCache ? getCachedCanvas(keyForCache, !!album?.trim()) : undefined;
        if (cached?.url) {
          const syncGif = getSyncDiscordAnimatedUrl(cached.url, options.animatedArtworkConverter);
          if (syncGif) resolvedAnimUrl = syncGif;
        }
      }

      const effectiveAnimUrl = allowAnimated ? resolvedAnimUrl : null;
      const key = JSON.stringify([
        np.videoId,
        options,
        showQuality,
        effectiveAnimUrl,
      ]);
      if (!force && lastKey === key) return;
      lastKey = key;
      published = true;

      const audio = getAudio();
      const track = {
        videoId: np.videoId,
        title: np.title,
        artist: np.artist,
        album,
        artworkUrl: np.artworkUrl,
        animatedArtworkUrl: effectiveAnimUrl,
        positionMs: (audio?.currentTime ?? 0) * 1000,
        durationMs: (Number.isFinite(audio?.duration) ? audio!.duration : np.durationSec) * 1000,
        playbackRate: audio?.playbackRate || 1,
      };

      serial = serial
        .then(async () => {
          if (disposed) return;
          const stream = np.stream;
          const quality = showQuality ? discordAudioQualityLine(stream) : null;
          const currentAudio = getAudio();
          const currentTrack = {
            ...track,
            positionMs: (currentAudio?.currentTime ?? 0) * 1000,
          };
          const result = await update(nativeActivity(currentTrack, options, quality));
          if (!result.connected) lastKey = null;
        })
        .catch((e: unknown) => {
          lastKey = null;
          useLocalDiscord.setState({ connected: false, problem: String(e) });
        });

      // If animated artwork is allowed and not yet resolved, fetch and convert it asynchronously
      if (allowAnimated && !resolvedAnimUrl) {
        const currentVideoId = np.videoId;
        void canvasForTrack({
          title: np.title,
          artist: np.artist,
          album,
          videoId: np.videoId,
          durationSec: np.durationSec,
        })
          .then((canvas) => resolveCanvasToDiscordGif(canvas, options.animatedArtworkConverter))
          .then((gifUrl) => {
            if (disposed) return;
            const current = usePlayer.getState();
            if (
              current.status === 'playing' &&
              current.nowPlaying?.videoId === currentVideoId &&
              gifUrl &&
              gifUrl !== resolvedAnimUrl
            ) {
              resolvedAnimUrl = gifUrl;
              publish(true);
            }
          })
          .catch(() => {});
      }
    };
    const soon = () => {
      clearTimeout(timer);
      timer = setTimeout(() => publish(true), 300);
    };
    let audio: HTMLAudioElement | null = null;
    let interval: ReturnType<typeof setInterval> | undefined;
    const syncInterval = () => {
      const shouldPoll =
        useLocalDiscord.getState().enabled && usePlayer.getState().status === 'playing';
      if (shouldPoll && !interval) {
        interval = setInterval(() => publish(true), 15_000);
      } else if (!shouldPoll && interval) {
        clearInterval(interval);
        interval = undefined;
      }
    };
    const bind = () => {
      audio?.removeEventListener('seeked', soon);
      audio = getAudio();
      audio?.addEventListener('seeked', soon);
    };
    bind();
    const offPlayer = usePlayer.subscribe((state, before) => {
      if (state.deck !== before.deck) bind();
      if (
        state.status !== before.status ||
        state.nowPlaying?.videoId !== before.nowPlaying?.videoId
      ) {
        syncInterval();
        soon();
      }
    });
    const offOptions = useDiscordOptions.subscribe(soon);
    const offLocal = useLocalDiscord.subscribe((state, before) => {
      if (
        state.enabled !== before.enabled ||
        state.showQuality !== before.showQuality
      ) {
        syncInterval();
        soon();
      }
    });
    syncInterval();
    soon();
    return () => {
      disposed = true;
      clearTimeout(timer);
      clearInterval(interval);
      offPlayer();
      offOptions();
      offLocal();
      audio?.removeEventListener('seeked', soon);
      if (published)
        serial = serial
          .then(async () => {
            await update(null);
          })
          .catch(() => {});
    };
  });
}
