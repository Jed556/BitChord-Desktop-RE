import { effect } from '@/lib/reactivity.svelte';
import { desktop } from '@/desktop/api';
import {
  discordAudioQualityLine,
  getSyncDiscordAnimatedUrl,
  resolveCanvasToDiscordGif,
  resolveDiscordArtwork,
  useNativeDiscordPresence,
} from '@/desktop/nativeDiscord';
import type { DiscordNowPlaying } from '@bitchord/shared/bridge';
import { getBridge } from '@/extension/bridge';
import { useDiscord, useDiscordOptions } from '@/extension/useDiscord';
import { sizedArtwork } from '@/lib/artwork';
import { getAudio, usePlayer } from '@/state/player';
import { canvasForTrack, getCachedCanvas, trackCanvasCacheKey } from '@/data/canvas/repository';

/**
 * Tells the extension what's playing, for the Discord card (prompt §7.2).
 * The same moments PlaybackService pushes on:
 * - a track change, or playback resuming: a new presence;
 * - a seek: new timestamps, since Discord draws the bar from them itself;
 * - a pause: the card comes down, or Discord would count on through a stopped song;
 * - a change to the card's options.
 * A buffering stall and the gap while the next track loads are not pauses.
 * Nothing in between: the countdown is Discord's own arithmetic.
 */

/** Discord draws the sleeve at about 96 dp; 480 px covers it on any density (DiscordRPC.ART_PX). */
const ART_PX = 480;

function nowPlaying(
  animatedArtworkUrl?: string | null,
  converterTemplate?: string | null,
): DiscordNowPlaying | null {
  const { nowPlaying: np, queue, index } = usePlayer.getState();
  const audio = getAudio();
  if (!np) return null;
  const durationSec =
    audio && Number.isFinite(audio.duration) && audio.duration > 0
      ? audio.duration
      : np.durationSec;
  const staticArt = np.artworkUrl ? sizedArtwork(np.artworkUrl, ART_PX) : null;
  const artwork = resolveDiscordArtwork(animatedArtworkUrl, staticArt, converterTemplate);
  return {
    videoId: np.videoId,
    title: np.title,
    artist: np.artist,
    album: queue[index]?.track.album?.name ?? null,
    artworkUrl: artwork,
    animatedArtworkUrl: animatedArtworkUrl ?? null,
    positionMs: Math.round((audio?.currentTime ?? 0) * 1000),
    durationMs: Math.round(durationSec * 1000),
    playbackRate: audio?.playbackRate || 1,
    audioQuality: discordAudioQualityLine(np.stream),
  };
}

function startPublisher(): () => void {
  /** What was last sent: a track (and the moment it was pushed for), or a clear. */
  let sent: string | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let currentAnimVideoId: string | null = null;
  let resolvedAnimUrl: string | null = null;

  const publish = (force = false) => {
    const { status, nowPlaying: np, queue, index } = usePlayer.getState();
    const options = useDiscordOptions.getState().options;
    const bridge = getBridge();
    if (!bridge) return;
    if (status === 'paused' || status === 'idle' || status === 'error') {
      if (sent === 'clear') return;
      sent = 'clear';
      currentAnimVideoId = null;
      resolvedAnimUrl = null;
      void bridge.call('discord.presence', { track: null, options }).catch(() => (sent = null));
      return;
    }
    if (status !== 'playing' || !np) return; // loading or buffering: wait for the music

    if (currentAnimVideoId !== np.videoId) {
      currentAnimVideoId = np.videoId;
      resolvedAnimUrl = null;
    }

    const album = queue[index]?.track.album?.name ?? null;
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
    const track = nowPlaying(effectiveAnimUrl, options.animatedArtworkConverter);
    if (!track) return;
    const key = `${track.videoId}|${track.artworkUrl}|${JSON.stringify(options)}`;
    if (!force && sent === key) return;
    sent = key;
    void bridge
      .call('discord.presence', { track, options }, { timeoutMs: 30_000 })
      .catch(() => (sent = null));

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
  // Status flips in bursts (loading → buffering → playing); answer the last one.
  const soon = (force = false) => {
    clearTimeout(timer);
    timer = setTimeout(() => publish(force), 400);
  };

  let audio: HTMLMediaElement | null = null;
  const onSeeked = () => soon(true);
  const bindAudio = () => {
    audio?.removeEventListener('seeked', onSeeked);
    audio = getAudio();
    audio?.addEventListener('seeked', onSeeked);
  };
  bindAudio();

  const offPlayer = usePlayer.subscribe((state, before) => {
    if (state.deck !== before.deck) bindAudio();
    if (
      state.nowPlaying?.videoId !== before.nowPlaying?.videoId ||
      state.status !== before.status
    ) {
      // Resuming after a pause is a fresh push: the old timestamps are stale.
      soon(before.status === 'paused' && state.status === 'playing');
    }
  });
  const offOptions = useDiscordOptions.subscribe(() => soon());
  soon(true);

  return () => {
    clearTimeout(timer);
    offPlayer();
    offOptions();
    audio?.removeEventListener('seeked', onSeeked);
  };
}

/** Mounted once in the shell: publishes while an account is connected and presence is on. */
export function useDiscordPresence(): void {
  const status = useDiscord();
  useNativeDiscordPresence();
  const active = () =>
    !desktop &&
    status.current.state === 'ready' &&
    status.current.discord.available &&
    status.current.discord.connected &&
    status.current.discord.enabled;
  effect(() => (active() ? startPublisher() : undefined));
}
