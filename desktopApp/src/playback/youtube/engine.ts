import { currentQuality, preferences, qualityMaxKbps } from '@/desktop/preferences';
import type { Track } from '@/data/music/types';
import { isSevereMismatch } from '@/data/match/trackMatcher';
import type { ExternalStream } from '@/desktop/sources';
import { SabrStreamingAdapter } from 'googlevideo/sabr-streaming-adapter';
import { buildSabrFormat } from 'googlevideo/utils';
import shaka from 'shaka-player/dist/shaka-player.compiled';
import { Constants, Utils, YT, type Innertube } from 'youtubei.js/web';
import { timed, trackLog } from '../trackLog';
import { botguard } from './botguard';
import { ytAuthSnapshot } from '@/extension/useYtAuth';
import { getInnertube, getSignedInnertube } from './innertube';
import {
  CLIENT_ATTEMPTS,
  usesWebPo,
  excludeClient,
  playerRequest,
  resolvePlayer,
  UnplayableError,
  type PlayerClientName,
  type ResolvedPlayer,
} from './resolver';
import { ShakaPlayerAdapter } from './ShakaPlayerAdapter';

/** What the engine knows about the track it loaded. */
export interface LoadedTrack {
  videoId: string;
  title: string;
  author: string;
  durationSec: number;
  /** Largest first. */
  thumbnails: { url: string; width: number; height: number }[];
  client: string;
  /** The audio format actually selected, e.g. "251 opus 140kbps". */
  format: string;
  /** The same, field by field, for stats for nerds. */
  stream: StreamStats;
  loudnessDb: number | null;
}

/** What stats for nerds shows about the audio stream (the phone's NerdStats.Snapshot). */
export interface StreamStats {
  /** "Opus", "AAC". */
  codec: string | null;
  itag: string | null;
  bitrateKbps: number | null;
  sampleRateHz: number | null;
  channels: number | null;
  /** "direct" (googlevideo URLs, by range) or "SABR". */
  mode: 'direct' | 'SABR' | 'addon' | 'local' | 'cache';
  bitDepth?: number | null;
  sourceName?: string | null;
  sourceId?: string | null;
}

/** A music video's picture: a video-only DASH manifest over the same response's direct URLs. */
export interface VideoStream {
  videoId: string;
  manifest: string;
  /** Width over height of the largest rendition, e.g. 16/9. */
  aspect: number;
  /** Every height the response offers, largest first: what the quality switcher lists. */
  heights: number[];
}

/**
 * A square picture is YouTube's art track (a song): the album artwork as a
 * still video. Only a wider picture is a music video worth playing.
 */
const MIN_VIDEO_ASPECT = 1.2;

export class SupersededError extends Error {
  override readonly name = 'SupersededError';
}

/** How long to wait before re-asking after the server sent no media (its backoffs measured 0-2s). */
const RETRY_STREAMING_SECONDS = 2;

/** Waiting longer than this for the first audio means the client's stream isn't going to start. */
const FIRST_AUDIO_TIMEOUT_MS = 15_000;

/**
 * YouTube playback in the browser (prompt §5.2): a player request through
 * YouTube.js, then audio only through Shaka, from the response's direct URLs
 * when it has them (VISIONOS does, and that's what plays; see
 * web/docs/youtube-playback.md) and over SABR through googlevideo otherwise.
 *
 * One engine, one `<audio>` element. Loading a new track supersedes whatever
 * was loading before. A client that fails to stream is excluded for the track
 * and the next one in the walk is tried, at the same position.
 */
export class YouTubeEngine {
  readonly audio: HTMLAudioElement;
  private player: shaka.Player | null = null;
  private playerPromise: Promise<shaka.Player> | null = null;
  private adapter: SabrStreamingAdapter | null = null;
  private yt: Innertube | null = null;
  private generation = 0;
  private loadController = new AbortController();
  private loading = false;
  private current: { videoId: string; client: PlayerClientName; signed: boolean } | null = null;
  /** The response the playing track streams from, when it has direct URLs; the video picture comes from it too. */
  private direct: ResolvedPlayer | null = null;
  private preferredCodecs: string[];
  private externalCleanup: (() => void) | null = null;

  private clearExternal() {
    const cleanup = this.externalCleanup;
    this.externalCleanup = null;
    cleanup?.();
  }

  /** Raised when a track can't be played at all, after every fallback. */
  onFatal: (videoId: string, message: string, permanent: boolean) => void = () => {};
  /** Raised when the engine moved a track to another client mid-playback. */
  onRecovered: (track: LoadedTrack) => void = () => {};

