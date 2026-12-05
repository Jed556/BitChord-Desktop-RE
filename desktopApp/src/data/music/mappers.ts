import type { RawNode, YTMusic, YTNodes } from 'youtubei.js/web';
import type {
  AlbumPage,
  AlbumRef,
  ArtistPage,
  ArtistRef,
  BrowseLink,
  BrowsePage,
  Category,
  CategoryGroup,
  HeaderInfo,
  ItemKind,
  MusicItem,
  PlaylistPage,
  SearchResults,
  Shelf,
  ShelfLayout,
  Suggestions,
  Track,
  WatchTarget,
} from './types';

// YouTube.js node → view model. Every function tolerates missing fields: a
// node YouTube stops sending becomes an empty value, never a thrown error,
// and the fixture tests (mappers.test.ts) catch a mapping that goes empty.

type AnyNode = { type: string } & Record<string, unknown>;
type Thumb = { url: string; width: number; height: number };
type TextLike = { text?: string; runs?: { text: string; bold?: boolean }[] } | undefined | null;

const text = (value: TextLike | string | undefined): string =>
  typeof value === 'string' ? value : (value?.text ?? '').trim();

function largest(thumbs: Thumb[] | undefined | null): string | null {
  if (!thumbs?.length) return null;
  return [...thumbs].sort((a, b) => (b.width ?? 0) - (a.width ?? 0))[0]?.url ?? null;
}

function thumbnailOf(node: { thumbnail?: unknown }): string | null {
  const t = node.thumbnail as { contents?: Thumb[] } | Thumb[] | null | undefined;
  if (!t) return null;
  return largest(Array.isArray(t) ? t : t.contents);
}

function isWide(node: { thumbnail?: unknown }): boolean {
  const t = node.thumbnail as { contents?: Thumb[] } | Thumb[] | null | undefined;
  const first = (Array.isArray(t) ? t : t?.contents)?.[0];
  return !!first && first.width > first.height * 1.2;
}

function explicitOf(badges: unknown): boolean {
  if (!Array.isArray(badges)) return false;
  return badges.some(
    (b: { label?: string; icon_type?: string }) =>
      /explicit/i.test(b?.label ?? '') || /EXPLICIT/.test(b?.icon_type ?? ''),
  );
}

function linkOf(endpoint: unknown): BrowseLink | null {
  const payload = (endpoint as { payload?: { browseId?: string; params?: string } } | undefined)
    ?.payload;
  return payload?.browseId ? { browseId: payload.browseId, params: payload.params ?? null } : null;
}

function artistsOf(
  list: { name: string; channel_id?: string | undefined }[] | undefined,
): ArtistRef[] {
  return (list ?? [])
    .filter((a) => a.name)
    .map((a) => ({ name: a.name, id: a.channel_id ?? null }));
}

type EndpointLike = {
  payload?: {
    browseId?: string;
    videoId?: string;
    watchEndpointMusicSupportedConfigs?: {
      watchEndpointMusicConfig?: { musicVideoType?: string };
    };
  };
};

type RunLike = {
  text?: string;
  endpoint?: EndpointLike;
};

const TYPE_WORDS = new Set([
  'song',
  'video',
  'album',
  'single',
  'ep',
  'playlist',
  'artist',
  'podcast',
  'episode',
  'profile',
  'station',
  'audiobook',
]);
const DURATION_TEXT = /^\d+(?::[0-5]\d)+$/;
const TALLY_TEXT =
  /\b(views|plays|likes|subscribers|listeners|watching|songs|tracks|videos|albums|episodes)\b/i;
const BARE_COUNT = /^\d[\d.,]*[KMBT]?$/i;
const YEAR_TEXT = /^(19|20)\d{2}$/;
const ARTIST_SEP_RUN = /^[,&/;·|、，×\s]+$|^\s*(?:and|x|vs\.?|feat\.?|ft\.?|featuring|with)\s*$/i;
const NON_TRACK_TYPES = new Set([
  'album',
  'playlist',
  'artist',
  'library_artist',
  'non_music_track',
  'podcast_show',
]);

