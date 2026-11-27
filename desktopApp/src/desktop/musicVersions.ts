import type { Track } from '@/data/music/types';
import { best, bestOfficialAudioForVideo, queries } from '@/data/match/trackMatcher';
/** Prefer paired catalogue audio and remember the exact original video. Failures remain retryable. */
export function musicVersion(track: Track, signal?: AbortSignal): Promise<Track | null> {
  if (signal?.aborted) return Promise.resolve(null);
  const lookup = counterpartVersion(track);
  const cancelled = () => {
    if (counterparts.get(track.videoId) === lookup) counterparts.delete(track.videoId);
  };
  signal?.addEventListener('abort', cancelled, { once: true });
  return lookup
    .then((answer) => (answer && !answer.musicVideo ? answer : null))
    .finally(() => signal?.removeEventListener('abort', cancelled));
}

const counterparts = new Map<string, Promise<Track | null>>();
/** Prefer YouTube's paired cut, then search the opposite catalogue as on mobile. */
export function counterpartVersion(track: Track): Promise<Track | null> {
  if (track.videoId.startsWith('bcsrc:') || track.videoId.startsWith('bclocal:')) {
    return Promise.resolve(null);
  }
  let answer = counterparts.get(track.videoId);
  if (answer) return answer;
  const wantAudio = Boolean(track.musicVideo);
  answer = import('@/playback/youtube/innertube')
    .then(async ({ getMusicClient }) => {
      const yt = await getMusicClient();
      const panel = await yt.music.getUpNext(track.videoId, false).catch(() => null);
      const rows = (panel?.contents ?? []) as unknown as Record<string, unknown>[];
      for (const raw of rows) {
        if (raw.type !== 'PlaylistPanelVideoWrapper') continue;
        const cuts = [raw.primary, ...((raw.counterpart as unknown[] | undefined) ?? [])].filter(
          (
            c,
          ): c is {
            type?: string;
            video_id?: string;
            title?: { toString(): string };
            author?: string;
            artists?: { name: string; channel_id?: string | null }[];
            album?: { name: string; id?: string | null };
            duration?: { seconds?: number };
            badges?: unknown[];
            thumbnail?: { url: string; width: number }[];
            endpoint?: {
              payload?: {
                watchEndpointMusicSupportedConfigs?: {
                  watchEndpointMusicConfig?: { musicVideoType?: string };
                };
              };
            };
          } =>
            !!c && typeof c === 'object' && (c as { type?: string }).type === 'PlaylistPanelVideo',
        );
        if (!cuts.some((c) => c.video_id === track.videoId)) continue;
        const other = cuts.find((c) => {
          if (!c.video_id || c.video_id === track.videoId) return false;
          const mv =
            c.endpoint?.payload?.watchEndpointMusicSupportedConfigs?.watchEndpointMusicConfig
              ?.musicVideoType;
          return mv !== undefined ? (mv === 'MUSIC_VIDEO_TYPE_ATV') === wantAudio : true;
        });
        if (!other?.video_id) continue;
        const mvType =
          other.endpoint?.payload?.watchEndpointMusicSupportedConfigs?.watchEndpointMusicConfig
            ?.musicVideoType;
        const isVideo = mvType !== undefined ? mvType !== 'MUSIC_VIDEO_TYPE_ATV' : !wantAudio;
        const thumbs = [...(other.thumbnail ?? [])].sort((a, b) => b.width - a.width);
        const linkedArtists =
          other.artists
            ?.filter((a) => a.name)
            .map((a) => ({ name: a.name, id: a.channel_id ?? null })) ?? [];
        const fallbackAuthor =
          typeof other.author === 'string' && other.author.trim() && other.author !== 'N/A'
            ? [{ name: other.author.trim(), id: null }]
            : [];
        const artists = linkedArtists.length
          ? linkedArtists
          : fallbackAuthor.length
            ? fallbackAuthor
            : track.artists;
        return {
          videoId: other.video_id,
          title: other.title?.toString() || track.title,
          artists,
          album: other.album ? { name: other.album.name, id: other.album.id ?? null } : track.album,
          durationSec: other.duration?.seconds || track.durationSec,
          explicit:
            (other.badges ?? []).some((b) => /explicit/i.test(JSON.stringify(b))) || track.explicit,
          thumbnail: thumbs[0]?.url ?? track.thumbnail,
          index: track.index,
          plays: track.plays,
          musicVideo: isVideo,
        } satisfies Track;
      }
    })
    .catch(() => null)
    .then(async (paired) => {
      const replacement = paired ?? (await searchCounterpart(track));
      if (replacement) {
        // A second switch returns to exactly the cut the listener started with.
        counterparts.set(
          replacement.videoId,
          Promise.resolve({
            ...track,
            musicVideo: !replacement.musicVideo,
          }),
        );
      } else {
        // Empty responses and transient failures must be retryable next time.
        if (counterparts.get(track.videoId) === answer) counterparts.delete(track.videoId);
      }
      return replacement;
    })
    .catch(() => {
      if (counterparts.get(track.videoId) === answer) counterparts.delete(track.videoId);
      return null;
    });
  counterparts.set(track.videoId, answer);
  if (counterparts.size > 64) counterparts.delete(counterparts.keys().next().value!);
  return answer;
}

