import { invoke, nativeJson } from './api';

interface SaavnSong {
  id?: string;
  title?: string;
  image?: string;
  explicit_content?: string | boolean | number;
  more_info?: {
    album?: string;
    duration?: string | number;
    encrypted_media_url?: string;
    '320kbps'?: string | boolean;
    artistMap?: { primary_artists?: { name?: string }[] };
  };
}

// Same first-party endpoints and catalogue preferences as upstream v1.9.
async function request<T>(call: string, params: Record<string, string>): Promise<T> {
  const url = new URL('https://www.jiosaavn.com/api.php');
  url.search = new URLSearchParams({
    __call: call,
    _format: 'json',
    _marker: '0',
    api_version: '4',
    ctx: 'android',
    ...params,
  }).toString();
  return nativeJson<T>(url.toString(), {
    headers: {
      Accept: 'application/json',
      // Match Android's catalogue request; without these, international
      // recordings can disappear from search even when their streams exist.
      'X-Forwarded-For': '49.36.0.1',
      'X-Real-IP': '49.36.0.1',
      'Accept-Language': 'en-IN,en;q=0.9',
      Cookie: 'explicit_content=1',
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
    },
  });
}

function text(value: string = ''): string {
  const node = document.createElement('textarea');
  node.innerHTML = value;
  return node.value;
}

function explicit(song: SaavnSong): boolean {
  return ['1', 'true'].includes(String(song.explicit_content).toLowerCase());
}

export async function searchJioSaavn(query: string): Promise<Record<string, unknown>[]> {
  const response = await request<{ results?: SaavnSong[] }>('search.getResults', {
    q: query,
    p: '1',
    n: '10',
  });
  return (response.results ?? [])
    .filter((song) => song.id && song.title)
    .sort((a, b) => Number(explicit(b)) - Number(explicit(a)))
    .map((song) => ({
      id: song.id,
      title: text(song.title),
      artist:
        (song.more_info?.artistMap?.primary_artists ?? [])
          .map((artist) => text(artist.name))
          .filter(Boolean)
          .join(', ') || 'Unknown Artist',
      album: text(song.more_info?.album),
      duration: Number(song.more_info?.duration) || null,
      explicit: explicit(song),
      artworkURL: song.image?.replace(/^http:/, 'https:').replace(/150x150|50x50/g, '500x500'),
      format: 'aac',
      audioQuality: 'HIGH',
    }));
}

/** Only rewrite a known rendition when the catalogue actually offers 320 kbps. */
export function bestJioSaavnStream(url: string, supports320: boolean) {
  const parsed = new URL(url);
  if (!['http:', 'https:'].includes(parsed.protocol))
    throw new Error('Invalid JioSaavn stream URL');
  const rendition = /_(48|96|160|320)\.(mp4|aac|mp3)(?=[?#]|$)/i.exec(url);
  const bitrate = rendition ? (supports320 ? 320 : Number(rendition[1])) : null;
  if (bitrate !== null && bitrate <= 96)
    throw new Error('JioSaavn only offered a low bitrate rendition');
  const extension = rendition?.[2]?.toLowerCase();
  return {
    url: supports320 && rendition ? url.replace(rendition[0], `_320.${rendition[2]}`) : url,
    codec: extension === 'mp3' ? 'mp3' : 'aac',
    container: extension === 'mp3' ? 'mp3' : extension === 'aac' ? 'aac' : 'mp4',
    bitrate,
    quality: 'HIGH',
    mimeType: extension === 'mp3' ? 'audio/mpeg' : extension === 'aac' ? 'audio/aac' : 'audio/mp4',
  };
}

export async function streamJioSaavn(id: string): Promise<Record<string, unknown>> {
  const response = await request<Record<string, unknown>>('song.getDetails', { pids: id });
  const song = (Array.isArray(response.songs) ? response.songs[0] : response[id]) as
    SaavnSong | undefined;
  const encrypted = song?.more_info?.encrypted_media_url;
  if (!encrypted) throw new Error('JioSaavn returned no stream for this song');
  const url = await invoke<string>('desktop_jiosaavn_decrypt', { encrypted });
  return bestJioSaavnStream(url, String(song?.more_info?.['320kbps']).toLowerCase() === 'true');
}