  constructor(audio: HTMLAudioElement) {
    this.audio = audio;
    // Opus (itag 251) when the browser can decode it in MSE, AAC (140)
    // otherwise, which is Safari: unsupported, but it must not crash.
    const opus =
      typeof MediaSource !== 'undefined' &&
      MediaSource.isTypeSupported('audio/webm; codecs="opus"');
    this.preferredCodecs = opus ? ['opus', 'mp4a'] : ['mp4a'];
  }

  private ensurePlayer(): Promise<shaka.Player> {
    if (this.player) return Promise.resolve(this.player);
    return (this.playerPromise ??= this.createPlayer().catch((error: unknown) => {
      this.playerPromise = null;
      throw error;
    }));
  }

  private async createPlayer(): Promise<shaka.Player> {
    shaka.polyfill.installAll();
    if (!shaka.Player.isBrowserSupported())
      throw new Error('This browser can’t play YouTube streams (no Media Source Extensions)');
    const player = new shaka.Player();
    player.configure({
      manifest: { disableVideo: true, disableText: true, disableThumbnails: true },
      abr: { enabled: false },
      preferredAudioCodecs: this.preferredCodecs,
      // Based on Kira's streaming settings, with one measured change.
      //
      // The SABR server paces delivery and answers requests past what it's
      // willing to send with no media; Shaka treats those as failures. Kira
      // lets Shaka retry them (8 attempts, exponential backoff), but a Shaka
      // retry re-sends the same request object, and googlevideo builds the
      // SABR body once, in a request filter. So every retry replays a stale
      // body: the old player time and the cold-start PO token minted before
      // the real one was ready (measured: retries a minute later still carried
      // the body built at 0.4s). With no Shaka-level retries, the failure
      // callback restarts streaming instead, which builds a fresh request.
      streaming: {
        bufferingGoal: 20,
        rebufferingGoal: 0.01,
        // Keep forward resilience, but release older segments; seeking refetches them.
        bufferBehind: 10,
        retryParameters: {
          maxAttempts: 1,
          baseDelay: 1000,
          backoffFactor: 1,
          fuzzFactor: 0.5,
          timeout: 30_000,
        },
        // A refusal is handled by moving to the next client (onShakaError);
        // retrying it would only collect more 403s.
        failureCallback: (error: shaka.util.Error) => {
          if (!isRefusal(error)) player.retryStreaming(RETRY_STREAMING_SECONDS);
        },
      },
    });
    await player.attach(this.audio);
    player.addEventListener('error', (event) =>
      this.onShakaError((event as unknown as { detail: shaka.util.Error }).detail),
    );
    this.player = player;
    return player;
  }

  private async destroyPlayer(): Promise<void> {
    const current = this.player;
    this.player = null;
    this.playerPromise = null;
    if (!current) return;
    await (typeof current.destroy === 'function' ? current.destroy() : current.unload()).catch(
      () => {},
    );
  }

  /** Pays the cold costs before the first tap (InnerTubeXResolver.warm): the session, the player script, BotGuard. */
  async warm(): Promise<void> {
    this.yt ??= await getInnertube();
    await botguard
      .init()
      .catch((error: unknown) => trackLog.w(`BotGuard warm-up failed: ${String(error)}`));
  }

