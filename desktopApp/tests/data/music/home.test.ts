import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as musicApi from '@/data/music/api';
import {
  isHomeRecentsStale,
  mergeHomeShelves,
  onHomeShown,
  playingItemMatcher,
  recentTracks,
  recentsShelf,
  scheduleHomeRecentsRefresh,
  withoutRepeatsOf,
  withoutVideos,
} from '@/data/music/home';
import { mapCategories } from '@/data/music/mappers';
import {
  activateMood,
  ALL_MOODS,
  buildMoodQueue,
  CORE_MOODS,
  MOOD_CATEGORY_PARAMS,
  moodForHour,
  rankArtists,
  resetMoodCategoryCache,
  TOP_PICK_MOODS,
  weightedSample,
} from '@/data/music/topPicks';
import type { MusicItem, Shelf, Track } from '@/data/music/types';
import { ytAuthQueryKey } from '@/extension/useYtAuth';
import { queryClient } from '@/lib/queryClient';
import { route } from '@/routes';
import { useUi } from '@/state/ui';

vi.mock('@/data/music/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/data/music/api')>()),
  fetchBrowse: vi.fn(),
  fetchCategories: vi.fn(),
  fetchPlaylist: vi.fn(),
  fetchPlaylistAsAudio: vi.fn(),
  fetchSearch: vi.fn(),
}));

const track = (id: string, artistName = 'Artist', artistId: string | null = null): Track => ({
  videoId: id,
  title: id,
  artists: [{ name: artistName, id: artistId }],
  album: null,
  durationSec: 180,
  explicit: false,
  thumbnail: null,
  index: null,
  plays: null,
});
const item = (id: string, kind: MusicItem['kind'] = 'album', wide = false): MusicItem => ({
  id,
  kind,
  title: id,
  subtitle: 'Artist',
  thumbnail: null,
  explicit: false,
  artists: [{ name: 'Artist', id: null }],
  album: null,
  durationSec: null,
  wide,
});
const shelf = (
  title: string,
  items: MusicItem[] = [],
  layout: Shelf['layout'] = 'square',
): Shelf => ({
  title,
  strapline: null,
  seeAll: null,
  layout,
  items,
});