function parseDurationText(raw: string | undefined): number | null {
  const s = (raw ?? '').trim();
  if (!DURATION_TEXT.test(s)) return null;
  let total = 0;
  for (const part of s.split(':')) {
    total = total * 60 + Number.parseInt(part, 10);
  }
  return total > 0 ? total : null;
}

/**
 * Extracts all credited artists from flex_columns[1] runs, including unlinked
 * artist names that youtubei.js drops on video rows and official-source music rows.
 */
function artistsFromFlexRuns(node: YTNodes.MusicResponsiveListItem): ArtistRef[] {
  const runs = (node.flex_columns?.[1]?.title as { runs?: RunLike[] } | undefined)?.runs;
  if (!runs?.length) return [];
  const segments: RunLike[][] = [[]];
  for (const run of runs) {
    if ((run.text ?? '').trim() === '•') {
      segments.push([]);
    } else {
      segments[segments.length - 1]!.push(run);
    }
  }
  const candidates = segments.filter((seg) => {
    if (!seg.length) return false;
    const hasAlbumLink = seg.some((r) => {
      const id = r.endpoint?.payload?.browseId;
      return id?.startsWith('MPREb_') || id?.startsWith('OLAK5uy_') || id?.startsWith('FEmusic_');
    });
    if (hasAlbumLink) return false;
    const joined = seg
      .map((r) => r.text ?? '')
      .join('')
      .trim();
    if (!joined) return false;
    if (TYPE_WORDS.has(joined.toLowerCase())) return false;
    if (DURATION_TEXT.test(joined) || TALLY_TEXT.test(joined) || BARE_COUNT.test(joined) || YEAR_TEXT.test(joined)) {
      return false;
    }
    return true;
  });
  const artistSeg =
    candidates.find((seg) => seg.some((r) => r.endpoint?.payload?.browseId?.startsWith('UC'))) ??
    candidates[0];
  if (!artistSeg) return [];
  const out: ArtistRef[] = [];
  for (const run of artistSeg) {
    const raw = run.text ?? '';
    const trimmed = raw.trim();
    if (!trimmed || ARTIST_SEP_RUN.test(raw)) continue;
    const browseId = run.endpoint?.payload?.browseId;
    out.push({
      name: trimmed,
      id: browseId?.startsWith('UC') ? browseId : null,
    });
  }
  return out;
}

function durationFromFlexOrFixed(node: YTNodes.MusicResponsiveListItem): number | null {
  const fixed = parseDurationText(text(node.fixed_columns?.[0]?.title));
  if (fixed !== null) return fixed;
  const runs = (node.flex_columns?.[1]?.title as { runs?: RunLike[] } | undefined)?.runs ?? [];
  for (let i = runs.length - 1; i >= 0; i--) {
    const parsed = parseDurationText(runs[i]?.text);
    if (parsed !== null) return parsed;
  }
  return null;
}

function kindOf(itemType: string | undefined, id: string | undefined): ItemKind {
  switch (itemType) {
    case 'song':
      return 'song';
    case 'video':
      return 'video';
    case 'album':
      return 'album';
    case 'playlist':
      return 'playlist';
    case 'artist':
    case 'library_artist':
      return 'artist';
    case 'non_music_track':
      return 'episode';
    case 'podcast_show':
      return 'podcast';
  }
  if (id?.startsWith('MPREb_')) return 'album';
  if (id?.startsWith('VL') || id?.startsWith('PL')) return 'playlist';
  if (id?.startsWith('UC')) return 'artist';
  return 'unknown';
}

/** The second line, as YouTube's own subtitle where it has one, else built from the parts. */
function subtitleFor(
  kind: ItemKind,
  artists: ArtistRef[],
  album: AlbumRef | null,
  given: string,
  extra: string | undefined,
) {
  if (given) return given;
  const names = artists.map((a) => a.name).join(', ');
  if (kind === 'song') return [names, album?.name].filter(Boolean).join(' • ');
  if (kind === 'video') return [names, extra].filter(Boolean).join(' • ');
  return names;
}