  /**
   * Loads [videoId] and starts it at [startSec]. Resolves once audio is
   * actually flowing; rejects with [UnplayableError] for a settled "no",
   * [SupersededError] if another load replaced this one.
   */
  async load(
    videoId: string,
    {
      startSec = 0,
      autoplay = true,
      hint,
      forceOriginal = false,
      stream,
      fastStart = true,
    }: {
      startSec?: number;
      autoplay?: boolean;
      hint?: Track;
      forceOriginal?: boolean;
      stream?: ExternalStream;
      fastStart?: boolean;
    } = {},
  ): Promise<LoadedTrack> {
    this.loadController.abort();
    this.loadController = new AbortController();
    this.clearExternal();
    this.audio.preload = 'auto';
    const generation = ++this.generation;
    this.loading = true;
    const started = performance.now();
    trackLog.i(`loading at ${startSec.toFixed(1)}s`, videoId);
    try {
      if (stream && hint) {
        return await this.startExternal(stream, hint, startSec, autoplay, generation);
      }
      if (import.meta.env.VITE_DESKTOP === '1' && hint && !forceOriginal) {
        const {
          resolvePlaybackAudio,
          resolveExternal,
          rejectPlaybackStream,
          rememberPlaybackStream,
          playbackStreams,
        } = await import('@/desktop/sources');
        try {
          let stream = await resolvePlaybackAudio(hint, { fastStart });
          this.checkCurrent(generation);
          while (stream) {
            try {
              const loaded = await this.startExternal(stream, hint, startSec, autoplay, generation);
              rememberPlaybackStream(videoId, stream);
              return loaded;
            } catch (error) {
              this.checkCurrent(generation);
              if (!(error instanceof Error) || !('sourceDurationMismatch' in error)) throw error;
              rejectPlaybackStream(stream);
              stream = await resolveExternal(hint, { signal: this.loadController.signal });
              this.checkCurrent(generation);
            }
          }
        } catch (error) {
          this.checkCurrent(generation);
          if (
            error instanceof SupersededError ||
            videoId.startsWith('bcsrc:') ||
            videoId.startsWith('bclocal:')
          )
            throw error;
          this.clearExternal();
          trackLog.w(`Added source unavailable; using YouTube: ${String(error)}`, videoId);
        }
        playbackStreams.delete(videoId);
      }
      const player = await this.ensurePlayer();
      this.checkCurrent(generation);
      this.yt ??= await timed('InnerTube session', videoId, getInnertube);
      this.checkCurrent(generation);
      void botguard
        .init()
        .catch((error: unknown) => trackLog.w(`BotGuard init failed: ${String(error)}`, videoId));

      const preferPremium =
        import.meta.env.VITE_DESKTOP === '1' &&
        preferences().youtubePremiumAudio &&
        ytAuthSnapshot().signedIn &&
        qualityMaxKbps(currentQuality()) > 160;
      const skip = new Set<PlayerClientName>();
      let lastError: unknown = null;
      let yt = this.yt;
      let signed = false;
      let premiumFallbackUsed = false;
      if (preferPremium) {
        try {
          yt = await timed('signed-in InnerTube session', videoId, getSignedInnertube);
          this.checkCurrent(generation);
          signed = true;
          trackLog.i('preferring signed-in Premium audio stream', videoId);
        } catch (error) {
          if (error instanceof SupersededError) throw error;
          trackLog.w(
            `Signed-in Premium session unavailable, using standard audio: ${String(error)}`,
            videoId,
          );
          premiumFallbackUsed = true;
        }
      }
      const fallbackToAnonymous = () => {
        trackLog.w('Signed-in Premium stream failed; falling back to standard audio', videoId);
        premiumFallbackUsed = true;
        signed = false;
        yt = this.yt!;
        skip.clear();
        lastError = null;
      };
      for (let attempt = 0; attempt < CLIENT_ATTEMPTS; attempt++) {
        let resolved: ResolvedPlayer;
        try {
          resolved = await timed('player request', videoId, () =>
            resolvePlayer(yt, videoId, skip, signed),
          );
        } catch (error) {
          if (signed && preferPremium && !premiumFallbackUsed) {
            fallbackToAnonymous();
            attempt = -1;
            continue;
          }
          // An age gate is a verdict on the visitor, not the track: ask again
          // as the signed-in user, through the extension (prompt §5.3).
          if (
            !(error instanceof UnplayableError && error.ageGated) ||
            signed ||
            !ytAuthSnapshot().signedIn
          )
            throw error;
          trackLog.i('age-restricted; asking again signed in', videoId);
          yt = await timed('signed-in InnerTube session', videoId, getSignedInnertube);
          signed = true;
          skip.clear();
          attempt = -1;
          continue;
        }
        this.checkCurrent(generation);
        try {
          const track = await this.startStream(player, resolved, startSec, autoplay, generation);
          trackLog.i(
            `playing via ${track.client}, ${track.format}, first audio after ${Math.round(performance.now() - started)}ms`,
            videoId,
          );
          return track;
        } catch (error) {
          if (error instanceof SupersededError) throw error;
          lastError = error;
          skip.add(resolved.client);
          excludeClient(
            videoId,
            resolved.client,
            `streaming failed: ${describe(error)}`,
            resolved.signed,
          );
          if (attempt + 1 >= CLIENT_ATTEMPTS && signed && preferPremium && !premiumFallbackUsed) {
            fallbackToAnonymous();
            attempt = -1;
          }
        }
      }
      throw lastError instanceof Error
        ? lastError
        : new Error('No YouTube client could stream this track');
    } catch (error) {
      this.checkCurrent(generation);
      if (
        import.meta.env.VITE_DESKTOP === '1' &&
        hint &&
        fastStart &&
        !forceOriginal &&
        !stream &&
        !/^(bcsrc:|bclocal:)/.test(videoId)
      ) {
        const { resolveExternal, rememberPlaybackStream } = await import('@/desktop/sources');
        const fallback = await resolveExternal(hint).catch(() => null);
        this.checkCurrent(generation);
        if (fallback) {
          const loaded = await this.startExternal(fallback, hint, startSec, autoplay, generation);
          rememberPlaybackStream(videoId, fallback);
          return loaded;
        }
      }
      if (!(error instanceof SupersededError)) {
        trackLog.e(`load failed: ${describe(error)}`, videoId);
      }
      throw error;
    } finally {
      if (generation === this.generation) this.loading = false;
    }
  }