async function searchCounterpart(track: Track): Promise<Track | null> {
  const { searchSongs, searchVideos } = await import('@/data/music/api');
  const wantVideo = !track.musicVideo;
  const target = {
    title: track.title,
    artist: track.artists.map((a) => a.name).join(', '),
    durationSec: track.durationSec,
    album: track.album?.name,
    // YouTube Music never badges videos as explicit and never badges clean tracks;
    // treat non-explicit flags as unknown so explicit songs can match their official videos.
    isExplicit: track.explicit ? true : null,
    isVideo: true,
  };
  for (const query of queries(target)) {
    const tracks = await (wantVideo ? searchVideos(query) : searchSongs(query));
    const candidates = tracks
      .filter((t) => t.videoId !== track.videoId)
      .map((t) => ({
        ...t,
        artist: t.artists.map((a) => a.name).join(', '),
        album: t.album?.name ?? null,
        explicit: t.explicit ? true : null,
      }));
    const match = best(candidates, target) ?? bestOfficialAudioForVideo(candidates, target);
    if (match) {
      return { ...tracks.find((t) => t.videoId === match.videoId)!, musicVideo: wantVideo };
    }
  }
  return null;
}
/** Positive offsets mean that the replacement has a longer introduction. */
export function waveformOffset(
  reference: Float32Array,
  replacement: Float32Array,
  framesPerSecond = 10,
) {
  let result = { offset: 0, confidence: 0 };
  const minimum = Math.min(100, reference.length, replacement.length);
  if (minimum < 20) return result;
  const range = Math.min(200, Math.floor(Math.max(reference.length, replacement.length) / 2));
  for (let lag = -range; lag <= range; lag++) {
    let n = 0,
      a = 0,
      b = 0,
      aa = 0,
      bb = 0,
      ab = 0;
    for (let i = Math.max(0, -lag); i < Math.min(reference.length, replacement.length - lag); i++) {
      const x = reference[i]!,
        y = replacement[i + lag]!;
      n++;
      a += x;
      b += y;
      aa += x * x;
      bb += y * y;
      ab += x * y;
    }
    if (n < minimum) continue;
    const denominator = Math.sqrt((n * aa - a * a) * (n * bb - b * b));
    if (denominator < 1e-9) continue;
    const correlation = (n * ab - a * b) / denominator;
    if (correlation > result.confidence)
      result = { offset: lag / framesPerSecond, confidence: correlation };
  }
  return result.confidence >= 0.7 ? result : { offset: 0, confidence: result.confidence };
}
function envelope(buffer: AudioBuffer) {
  const size = Math.floor(buffer.sampleRate / 10),
    count = Math.min(500, Math.floor(buffer.length / size)),
    values = new Float32Array(count);
  for (let frame = 0; frame < count; frame++) {
    let sum = 0;
    for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
      const samples = buffer.getChannelData(channel);
      for (let j = frame * size; j < (frame + 1) * size; j++) sum += samples[j]! * samples[j]!;
    }
    values[frame] = Math.sqrt(sum / (size * buffer.numberOfChannels));
  }
  return values;
}
export async function alignedPosition(oldId: string, newId: string, position: number) {
  if (position <= 0) return 0;
  try {
    const { fetchTrackAudio } = await import('@/playback/automix/fetchAudio');
    const timeout = new AbortController(),
      timer = setTimeout(() => timeout.abort(), 12000);
    try {
      const [a, b] = await Promise.all([
        fetchTrackAudio(oldId, timeout.signal),
        fetchTrackAudio(newId, timeout.signal),
      ]);
      const context = new OfflineAudioContext(1, 1, 8000);
      const [left, right] = await Promise.all([
        context.decodeAudioData(a.bytes),
        context.decodeAudioData(b.bytes),
      ]);
      return Math.max(
        0,
        Math.min(
          right.duration - 0.1,
          position + waveformOffset(envelope(left), envelope(right)).offset,
        ),
      );
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return position;
  }
}