export function mapResponsiveItem(node: YTNodes.MusicResponsiveListItem): MusicItem | null {
  // Library artist rows have no id of their own in YouTube.js, only a link to
  // MPLAUC…, the library's view of the UC… channel; they open as the artist.
  const linked = linkOf(node.endpoint)?.browseId;
  const id = node.id ?? (linked?.startsWith('MPLAUC') ? linked.slice(4) : linked);
  if (!id) return null;
  const kind = kindOf(node.item_type, id);
  const artists = artistsOf(
    node.artists ?? node.authors ?? (node.author ? [node.author] : undefined),
  );
  const album: AlbumRef | null = node.album
    ? { name: node.album.name, id: node.album.id ?? null }
    : null;
  const title = (kind === 'artist' ? node.name : undefined) ?? node.title ?? node.name ?? '';
  return {
    kind,
    id,
    title,
    subtitle: subtitleFor(kind, artists, album, text(node.subtitle), node.views),
    artists,
    album,
    thumbnail: thumbnailOf(node),
    wide: kind === 'video' || isWide(node),
    durationSec: node.duration?.seconds ?? null,
    explicit: explicitOf(node.badges),
  };
}

export function mapTwoRowItem(node: YTNodes.MusicTwoRowItem): MusicItem | null {
  const id =
    node.id ??
    linkOf(node.endpoint)?.browseId ??
    (node.endpoint?.payload as { videoId?: string })?.videoId;
  if (!id) return null;
  const kind = kindOf(node.item_type, id);
  const artists = artistsOf(node.artists ?? (node.author ? [node.author] : undefined));
  return {
    kind,
    id,
    title: text(node.title),
    subtitle: text(node.subtitle),
    artists,
    album: null,
    thumbnail: thumbnailOf(node),
    wide: isWide(node),
    durationSec: null,
    explicit: explicitOf(node.badges),
  };
}

export function mapItem(node: unknown): MusicItem | null {
  const n = node as AnyNode | null;
  if (n?.type === 'MusicResponsiveListItem')
    return mapResponsiveItem(n as unknown as YTNodes.MusicResponsiveListItem);
  if (n?.type === 'MusicTwoRowItem') return mapTwoRowItem(n as unknown as YTNodes.MusicTwoRowItem);
  return null;
}

function setVideoIdOf(node: unknown): string | null {
  const n = node as any;
  if (!n) return null;
  if (typeof n.playlistItemData?.playlistSetVideoId === 'string') return n.playlistItemData.playlistSetVideoId;
  if (typeof n.endpoint?.payload?.playlistSetVideoId === 'string') return n.endpoint.payload.playlistSetVideoId;
  const overlayEndpoint = n.overlay?.content?.endpoint;
  if (typeof overlayEndpoint?.payload?.playlistSetVideoId === 'string') return overlayEndpoint.payload.playlistSetVideoId;
  const titleEndpoint = n.flex_columns?.[0]?.title?.runs?.[0]?.endpoint;
  if (typeof titleEndpoint?.payload?.playlistSetVideoId === 'string') return titleEndpoint.payload.playlistSetVideoId;
  if (typeof n.playlistSetVideoId === 'string') return n.playlistSetVideoId;
  if (typeof n.setVideoId === 'string') return n.setVideoId;
  const menuItems = n.menu?.items ?? [];
  for (const item of menuItems) {
    const actions = item?.endpoint?.payload?.actions ?? item?.endpoint?.payload?.playlistEditEndpoint?.actions;
    if (Array.isArray(actions)) {
      const remove = actions.find((a: any) => a?.action === 'ACTION_REMOVE_VIDEO');
      if (typeof remove?.setVideoId === 'string') return remove.setVideoId;
    }
  }
  return null;
}