  private checkCurrent(generation: number) {
    if (generation !== this.generation) throw new SupersededError('Replaced by a newer load');
  }

  private async startStream(
    player: shaka.Player,
    resolved: ResolvedPlayer,
    startSec: number,
    autoplay: boolean,
    generation: number,
  ): Promise<LoadedTrack> {
    const { videoId, client, info, signed } = resolved;
    await player.unload();
    this.checkCurrent(generation);
    this.adapter?.dispose();
    this.adapter = null;
    this.current = { videoId, client, signed };
    this.direct = null;

    const direct = hasDirectAudio(info);
    const manifest = direct
      ? await this.directManifest(resolved)
      : await this.sabrManifest(player, resolved, generation);
    this.checkCurrent(generation);
    const mode = direct ? 'direct' : 'SABR';

    await timed(`${client} ${mode} load`, videoId, () =>
      player.load(
        `data:application/dash+xml;base64,${btoa(manifest)}`,
        startSec,
        'application/dash+xml',
      ),
    );
    this.checkCurrent(generation);
    const selected = this.selectAudio(player);
    const format = `${selected.label} ${mode}`;
    if (direct) this.direct = resolved;

    if (autoplay) {
      await this.audio.play().catch((error: unknown) => {
        // Autoplay without a gesture is refused; the track is loaded and the
        // play button will start it.
        if (error instanceof DOMException && error.name === 'NotAllowedError') {
          trackLog.w('autoplay was blocked by the browser; waiting for a tap', videoId);
        } else throw error;
      });
    }
    await this.firstAudio(generation);

    const basic = info.basic_info;
    return {
      videoId,
      title: basic.title ?? '',
      author: basic.author ?? '',
      durationSec: basic.duration ?? Math.round(player.seekRange().end),
      thumbnails: [...(basic.thumbnail ?? [])]
        .map((t) => ({ url: t.url, width: t.width, height: t.height }))
        .sort((a, b) => b.width - a.width),
      client,
      format,
      stream: { ...selected.stats, mode },
      loudnessDb: info.player_config?.audio_config?.loudness_db ?? null,
    };
  }

  /**
   * A plain DASH manifest over the response's own audio URLs, which Shaka
   * fetches by byte range. This is how Android plays YouTube: InnerTubeX runs
   * with SABR off and plays the direct URLs a client like VISIONOS returns.
   * YouTube.js deciphers each URL (signature and n parameter) with the player
   * script while rendering the manifest.
   */
  private async directManifest(resolved: ResolvedPlayer): Promise<string> {
    const { videoId, client, info } = resolved;
    // Keep the default transport available. The SABR router has higher
    // priority and passes requests from direct/video players through to it.
    for (const scheme of ['http', 'https']) {
      shaka.net.NetworkingEngine.registerScheme(
        scheme,
        shaka.net.HttpFetchPlugin.parse,
        shaka.net.NetworkingEngine.PluginPriority.FALLBACK,
      );
    }
    // BotGuard clients attach the streaming token to every media URL, as
    // InnerTubeX does on Android (`pot`, bound to the videoId).
    const pot = usesWebPo(client) ? await botguard.mint(videoId) : undefined;
    const proxies = await nativeFormatUrls(
      resolved,
      pot,
      (format) => format.has_audio && !format.has_video,
    );
    return info.toDash({
      format_filter: (format) => format.has_video || !format.has_audio,
      url_transformer: (url) => {
        if (pot) url.searchParams.set('pot', pot);
        if (import.meta.env.VITE_DESKTOP === '1') return proxies.get(url.toString()) ?? url;
        return url;
      },
      manifest_options: { include_thumbnails: false },
    });
  }

