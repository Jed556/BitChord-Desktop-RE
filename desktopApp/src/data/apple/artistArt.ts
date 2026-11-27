import { computed, effect, observe, read, state, type Value } from '@/lib/reactivity.svelte';
import { useQuery } from '@/lib/query';
import { requestHostAccess, useHostAccess } from '@/extension/useHostAccess';
import { lyricsGet, onGranted, onUngrantedChange, ungrantedOrigins, urlWith } from '@/lyrics/http';
import { queryClient } from '@/lib/queryClient';
import {
  normalized,
  num,
  obj,
  parse,
  parseArtistPage,
  str,
  type AppleArtistArt,
  type Json,
} from './artistPage';
import { useAppleSettings } from './motionArt';
import { appleWebToken } from './webToken';

export type { AppleArtistArt };

/**
 * The artist's music.apple.com page, found by exact name. The phone asks the
 * iTunes search API; a page may not be allowed to read it, so Apple's own
 * catalogue search (the web player's token, through the extension) stands in.
 * A search happily returns somebody else, so only an answer with the very
 * name asked for is taken. Null when there is no such artist; throws when
 * Apple couldn't be asked, so a miss from a network hiccup isn't remembered.
 */
async function artistPageUrl(name: string): Promise<string | null> {
  const key = normalized(name);
  const itunes = await lyricsGet(
    urlWith('https://itunes.apple.com/search', { term: name, entity: 'musicArtist', limit: 5 }),
  );
  if (itunes) {
    const results = (obj(parse(itunes))?.results as Json[] | undefined) ?? [];
    const hit = results.find((r) => normalized(str(r.artistName)) === key);
    if (!hit) return null;
    // The link carries the artist's slug; the bare id answers with a redirect to it.
    const link = str(hit.artistLinkUrl).split('?')[0];
    return (
      link || (num(hit.artistId) ? `https://music.apple.com/us/artist/${num(hit.artistId)}` : null)
    );
  }

  const token = await appleWebToken();
  if (!token) throw new Error('Apple Music is out of reach');
  const search = await lyricsGet(
    urlWith('https://amp-api.music.apple.com/v1/catalog/us/search', {
      term: name,
      types: 'artists',
      limit: 5,
      l: 'en-US',
    }),
    { route: 'extension', headers: { Authorization: `Bearer ${token}` } },
  );
  if (!search) throw new Error('Apple Music search failed');
  const artists =
    (obj(obj(obj(parse(search))?.results)?.artists)?.data as Json[] | undefined) ?? [];
  const hit = artists.find((a) => normalized(str(obj(a.attributes)?.name)) === key);
  return hit ? str(obj(hit.attributes)?.url).split('?')[0] || null : null;
}

export async function fetchAppleArtistArt(name: string): Promise<AppleArtistArt | null> {
  if (!normalized(name)) return null;
  const page = await artistPageUrl(name);
  if (!page) return null;
  const html = await lyricsGet(page, { route: 'extension' });
  if (!html) throw new Error('Apple Music artist page out of reach');
  return parseArtistPage(html);
}

// Apple's hosts are optional extension permissions: once one is allowed, the lookups it refused run again.
onGranted(() => void queryClient.invalidateQueries({ queryKey: ['apple', 'artist-art'] }));

export const APPLE_ORIGINS = ['https://music.apple.com', 'https://amp-api.music.apple.com'];

/**
 * The Apple hosts the extension refused (ungrantedOrigins, filled by
 * lyricsGet): the artist page offers to allow them. Empty until a lookup
 * has actually been refused.
 */
export function useUngrantedAppleOrigins() {
  const origins = state(APPLE_ORIGINS.filter((origin) => ungrantedOrigins.has(origin)));
  effect(() =>
    onUngrantedChange(() => {
      origins.current = APPLE_ORIGINS.filter((origin) => ungrantedOrigins.has(origin));
    }),
  );
  return computed(() => origins.current);
}

/** Opens the extension's permission page for both Apple hosts. */
export function requestAppleAccess(): void {
  requestHostAccess(APPLE_ORIGINS);
}

/** Whether the extension may reach both Apple hosts, for Settings. No Apple Music account is involved. */
export function useAppleAccess() {
  return useHostAccess(APPLE_ORIGINS);
}

/**
 * Apple's header art for [name]. Null until (and unless) it arrives: the
 * YouTube header stands in meanwhile, and stays when Apple has nothing.
 */
export function useAppleArtistArt(input: Value<string | null | undefined>) {
  const settings = observe(useAppleSettings);
  const query = useQuery(() => ({
    queryKey: ['apple', 'artist-art', normalized(read(input) ?? '')],
    queryFn: () => fetchAppleArtistArt(read(input)!),
    enabled: settings.current.artistArt && !!normalized(read(input) ?? ''),
    staleTime: Infinity,
    gcTime: 60 * 60_000,
    retry: false,
  }));
  return computed(() => (settings.current.artistArt ? (query.data ?? null) : null));
}