export function mapTrack(node: unknown): Track | null {
  const n = node as YTNodes.MusicResponsiveListItem;
  if ((n as unknown as AnyNode)?.type !== 'MusicResponsiveListItem') return null;
  if (n.item_type && NON_TRACK_TYPES.has(n.item_type)) return null;
  if (!n.id && linkOf(n.endpoint)) return null;
  const rawEndpoint = n.endpoint as EndpointLike | undefined;
  const overlayEndpoint = (n.overlay as { content?: { endpoint?: EndpointLike } } | null | undefined)
    ?.content?.endpoint;
  const titleEndpoint = (
    n.flex_columns?.[0]?.title as { runs?: { endpoint?: EndpointLike }[] } | undefined
  )?.runs?.[0]?.endpoint;
  const videoId =
    n.id ||
    rawEndpoint?.payload?.videoId ||
    overlayEndpoint?.payload?.videoId ||
    titleEndpoint?.payload?.videoId;
  if (!videoId) return null;
  const mvType =
    rawEndpoint?.payload?.watchEndpointMusicSupportedConfigs?.watchEndpointMusicConfig
      ?.musicVideoType ??
    overlayEndpoint?.payload?.watchEndpointMusicSupportedConfigs?.watchEndpointMusicConfig
      ?.musicVideoType ??
    titleEndpoint?.payload?.watchEndpointMusicSupportedConfigs?.watchEndpointMusicConfig
      ?.musicVideoType;
  const directArtists = artistsOf(
    n.artists ?? n.authors ?? (n.author ? [n.author] : undefined),
  );
  const flexArtists = artistsFromFlexRuns(n);
  const artists = flexArtists.length >= directArtists.length && flexArtists.length > 0
    ? flexArtists
    : directArtists;
  const index = Number.parseInt(text(n.index), 10);
  const plays = n.flex_columns?.map((c) => text(c.title)).find((t) => /\b(plays|views)$/i.test(t));
  return {
    videoId,
    setVideoId: setVideoIdOf(node),
    title: n.title || text(n.flex_columns?.[0]?.title),
    artists,
    album: n.album ? { name: n.album.name, id: n.album.id ?? null } : null,
    durationSec: n.duration?.seconds ?? durationFromFlexOrFixed(n),
    explicit: explicitOf(n.badges),
    thumbnail: thumbnailOf(n),
    index: Number.isFinite(index) ? index : null,
    plays: plays ?? n.views ?? null,
    musicVideo:
      n.item_type === 'video' ||
      (n.item_type !== 'song' && mvType !== undefined && mvType !== 'MUSIC_VIDEO_TYPE_ATV'),
  };
}

/** Which layout a shelf of these items gets (report §2). */
function layoutFor(items: MusicItem[], fromList: boolean): ShelfLayout {
  if (!items.length) return 'square';
  const first = items[0]!;
  if (fromList && (first.kind === 'song' || first.kind === 'video')) return 'tracks';
  if (items.every((i) => i.kind === 'artist')) return 'circle';
  if (items.filter((i) => i.wide).length > items.length / 2) return 'video';
  return 'square';
}

export function mapShelf(node: unknown): Shelf | null {
  const n = node as AnyNode;
  if (n?.type === 'MusicCarouselShelf') {
    const shelf = n as unknown as YTNodes.MusicCarouselShelf;
    const items = shelf.contents.map(mapItem).filter((i): i is MusicItem => !!i);
    if (!items.length) return null;
    const fromList = shelf.contents[0]?.type === 'MusicResponsiveListItem';
    return {
      title: text(shelf.header?.title),
      strapline: text(shelf.header?.strapline) || null,
      layout: layoutFor(items, fromList),
      items,
      seeAll: linkOf(shelf.header?.more_content?.endpoint),
    };
  }
  if (n?.type === 'MusicShelf') {
    const shelf = n as unknown as YTNodes.MusicShelf;
    const items = shelf.contents.map(mapItem).filter((i): i is MusicItem => !!i);
    if (!items.length) return null;
    return {
      title: text(shelf.title),
      strapline: null,
      layout: layoutFor(items, true),
      items,
      seeAll: linkOf(shelf.endpoint) ?? linkOf(shelf.bottom_button?.endpoint),
    };
  }
  return null;
}