  /**
   * The playing track's picture, if it's a music video: its video-only
   * renditions from the same response, as a DASH manifest for a second,
   * muted player. Null for a song (YouTube's square art track), for a track
   * that streams over SABR, and while nothing is loaded.
   *
   * [height] keeps only the renditions of that height, which is how a picked
   * quality is held: Shaka would otherwise drop every codec but the preferred
   * one (StreamUtils.chooseCodecsAndFilterManifest), and YouTube's H.264
   * ladder stops at 1080p, so 1440p and 2160p are only reachable with the
   * manifest cut down to them.
   */
  async videoStream(height: number | null = null): Promise<VideoStream | null> {
    const resolved = this.direct;
    if (!resolved) return null;
    const { videoId, client, info } = resolved;
    const pictures = (info.streaming_data?.adaptive_formats ?? []).filter(
      (f) =>
        f.has_video &&
        !f.has_audio &&
        f.width &&
        f.height &&
        (f.url || f.signature_cipher || f.cipher),
    );
    const largest = pictures.sort((a, b) => b.width! * b.height! - a.width! * a.height!)[0];
    if (!largest || largest.width! / largest.height! < MIN_VIDEO_ASPECT) return null;
    const heights = [...new Set(pictures.map((f) => f.height!))].sort((a, b) => b - a);
    const wanted = height !== null && heights.includes(height) ? height : null;
    const pot = usesWebPo(client) ? await botguard.mint(videoId) : undefined;
    const proxies = await nativeFormatUrls(
      resolved,
      pot,
      (format) =>
        format.has_video && !format.has_audio && (wanted === null || format.height === wanted),
    );
    const manifest = await info.toDash({
      // YouTube.js drops the formats this returns true for.
      format_filter: (format) =>
        !format.has_video || format.has_audio || (wanted !== null && format.height !== wanted),
      url_transformer: (url) => {
        if (pot) url.searchParams.set('pot', pot);
        return proxies.get(url.toString()) ?? url;
      },
      manifest_options: { include_thumbnails: false },
    });
    return { videoId, manifest, aspect: largest.width! / largest.height!, heights };
  }

  /** The SABR session: googlevideo's adapter in front of Shaka (Kira, googlevideo's example). */
  private async sabrManifest(
    player: shaka.Player,
    { videoId, client, info, yt }: ResolvedPlayer,
    generation: number,
  ): Promise<string> {
    const streaming = info.streaming_data!;
    const sessionClient = yt.session.context.client;
    // Kira and googlevideo's example describe the session's own client here.
    const adapter = new SabrStreamingAdapter({
      playerAdapter: new ShakaPlayerAdapter(),
      clientInfo: {
        osName: sessionClient.osName,
        osVersion: sessionClient.osVersion,
        clientName: parseInt(
          Constants.CLIENT_NAME_IDS[
            sessionClient.clientName as keyof typeof Constants.CLIENT_NAME_IDS
          ],
        ),
        clientVersion: sessionClient.clientVersion,
      },
    });

    // Bind the GVS token to this video. The minter reuses valid tokens and
    // renews expired ones before the adapter makes its next request.
    const coldStart = await botguard.coldStartToken(videoId);
    this.checkCurrent(generation);
    adapter.onMintPoToken(async () => {
      // Desktop playback must use a real, renewed token from the first request.
      // Returning a cold-start token indefinitely only grants the initial media window.
      const token = await botguard.mint(videoId);
      if (token) return token;
      if (import.meta.env.VITE_DESKTOP === '1')
        throw new Error('YouTube could not authorize the audio stream. Try again.');
      return coldStart;
    });

    adapter.onReloadPlayerResponse(async (reloadContext) => {
      trackLog.d(`SABR asked for a fresh player response (${client})`, videoId);
      const response = await playerRequest(yt, videoId, client, reloadContext);
      const reloaded = new YT.VideoInfo([response], yt.actions, Utils.generateRandomString(16));
      adapter.setStreamingURL(
        await yt.session.player!.decipher(reloaded.streaming_data?.server_abr_streaming_url),
      );
      adapter.setUstreamerConfig(
        (reloaded.player_config ?? info.player_config)?.media_common_config
          .media_ustreamer_request_config?.video_playback_ustreamer_config,
      );
    });

    adapter.attach(player);
    this.adapter = adapter;

    adapter.setStreamingURL(await yt.session.player!.decipher(streaming.server_abr_streaming_url));
    adapter.setUstreamerConfig(
      info.player_config?.media_common_config.media_ustreamer_request_config
        ?.video_playback_ustreamer_config,
    );
    adapter.setServerAbrFormats(streaming.adaptive_formats.map(buildSabrFormat));

    return info.toDash({
      manifest_options: { is_sabr: true, captions_format: 'vtt', include_thumbnails: false },
    });
  }