describe('Home content', () => {
  it('keeps the newest occurrence of each song, up to 20 unique songs', () => {
    const tracks = [
      track('newest'),
      track('newest'),
      ...Array.from({ length: 25 }, (_, i) => track(`${i}`)),
    ];
    const recent = recentTracks(tracks);
    expect(recent).toHaveLength(20);
    expect(recent.map((t) => t.videoId)).toEqual([
      'newest',
      ...Array.from({ length: 19 }, (_, i) => `${i}`),
    ]);
  });

  it('preserves playable song metadata in both Recents layouts', () => {
    for (const grid of [true, false]) {
      const result = recentsShelf([track('song')], grid);
      expect(result.layout).toBe(grid ? 'square' : 'tracks');
      expect(result.items[0]).toMatchObject({
        id: 'song',
        kind: 'song',
        subtitle: 'Artist',
        durationSec: 180,
      });
    }
  });

  it('appends supplements once, preserves core order, and replaces stale Recents', () => {
    const core = [shelf('Listen again'), shelf('Recently played'), shelf('Albums')];
    const merged = mergeHomeShelves(
      core,
      [
        [shelf(' albums '), shelf('New releases')],
        [shelf('Recents'), shelf('Explore')],
      ],
      true,
    );
    expect(merged.map((s) => s.title)).toEqual([
      'Listen again',
      'Albums',
      'New releases',
      'Explore',
    ]);
    expect(merged[0]).toBe(core[0]);
  });

  it('retains feed Recents when account history is empty or unavailable', () => {
    expect(
      mergeHomeShelves([shelf('Recently played')], [[], []], false).map((s) => s.title),
    ).toEqual(['Recently played']);
  });

  it('drops supplement shelves whose browse items mostly repeat an earlier shelf', () => {
    const releases = shelf('Albums & singles', [
      item('MPREb_1'),
      item('MPREb_2'),
      item('MPREb_3'),
      item('MPREb_4'),
      item('MPREb_5'),
    ]);
    const duplicateExplore = shelf('New albums & singles', [
      item('MPREb_1'),
      item('MPREb_2'),
      item('MPREb_3'),
      item('MPREb_9'),
    ]);
    const distinct = shelf('Trending albums', [
      item('MPREb_10'),
      item('MPREb_11'),
      item('MPREb_12'),
    ]);
    expect(withoutRepeatsOf([releases, duplicateExplore, distinct]).map((s) => s.title)).toEqual([
      'Albums & singles',
      'Trending albums',
    ]);
  });

  it('filters out video shelves and video items when hideVideos is enabled', () => {
    const videoShelf = shelf('Music videos for you', [item('v1', 'video')], 'video');
    const mixedShelf = shelf('Quick picks', [item('s1', 'song', false), item('v2', 'video', true)]);
    const onlyVideosShelf = shelf('Trending videos', [item('v3', 'video', true)]);
    const filtered = withoutVideos([videoShelf, mixedShelf, onlyVideosShelf]);
    expect(filtered.map((s) => s.title)).toEqual(['Quick picks']);
    expect(filtered[0]?.items.map((i) => i.id)).toEqual(['s1']);
  });

  it('matches the currently playing item by videoId first and by title + artist fallback', () => {
    const items: MusicItem[] = [
      {
        ...item('vid-1', 'song'),
        title: 'Song One',
        subtitle: 'Artist A',
        artists: [{ name: 'Artist A', id: null }],
      },
      {
        ...item('vid-2', 'song'),
        title: 'Song Two',
        subtitle: 'Artist B',
        artists: [{ name: 'Artist B', id: null }],
      },
    ];
    const byId = playingItemMatcher(items, {
      videoId: 'vid-2',
      title: 'Different Title',
      artist: 'Someone Else',
    });
    expect(byId(items[0]!)).toBe(false);
    expect(byId(items[1]!)).toBe(true);

    const byFallback = playingItemMatcher(items, {
      videoId: 'other-video-id',
      title: 'Song One',
      artist: 'Artist A',
    });
    expect(byFallback(items[0]!)).toBe(true);
    expect(byFallback(items[1]!)).toBe(false);
  });

  it('refreshes only Recents and defers the refresh while Home is hidden', () => {
    const spy = vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue(undefined);
    route.set({ path: '/search', kind: 'search', id: '', query: new URLSearchParams() });
    useUi.setState({ fullScreen: false });

    scheduleHomeRecentsRefresh();
    expect(isHomeRecentsStale()).toBe(true);
    expect(spy).not.toHaveBeenCalled();

    route.set({ path: '/home', kind: 'home', id: '', query: new URLSearchParams() });
    onHomeShown();
    expect(isHomeRecentsStale()).toBe(false);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith({ queryKey: ['music', 'library', 'recent'] });

    spy.mockRestore();
  });

  it('selects time-of-day moods, ranks top artists, and exposes 7 core + 28 total moods', () => {
    expect(CORE_MOODS).toHaveLength(7);
    expect(ALL_MOODS).toHaveLength(28);
    expect(moodForHour(7).id).toBe('FEEL_GOOD');
    expect(moodForHour(12).id).toBe('ENERGY');
    expect(moodForHour(15).id).toBe('FOCUS');
    expect(moodForHour(19).id).toBe('RELAX');
    expect(moodForHour(23).id).toBe('FEELING_BLUE');

    const now = Date.now();
    const ranked = rankArtists(
      [
        track('1', 'Artist A', 'UC_A'),
        track('2', 'Artist A', 'UC_A'),
        track('3', 'Artist B', 'UC_B'),
      ],
      [{ artistId: 'UC_B', artistName: 'Artist B', playCount: 2, lastPlayedAt: now }],
      now,
    );
    expect(ranked[0]?.id).toBe('UC_B');
    expect(ranked[1]?.id).toBe('UC_A');

    const sampled = weightedSample(ranked, 2, () => 0.42);
    expect(sampled).toHaveLength(2);
  });

  describe('Find Your Mood', () => {
    beforeEach(() => {
      vi.clearAllMocks();
      resetMoodCategoryCache();
      queryClient.removeQueries({ queryKey: ytAuthQueryKey });
      vi.mocked(musicApi.fetchCategories).mockResolvedValue([]);
    });

    it('maps all 28 moods to valid YouTube Music mood categories with fixture-backed fallbacks', () => {
      const raw = JSON.parse(
        readFileSync(
          resolve(
            dirname(fileURLToPath(import.meta.url)),
            '../../fixtures/innertube/browse-moods-and-genres.json',
          ),
          'utf8',
        ),
      );
      const groups = mapCategories(raw);
      const moodsGroup = groups.find((g) => g.title === 'Moods & moments');
      expect(moodsGroup).toBeDefined();
      const fixtureParams = new Set(moodsGroup!.categories.map((c) => c.link.params));
      expect(fixtureParams.size).toBe(11);
      for (const mood of ALL_MOODS) {
        const candidates = MOOD_CATEGORY_PARAMS[mood.category];
        expect(mood.params.startsWith('ggMPOg1u'), `invalid params for ${mood.id}`).toBe(true);
        expect(candidates).toContain(mood.params);
        expect(
          candidates.some((p) => fixtureParams.has(p)),
          `no fixture-backed fallback for ${mood.id} (${mood.category})`,
        ).toBe(true);
      }
    });

    it('builds a mood queue from matching shelves via fetchPlaylistAsAudio with fetchPlaylist fallback', async () => {
      const fetchBrowseMock = vi.mocked(musicApi.fetchBrowse);
      const fetchPlaylistAsAudioMock = vi.mocked(musicApi.fetchPlaylistAsAudio);
      const fetchPlaylistMock = vi.mocked(musicApi.fetchPlaylist);

      fetchBrowseMock.mockResolvedValueOnce({
        title: 'Sad',
        shelves: [
          shelf('Sad songs', [item('VLPL_sad', 'playlist')]),
          shelf('Breakups & heartbreak', [
            item('VLPL_hb1', 'playlist'),
            item('VLRDCLAK_hb2', 'playlist'),
          ]),
        ],
        grid: [],
        tracks: [],
      });

      fetchPlaylistAsAudioMock.mockImplementation(async (id) => {
        if (id === 'PL_hb1') {
          return [track('audio-1'), track('audio-2')];
        }
        if (id === 'RDCLAK_hb2') {
          // Empty watch queue triggers fallback to fetchPlaylist.
          return [];
        }
        return [];
      });

      fetchPlaylistMock.mockResolvedValueOnce({
        page: {
          id: 'RDCLAK_hb2',
          title: 'Heartbreak',
          subtitle: '',
          meta: '',
          description: null,
          thumbnail: null,
          artists: [],
          explicit: false,
          library: null,
          editable: false,
          tracks: [
            { ...track('mv-1'), musicVideo: true },
            { ...track('song-3'), musicVideo: false },
            { ...track('audio-1'), musicVideo: false }, // Duplicate should be deduped.
          ],
        },
        more: null,
      });

      const queue = await buildMoodQueue(TOP_PICK_MOODS.HEARTBREAK);
      expect(fetchBrowseMock).toHaveBeenCalledWith({
        browseId: 'FEmusic_moods_and_genres_category',
        params: TOP_PICK_MOODS.HEARTBREAK.params,
      });
      expect(fetchPlaylistAsAudioMock).toHaveBeenCalledWith('PL_hb1');
      expect(fetchPlaylistAsAudioMock).toHaveBeenCalledWith('RDCLAK_hb2');
      expect(fetchPlaylistMock).toHaveBeenCalledWith('RDCLAK_hb2');
      expect(queue.map((t) => t.videoId).sort()).toEqual(['audio-1', 'audio-2', 'song-3']);
    });

    it('keeps playlist tracks in buildMoodQueue when fetchPlaylist only has musicVideo tracks', async () => {
      const fetchBrowseMock = vi.mocked(musicApi.fetchBrowse);
      const fetchPlaylistAsAudioMock = vi.mocked(musicApi.fetchPlaylistAsAudio);
      const fetchPlaylistMock = vi.mocked(musicApi.fetchPlaylist);

      fetchBrowseMock.mockResolvedValueOnce({
        title: 'Energy',
        shelves: [shelf('Energy', [item('VLPL_mv_only', 'playlist')])],
        grid: [],
        tracks: [],
      });
      fetchPlaylistAsAudioMock.mockRejectedValueOnce(new Error('watch queue unavailable'));
      fetchPlaylistMock.mockResolvedValueOnce({
        page: {
          id: 'PL_mv_only',
          title: 'Energy Videos',
          subtitle: '',
          meta: '',
          description: null,
          thumbnail: null,
          artists: [],
          explicit: false,
          library: null,
          editable: false,
          tracks: [{ ...track('mv-only-1'), musicVideo: true }],
        },
        more: null,
      });

      const queue = await buildMoodQueue(TOP_PICK_MOODS.ENERGY);
      expect(queue.map((t) => t.videoId)).toEqual(['mv-only-1']);
    });

    it('prefers live category params returned by fetchCategories over hardcoded params', async () => {
      const fetchCategoriesMock = vi.mocked(musicApi.fetchCategories);
      const fetchBrowseMock = vi.mocked(musicApi.fetchBrowse);
      const fetchPlaylistAsAudioMock = vi.mocked(musicApi.fetchPlaylistAsAudio);

      fetchCategoriesMock.mockResolvedValueOnce([
        {
          title: 'Moods & moments',
          categories: [
            {
              title: 'Sad',
              color: '#1565c0',
              link: {
                browseId: 'FEmusic_moods_and_genres_category',
                params: 'ggMPOg1u_LIVE_SAD_REGION',
              },
            },
          ],
        },
      ]);
      fetchBrowseMock.mockResolvedValueOnce({
        title: 'Sad',
        shelves: [shelf('Feeling sad', [item('VLPL_live_sad', 'playlist')])],
        grid: [],
        tracks: [],
      });
      fetchPlaylistAsAudioMock.mockResolvedValueOnce([track('sad-live-1')]);

      const queue = await buildMoodQueue(TOP_PICK_MOODS.FEELING_BLUE);
      expect(fetchBrowseMock).toHaveBeenCalledWith({
        browseId: 'FEmusic_moods_and_genres_category',
        params: 'ggMPOg1u_LIVE_SAD_REGION',
      });
      expect(queue.map((t) => t.videoId)).toEqual(['sad-live-1']);
    });

    it('falls back to anonymous browse and regional params when signed-in primary browse fails', async () => {
      queryClient.setQueryData(ytAuthQueryKey, {
        browserSignedIn: true,
        connected: true,
        signedIn: true,
        accounts: [],
        active: { id: 'acct-1', name: 'Test', handle: null, avatar: null },
        problem: null,
      });

      const fetchBrowseMock = vi.mocked(musicApi.fetchBrowse);
      const fetchPlaylistAsAudioMock = vi.mocked(musicApi.fetchPlaylistAsAudio);
      const [primaryParam, fallbackParam] = MOOD_CATEGORY_PARAMS.sad;

      fetchBrowseMock
        .mockRejectedValueOnce(new Error('signed-in primary failed'))
        .mockResolvedValueOnce({ title: 'Sad', shelves: [], grid: [], tracks: [] })
        .mockRejectedValueOnce(new Error('signed-in fallback failed'))
        .mockResolvedValueOnce({
          title: 'Sad',
          shelves: [shelf('Sad songs', [item('VLPL_fallback_sad', 'playlist')])],
          grid: [],
          tracks: [],
        });

      fetchPlaylistAsAudioMock
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([track('sad-anon-1')]);

      const queue = await buildMoodQueue(TOP_PICK_MOODS.FEELING_BLUE);
      expect(fetchBrowseMock).toHaveBeenNthCalledWith(1, {
        browseId: 'FEmusic_moods_and_genres_category',
        params: primaryParam,
      });
      expect(fetchBrowseMock).toHaveBeenNthCalledWith(
        2,
        { browseId: 'FEmusic_moods_and_genres_category', params: primaryParam },
        { anonymous: true },
      );
      expect(fetchBrowseMock).toHaveBeenNthCalledWith(3, {
        browseId: 'FEmusic_moods_and_genres_category',
        params: fallbackParam,
      });
      expect(fetchBrowseMock).toHaveBeenNthCalledWith(
        4,
        { browseId: 'FEmusic_moods_and_genres_category', params: fallbackParam },
        { anonymous: true },
      );
      expect(fetchPlaylistAsAudioMock).toHaveBeenNthCalledWith(2, 'PL_fallback_sad', {
        anonymous: true,
      });
      expect(queue.map((t) => t.videoId)).toEqual(['sad-anon-1']);
    });

    it('falls back to fetchSearch when all mood category shelves fail or are empty', async () => {
      const fetchBrowseMock = vi.mocked(musicApi.fetchBrowse);
      const fetchSearchMock = vi.mocked(musicApi.fetchSearch);
      const fetchPlaylistAsAudioMock = vi.mocked(musicApi.fetchPlaylistAsAudio);

      fetchBrowseMock.mockResolvedValue({ title: 'Sad', shelves: [], grid: [], tracks: [] });
      fetchSearchMock.mockResolvedValueOnce({
        top: [],
        songs: [item('search-song-1', 'song')],
        videos: [],
        albums: [],
        artists: [],
        playlists: [item('VLPL_search_sad', 'playlist')],
      });
      fetchPlaylistAsAudioMock.mockResolvedValueOnce([track('search-pl-track-1')]);

      const queue = await buildMoodQueue(TOP_PICK_MOODS.FEELING_BLUE);
      expect(fetchSearchMock).toHaveBeenCalledWith('Feeling Blue music');
      expect(queue.map((t) => t.videoId)).toEqual(['search-pl-track-1']);
    });

    it('throws an error from activateMood when no playable tracks are returned', async () => {
      vi.mocked(musicApi.fetchBrowse).mockResolvedValue({
        title: 'Sad',
        shelves: [],
        grid: [],
        tracks: [],
      });
      vi.mocked(musicApi.fetchSearch).mockResolvedValueOnce({
        top: [],
        songs: [],
        videos: [],
        albums: [],
        artists: [],
        playlists: [],
      });

      await expect(activateMood(TOP_PICK_MOODS.FEELING_BLUE)).rejects.toThrow(
        'Couldn’t load Feeling Blue right now.',
      );
    });
  });
});