export function mapShelves(sections: readonly unknown[] | undefined): Shelf[] {
  return (sections ?? []).map(mapShelf).filter((s): s is Shelf => !!s && !!s.title);
}

// ---- Pages ---------------------------------------------------------------------

function gridItems(value: unknown, items: RawNode[]): void {
  if (!value || typeof value !== 'object') return;
  if ('musicResponsiveListItemRenderer' in value || 'musicTwoRowItemRenderer' in value) {
    items.push(value);
    return;
  }
  for (const child of Object.values(value)) gridItems(child, items);
}

/** HomeFeed casts the whole list to two shelf types. Read each shelf independently
 * so a new YouTube layout can't discard its neighbours or the continuation. */
export async function mapHome(sections: RawNode[] | undefined): Promise<Shelf[]> {
  const { Parser } = await import('youtubei.js/web');
  const shelves: Shelf[] = [];
  for (const section of sections ?? []) {
    let renderer = section;
    const grid =
      section?.musicGridCarouselShelfViewModel ?? section?.musicGridCarouselShelfRenderer;
    if (grid) {
      const contents: RawNode[] = [];
      gridItems(grid.items ?? grid.contents, contents);
      if (!contents.length) continue;
      const header = grid.header?.sectionHeaderViewModel;
      const title = header?.headline ?? header?.title ?? grid.title;
      renderer = {
        musicCarouselShelfRenderer: {
          contents,
          header: grid.header?.musicCarouselShelfBasicHeaderRenderer
            ? grid.header
            : {
                musicCarouselShelfBasicHeaderRenderer: {
                  title: title?.content ? { simpleText: title.content } : title,
                },
              },
        },
      };
    } else if (!section?.musicCarouselShelfRenderer && !section?.musicShelfRenderer) {
      continue;
    }
    const shelf = mapShelf(Parser.parseItem(renderer));
    if (shelf?.title) shelves.push(shelf);
  }
  return shelves;
}

/** The "Add to Library" toggle among a header's buttons: a ToggleButton whose endpoint likes a playlist. */
function libraryToggle(
  header: YTNodes.MusicResponsiveHeader | null | undefined,
): HeaderInfo['library'] {
  for (const button of (header?.buttons ?? []) as unknown as AnyNode[]) {
    if (button.type !== 'ToggleButton') continue;
    const target = (endpoint: unknown) =>
      (endpoint as { payload?: { target?: { playlistId?: string } } } | undefined)?.payload?.target
        ?.playlistId;
    const playlistId = target(button.endpoint) ?? target(button.toggled_endpoint);
    if (playlistId) return { playlistId, saved: button.is_toggled === true };
  }
  return null;
}

function headerInfo(header: YTNodes.MusicResponsiveHeader | null | undefined): HeaderInfo {
  const strapline = header?.strapline_text_one as unknown as
    { text?: string; runs?: { text: string; endpoint?: unknown }[] } | undefined;
  const artists: ArtistRef[] = (strapline?.runs ?? [])
    .filter((run) => run.text.trim() && !/^[•,&]$|^ (•|&) $/.test(run.text.trim()))
    .map((run) => ({ name: run.text.trim(), id: linkOf(run.endpoint)?.browseId ?? null }))
    .filter((a) => a.name !== '•' && a.name !== ',' && a.name !== '&');
  return {
    title: text(header?.title),
    subtitle: text(header?.subtitle),
    meta: text(header?.second_subtitle),
    description: text(header?.description?.description as TextLike) || null,
    thumbnail: thumbnailOf(header ?? {}),
    artists,
    explicit: explicitOf(header?.subtitle_badge),
    library: libraryToggle(header),
  };
}