  /** Picks Opus 251 (else AAC 140): the preferred codec's highest bitrate, avoiding DRC renditions. */
  private selectAudio(player: shaka.Player): { label: string; stats: Omit<StreamStats, 'mode'> } {
    const ceiling =
      import.meta.env.VITE_DESKTOP === '1' ? qualityMaxKbps(currentQuality()) * 1000 : Infinity;
    const tracks = player
      .getVariantTracks()
      .filter(
        (t) =>
          !/drc/i.test(t.originalAudioId ?? '') && (t.audioBandwidth ?? t.bandwidth) <= ceiling,
      );
    if (!tracks.length)
      throw new Error('This source does not offer audio under the selected quality ceiling');
    const statsOf = (t: shaka.extern.Track) => ({
      codec: codecName(t.audioCodec),
      itag: (t.originalAudioId ?? '').split('-')[0] || null,
      bitrateKbps: Math.round((t.audioBandwidth ?? t.bandwidth) / 1000) || null,
      sampleRateHz: t.audioSamplingRate,
      channels: t.channelsCount,
    });
    for (const codec of this.preferredCodecs) {
      const best = tracks
        .filter((t) => t.audioCodec?.startsWith(codec))
        .sort((a, b) => (b.audioBandwidth ?? b.bandwidth) - (a.audioBandwidth ?? a.bandwidth))[0];
      if (best) {
        if (!best.active) player.selectVariantTrack(best, true);
        const itag = (best.originalAudioId ?? '').split('-')[0];
        return {
          label: `${itag} ${codec} ${Math.round((best.audioBandwidth ?? best.bandwidth) / 1000)}kbps`,
          stats: statsOf(best),
        };
      }
    }
    const active = player.getVariantTracks().find((t) => t.active);
    return active
      ? { label: `${active.originalAudioId} ${active.audioCodec}`, stats: statsOf(active) }
      : {
          label: 'unknown',
          stats: { codec: null, itag: null, bitrateKbps: null, sampleRateHz: null, channels: null },
        };
  }

  /** Resolves once the element has data to play, or rejects after the timeout. */
  private firstAudio(generation: number): Promise<void> {
    this.checkCurrent(generation);
    const audio = this.audio;
    const signal = this.loadController.signal;
    if (!audio.seeking && audio.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA)
      return Promise.resolve();
    return new Promise((resolve, reject) => {
      const finish = (error?: Error) => {
        clearTimeout(timer);
        audio.removeEventListener('canplay', done);
        audio.removeEventListener('seeked', done);
        audio.removeEventListener('error', failed);
        signal.removeEventListener('abort', aborted);
        if (generation !== this.generation) reject(new SupersededError('Replaced by a newer load'));
        else if (error) reject(error);
        else resolve();
      };
      const done = () => {
        if (!audio.seeking && audio.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) finish();
      };
      const failed = () => finish(new Error(audio.error?.message || 'The audio source failed'));
      const aborted = () => finish(new SupersededError('Replaced by a newer load'));
      const timer = setTimeout(() => {
        finish(new Error(`no audio within ${FIRST_AUDIO_TIMEOUT_MS / 1000}s`));
      }, FIRST_AUDIO_TIMEOUT_MS);
      audio.addEventListener('canplay', done);
      audio.addEventListener('seeked', done);
      audio.addEventListener('error', failed);
      signal.addEventListener('abort', aborted, { once: true });
      done();
    });
  }

  /**
   * After the track started: if googlevideo refused this client (HTTP 401/403,
   * or stream protection saying a token is required), exclude it and pick the
   * track up on the next client where it stopped. Anything else is the
   * server's pacing or a transient failure, which the failure callback retries.
   */
  private onShakaError(error: shaka.util.Error) {
    const current = this.current;
    const line = `Shaka error ${error.code} (severity ${error.severity}): ${describe(error)}`;
    if (!isRefusal(error)) {
      trackLog.d(line, current?.videoId ?? null);
      return;
    }
    trackLog.w(line, current?.videoId ?? null);
    if (this.loading || !current || error.severity !== shaka.util.Error.Severity.CRITICAL) return;
    // Recover once per track and client; later errors from the same stream are echoes.
    this.current = null;
    excludeClient(current.videoId, current.client, `stream error ${error.code}`, current.signed);
    const resumeAt = this.audio.currentTime;
    const wasPlaying = !this.audio.paused;
    this.load(current.videoId, { startSec: resumeAt, autoplay: wasPlaying })
      .then((track) => this.onRecovered(track))
      .catch((failure: unknown) => {
        if (failure instanceof SupersededError) return;
        void this.stop();
        this.onFatal(current.videoId, describe(failure), failure instanceof UnplayableError);
      });
  }

  private async startExternal(
    stream: ExternalStream,
    hint: Track,
    startSec: number,
    autoplay: boolean,
    generation: number,
  ): Promise<LoadedTrack> {
    const { mediaUrl, invoke } = await import('@/desktop/api');
    let channels: number | null = null;
    if (!stream.manifest) {
      const probe = await invoke<{
        verified: boolean;
        codec: string | null;
        sampleRateHz: number | null;
        bitDepth: number | null;
        channels: number | null;
      }>('desktop_probe', { url: stream.url, headers: stream.headers }).catch(() => null);
      if (probe?.verified) {
        stream = {
          ...stream,
          codec: probe.codec,
          sampleRateHz: probe.sampleRateHz ?? stream.sampleRateHz,
          bitDepth: probe.bitDepth ?? stream.bitDepth,
        };
        channels = probe.channels;
      }
    }
    this.checkCurrent(generation);
    this.current = null;
    this.direct = null;
    this.adapter?.dispose();
    this.adapter = null;
    if (stream.manifest) await this.player?.unload();
    else await this.destroyPlayer();
    this.checkCurrent(generation);
    this.audio.pause();
    this.audio.removeAttribute('src');
    this.audio.load();
    const url = await mediaUrl(stream.url, stream.headers);
    this.checkCurrent(generation);
    if (stream.manifest) {
      const player = await this.ensurePlayer();
      player.configure({ preferredAudioCodecs: ['flac', 'fLaC', 'alac', ...this.preferredCodecs] });
      const network = player.getNetworkingEngine();
      if (!network) throw new Error('The manifest networking engine is unavailable');
      const request = async (_type: unknown, req: { uris: string[] }) => {
        req.uris = await Promise.all(
          req.uris.map((uri) =>
            /^https?:/.test(uri) && !/^http:\/\/127\.0\.0\.1:\d+\/media\//.test(uri)
              ? mediaUrl(uri, stream.headers)
              : Promise.resolve(uri),
          ),
        );
      };
      const response = (_type: unknown, res: { uri: string; headers: Record<string, string> }) => {
        if (res.headers['x-bitchord-source-url']) res.uri = res.headers['x-bitchord-source-url'];
      };
      network.registerRequestFilter(request);
      network.registerResponseFilter(response);
      this.externalCleanup = () => {
        network.unregisterRequestFilter(request);
        network.unregisterResponseFilter(response);
        player.configure({ preferredAudioCodecs: this.preferredCodecs });
      };
      await player.load(url, startSec, stream.mimeType ?? undefined);
    } else {
      const signal = this.loadController.signal;
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
          () => finish(new Error('The source did not deliver audio metadata in time')),
          20_000,
        );
        const ready = () => finish();
        const failed = () =>
          finish(
            new Error(this.audio.error?.message || 'The source audio format could not be decoded'),
          );
        const aborted = () => finish(new SupersededError('Replaced by a newer load'));
        const finish = (error?: Error) => {
          clearTimeout(timer);
          this.audio.removeEventListener('loadedmetadata', ready);
          this.audio.removeEventListener('error', failed);
          signal.removeEventListener('abort', aborted);
          error ? reject(error) : resolve();
        };
        this.audio.addEventListener('loadedmetadata', ready, { once: true });
        this.audio.addEventListener('error', failed, { once: true });
        signal.addEventListener('abort', aborted, { once: true });
        this.audio.src = url;
        this.audio.load();
      });
      if (startSec) this.audio.currentTime = startSec;
    }
    this.checkCurrent(generation);
    await this.firstAudio(generation);
    if (
      stream.expectedDurationSec &&
      Number.isFinite(this.audio.duration) &&
      this.audio.duration > 0 &&
      isSevereMismatch(stream.expectedDurationSec, this.audio.duration)
    ) {
      this.clearExternal();
      this.audio.pause();
      this.audio.removeAttribute('src');
      this.audio.load();
      throw Object.assign(
        new Error('The source returned a different recording or a short preview'),
        { sourceDurationMismatch: true },
      );
    }
    if (autoplay) await this.audio.play();
    this.checkCurrent(generation);
    const failed = () =>
      this.onFatal(hint.videoId, this.audio.error?.message || 'The audio source failed', false);
    this.audio.addEventListener('error', failed);
    const networkCleanup = this.externalCleanup;
    this.externalCleanup = () => {
      networkCleanup?.();
      this.audio.removeEventListener('error', failed);
    };
    const duration = Number.isFinite(this.audio.duration)
      ? this.audio.duration
      : (hint.durationSec ?? 0);
    return {
      videoId: hint.videoId,
      title: hint.title,
      author: hint.artists.map((a) => a.name).join(', '),
      durationSec: duration,
      thumbnails: hint.thumbnail ? [{ url: hint.thumbnail, width: 1000, height: 1000 }] : [],
      client: stream.sourceName,
      format: [
        stream.codec?.toUpperCase(),
        stream.bitDepth ? `${stream.bitDepth}-bit` : null,
        stream.sampleRateHz ? `${stream.sampleRateHz / 1000} kHz` : null,
      ]
        .filter(Boolean)
        .join(' · '),
      stream: {
        codec: stream.codec,
        itag: null,
        bitrateKbps: stream.bitrateKbps,
        sampleRateHz: stream.sampleRateHz,
        channels,
        mode: stream.mode ?? 'addon',
        bitDepth: stream.bitDepth,
        sourceName: stream.sourceName,
        sourceId: stream.sourceId,
      },
      loudnessDb: stream.loudnessDb ?? hint.loudnessDb ?? null,
    };
  }

  async stop(): Promise<void> {
    this.generation++;
    this.loadController.abort();
    this.clearExternal();
    this.audio.pause();
    this.audio.preload = 'none';
    this.audio.removeAttribute('src');
    this.audio.load();
    this.current = null;
    this.direct = null;
    const adapter = this.adapter;
    this.adapter = null;
    await this.destroyPlayer();
    adapter?.dispose();
  }
}