export function mapAlbum(
  id: string,
  album: Pick<YTMusic.Album, 'header' | 'contents' | 'sections' | 'url'>,
): AlbumPage {
  const listId = album.url ? new URL(album.url).searchParams.get('list') : null;
  return {
    id,
    ...headerInfo(album.header as YTNodes.MusicResponsiveHeader | undefined),
    tracks: album.contents.map(mapTrack).filter((t): t is Track => !!t),
    playlistId: listId,
    more: mapShelves(album.sections),
  };
}

export function mapPlaylist(
  id: string,
  playlist: { header?: unknown; items: readonly unknown[] },
): PlaylistPage {
  const rawHeader = playlist.header as any;
  const header =
    rawHeader?.type === 'MusicResponsiveHeader'
      ? rawHeader
      : rawHeader?.type === 'MusicEditablePlaylistDetailHeader'
        ? rawHeader.header
        : undefined;
  const isEditable =
    rawHeader?.type === 'MusicEditablePlaylistDetailHeader' ||
    rawHeader?.edit_header != null ||
    Boolean(
      rawHeader?.menu?.items?.some(
        (item: any) =>
          item.icon_type === 'EDIT' ||
          item.icon_type === 'DELETE' ||
          item.endpoint?.payload?.actions?.some((a: any) =>
            a?.action === 'ACTION_REMOVE_VIDEO',
          ),
      ),
    ) ||
    playlist.items.some((item: any) =>
      item &&
      (item as any).menu?.items?.some(
        (m: any) =>
          m.icon_type === 'REMOVE_FROM_PLAYLIST' ||
          m.endpoint?.payload?.actions?.some((a: any) => a?.action === 'ACTION_REMOVE_VIDEO'),
      ),
    );
  const info = headerInfo(header?.type === 'MusicResponsiveHeader' ? header : undefined);
  return {
    id,
    ...info,
    editable: isEditable,
    tracks: playlist.items.map(mapTrack).filter((t): t is Track => !!t),
  };
}

export function mapPlaylistTracks(items: readonly unknown[]): Track[] {
  return items.map(mapTrack).filter((t): t is Track => !!t);
}

function decodeParams(params: string | null | undefined): string | null {
  if (!params) return null;
  try {
    return decodeURIComponent(params);
  } catch {
    return params;
  }
}

function headerWatchTarget(
  header: unknown,
  parsedKey: 'start_radio_button' | 'play_button',
  rawKey: 'startRadioButton' | 'playButton',
): WatchTarget | null {
  const h = header as Record<string, unknown> | null | undefined;
  if (!h) return null;
  const parsed = h[parsedKey] as
    | { endpoint?: { payload?: { playlistId?: string; videoId?: string; params?: string } } }
    | null
    | undefined;
  const payload = parsed?.endpoint?.payload;
  if (payload?.playlistId) {
    return {
      playlistId: payload.playlistId,
      videoId: payload.videoId ?? null,
      params: decodeParams(payload.params),
    };
  }
  const raw = (h[rawKey] as
    | {
        buttonRenderer?: {
          navigationEndpoint?: {
            watchEndpoint?: { playlistId?: string; videoId?: string; params?: string };
          };
        };
      }
    | null
    | undefined)?.buttonRenderer?.navigationEndpoint?.watchEndpoint;
  if (raw?.playlistId) {
    return {
      playlistId: raw.playlistId,
      videoId: raw.videoId ?? null,
      params: decodeParams(raw.params),
    };
  }
  return null;
}