/** The codec under its usual name rather than its RFC 6381 string (the phone's codecLabel). */
function codecName(codec: string | null): string | null {
  if (!codec) return null;
  if (codec.startsWith('opus')) return 'Opus';
  if (codec.startsWith('mp4a')) return 'AAC';
  if (codec.startsWith('ec-3')) return 'E-AC-3';
  if (codec.startsWith('ac-3')) return 'AC-3';
  return codec.toUpperCase();
}

/** Whether the response carries audio URLs to fetch directly (VISIONOS does; the web clients only offer SABR). */
function hasDirectAudio(info: YT.VideoInfo): boolean {
  return !!info.streaming_data?.adaptive_formats.some(
    (f) => f.has_audio && !f.has_video && (f.url || f.signature_cipher || f.cipher),
  );
}

/** googlevideo saying no to this client, as opposed to pacing or a network blip. */
function isRefusal(error: shaka.util.Error): boolean {
  const status = error.data?.[1];
  if (error.code === shaka.util.Error.Code.BAD_HTTP_STATUS && (status === 401 || status === 403))
    return true;
  // The adapter's "Server streaming error": stream protection status 3, a token is required.
  return (
    error.code === shaka.util.Error.Code.HTTP_ERROR && error.data?.[0] === 'Server streaming error'
  );
}

function describe(error: unknown): string {
  if (error instanceof shaka.util.Error) {
    const detail = error.data?.[1];
    const status =
      typeof detail === 'number'
        ? ` HTTP ${detail}`
        : detail instanceof Error
          ? ` (${detail.message})`
          : '';
    const uri = typeof error.data?.[0] === 'string' ? ` ${error.data[0].slice(0, 80)}` : '';
    return `Shaka ${error.code}${status}${uri}`;
  }
  return error instanceof Error ? error.message : String(error);
}

type MediaFormat = NonNullable<YT.VideoInfo['streaming_data']>['adaptive_formats'][number];
async function nativeFormatUrls(
  { info, yt }: ResolvedPlayer,
  pot: string | undefined,
  include: (format: MediaFormat) => boolean,
) {
  const result = new Map<string, URL>();
  if (import.meta.env.VITE_DESKTOP !== '1') return result;
  const { mediaUrl } = await import('@/desktop/api');
  await Promise.all(
    (info.streaming_data?.adaptive_formats ?? [])
      .filter((f) => include(f) && !!(f.url || f.signature_cipher || f.cipher))
      .map(async (f) => {
        const url = new URL(await f.decipher(yt.session.player));
        url.searchParams.set('cpn', info.cpn || '');
        if (pot) url.searchParams.set('pot', pot);
        const visionos = url.searchParams.get('c') === 'VISIONOS';
        result.set(
          url.toString(),
          new URL(
            await mediaUrl(
              url.toString(),
              visionos
                ? { 'User-Agent': navigator.userAgent }
                : {
                    Origin: 'https://www.youtube.com',
                    Referer: 'https://www.youtube.com/',
                    'User-Agent': navigator.userAgent,
                  },
            ),
          ),
        );
      }),
  );
  return result;
}