export function mapArtist(
  id: string,
  artist: Pick<YTMusic.Artist, 'header' | 'sections'>,
): ArtistPage {
  const header = artist.header as
    | (YTNodes.MusicImmersiveHeader | YTNodes.MusicVisualHeader)
    | undefined;
  const sections = artist.sections as unknown as AnyNode[];
  const topShelf = sections.find((s) => s.type === 'MusicShelf') as YTNodes.MusicShelf | undefined;
  const subscribe = (header as YTNodes.MusicImmersiveHeader | undefined)?.subscription_button as
    | { subscriber_count?: TextLike; short_subscriber_count?: TextLike }
    | null
    | undefined;
  const monthlyRaw = (header as unknown as { monthly_listener_count?: TextLike; monthlyListenerCount?: TextLike } | undefined);
  const subscriberCountText =
    text(subscribe?.subscriber_count) || text(subscribe?.short_subscriber_count) || null;
  const monthlyListenerCount =
    text(monthlyRaw?.monthly_listener_count) || text(monthlyRaw?.monthlyListenerCount) || null;
  return {
    id,
    name: text(header?.title),
    description: header && 'description' in header ? text(header.description) || null : null,
    heroImage: thumbnailOf(header ?? {}),
    audience: subscriberCountText,
    subscriberCountText,
    monthlyListenerCount,
    radio: headerWatchTarget(header, 'start_radio_button', 'startRadioButton'),
    shuffle: headerWatchTarget(header, 'play_button', 'playButton'),
    topSongs: (topShelf?.contents ?? []).map(mapTrack).filter((t): t is Track => !!t),
    topSongsSeeAll: linkOf(topShelf?.endpoint) ?? linkOf(topShelf?.bottom_button?.endpoint),
    shelves: mapShelves(sections.filter((s) => s.type !== 'MusicShelf')),
  };
}

/**
 * YouTube Music's search page is a top-result card followed by single-item
 * sections of every kind, interleaved. Apple groups results by kind, so they
 * are grouped here, in the order YouTube ranked them.
 */
export function mapSearch(search: { contents?: readonly unknown[] | null }): SearchResults {
  const results: SearchResults = {
    top: [],
    songs: [],
    artists: [],
    albums: [],
    playlists: [],
    videos: [],
  };
  const seen = new Set<string>();
  const add = (item: MusicItem | null) => {
    if (!item || seen.has(item.id)) return;
    seen.add(item.id);
    const bucket =
      item.kind === 'song'
        ? results.songs
        : item.kind === 'artist'
          ? results.artists
          : item.kind === 'album'
            ? results.albums
            : item.kind === 'playlist'
              ? results.playlists
              : item.kind === 'video'
                ? results.videos
                : null;
    bucket?.push(item);
  };

  for (const section of (search.contents ?? []) as AnyNode[]) {
    if (section.type === 'MusicCardShelf') {
      const card = section as unknown as YTNodes.MusicCardShelf;
      const link = linkOf(card.on_tap);
      const videoId = (card.on_tap?.payload as { videoId?: string } | undefined)?.videoId;
      const id = link?.browseId ?? videoId;
      if (id) {
        const subtitle = text(card.subtitle);
        const kind = kindOf(
          /^Artist/i.test(subtitle)
            ? 'artist'
            : /^Album|^Single|^EP/i.test(subtitle)
              ? 'album'
              : /^Playlist/i.test(subtitle)
                ? 'playlist'
                : videoId
                  ? /^Video/i.test(subtitle)
                    ? 'video'
                    : 'song'
                  : undefined,
          id,
        );
        const item: MusicItem = {
          kind,
          id,
          title: text(card.title),
          subtitle,
          artists: [],
          album: null,
          thumbnail: thumbnailOf(card),
          wide: false,
          durationSec: null,
          explicit: explicitOf(card.subtitle_badges),
        };
        results.top.push(item);
        add(item);
      }
      for (const inner of card.contents ?? []) add(mapItem(inner));
      continue;
    }
    for (const node of (section.contents as unknown[] | undefined) ?? []) add(mapItem(node));
  }

  // Apple's Top Results: the card, then the leading result of each kind.
  for (const group of [results.songs, results.albums, results.artists, results.playlists]) {
    const first = group.find((i) => !results.top.some((t) => t.id === i.id));
    if (first && results.top.length < 6) results.top.push(first);
  }
  return results;
}

export function mapSuggestions(sections: readonly unknown[]): Suggestions {
  const out: Suggestions = { queries: [], items: [] };
  for (const section of sections as AnyNode[]) {
    for (const node of (section.contents as AnyNode[] | undefined) ?? []) {
      if (node.type === 'SearchSuggestion') {
        const suggestion = (node as unknown as YTNodes.SearchSuggestion).suggestion as unknown as {
          text?: string;
          runs?: { text: string; bold?: boolean }[];
        };
        const runs = suggestion.runs ?? [{ text: suggestion.text ?? '', bold: false }];
        // YouTube bolds the part that was typed.
        const typed = runs
          .filter((r) => r.bold)
          .map((r) => r.text)
          .join('');
        const rest = runs
          .filter((r) => !r.bold)
          .map((r) => r.text)
          .join('');
        out.queries.push({ text: suggestion.text ?? typed + rest, typed, rest });
      } else {
        const item = mapItem(node);
        if (item) out.items.push(item);
      }
    }
  }
  return out;
}

/** ARGB integer (YouTube's stripe colour) → CSS. */
export function argbToCss(argb: number): string {
  const r = (argb >>> 16) & 0xff;
  const g = (argb >>> 8) & 0xff;
  const b = argb & 0xff;
  return `rgb(${r}, ${g}, ${b})`;
}

/**
 * Moods & genres, from the raw browse response: YouTube.js drops the stripe
 * colour each button carries, and it's what colours the tiles.
 */
export function mapCategories(raw: unknown): CategoryGroup[] {
  const groups: CategoryGroup[] = [];
  const walk = (node: unknown) => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node !== 'object') return;
    const grid = (node as Record<string, unknown>).gridRenderer as
      | {
          header?: { gridHeaderRenderer?: { title?: { runs?: { text: string }[] } } };
          items?: unknown[];
        }
      | undefined;
    if (grid?.items) {
      const categories: Category[] = [];
      for (const entry of grid.items) {
        const button = (entry as { musicNavigationButtonRenderer?: Record<string, unknown> })
          .musicNavigationButtonRenderer as
          | {
              buttonText?: { runs?: { text: string }[] };
              solid?: { leftStripeColor?: number };
              clickCommand?: { browseEndpoint?: { browseId?: string; params?: string } };
            }
          | undefined;
        const browse = button?.clickCommand?.browseEndpoint;
        if (!button || !browse?.browseId) continue;
        categories.push({
          title: button.buttonText?.runs?.map((r) => r.text).join('') ?? '',
          color: argbToCss(button.solid?.leftStripeColor ?? 0xff444444),
          link: { browseId: browse.browseId, params: browse.params ?? null },
        });
      }
      if (categories.length) {
        groups.push({
          title: grid.header?.gridHeaderRenderer?.title?.runs?.map((r) => r.text).join('') ?? '',
          categories,
        });
      }
      return;
    }
    Object.values(node).forEach(walk);
  };
  walk(raw);
  return groups;
}

/** A See All, mood or genre page: shelves, or a single grid, or a track list. */
export function mapBrowse(
  page: { header?: unknown; sections?: readonly unknown[] },
  fallbackTitle: string,
): BrowsePage {
  const sections = (page.sections ?? []) as AnyNode[];
  const grid: MusicItem[] = [];
  const tracks: Track[] = [];
  for (const section of sections) {
    if (section.type === 'Grid' || section.type === 'GridRenderer') {
      for (const item of (section.items as unknown[] | undefined) ??
        (section.contents as unknown[] | undefined) ??
        []) {
        const mapped = mapItem(item);
        if (mapped) grid.push(mapped);
      }
    } else if (section.type === 'MusicPlaylistShelf' || section.type === 'MusicShelf') {
      for (const item of (section.contents as unknown[] | undefined) ?? []) {
        const t = mapTrack(item);
        if (t) {
          tracks.push(t);
          continue;
        }
        // Library artists and albums arrive as list rows, not tiles.
        const other = mapItem(item);
        if (other && other.kind !== 'song' && other.kind !== 'video') grid.push(other);
      }
    }
  }
  const header = page.header as { title?: TextLike } | undefined;
  return {
    title: text(header?.title) || fallbackTitle,
    shelves: mapShelves(sections),
    grid,
    tracks,
  };
}
