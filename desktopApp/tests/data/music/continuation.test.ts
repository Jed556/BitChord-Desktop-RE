// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { YTMusic } from 'youtubei.js/web';

const { executeMock } = vi.hoisted(() => ({
  executeMock: vi.fn(),
}));

vi.mock('@/playback/youtube/innertube', () => ({
  getInnertube: vi.fn(),
  getMusicClient: vi.fn(async () => ({ actions: { execute: executeMock } })),
  getSignedInnertube: vi.fn(),
}));

vi.mock('youtubei.js/web', () => ({
  YTMusic: {
    HomeFeed: class {
      sections = [];
      has_continuation = false;
      page = {};
      constructor(public response: unknown) {}
    },
    Playlist: class {
      header = undefined;
      items = [];
      has_continuation = false;
      page = {};
      constructor(public response: unknown) {}
    },
  },
}));

vi.mock('@/data/music/mappers', () => ({
  mapAlbum: vi.fn(),
  mapArtist: vi.fn(),
  mapBrowse: vi.fn(),
  mapCategories: vi.fn(),
  mapHome: vi.fn(() => []),
  mapPlaylist: vi.fn(),
  mapPlaylistTracks: vi.fn(() => []),
  mapSearch: vi.fn(),
  mapShelves: vi.fn(),
  mapSuggestions: vi.fn(),
}));

import { homePage, playlistTracks } from '@/data/music/api';

afterEach(() => {
  executeMock.mockReset();
});

describe('pagination continuation hygiene', () => {
  it('extracts home continuation tokens without calling feed.getContinuation()', async () => {
    const legacyContinuation = vi.fn();
    const feed = {
      has_continuation: true,
      sections: [],
      getContinuation: legacyContinuation,
      page: {
        contents: {
          item: () => ({
            tabs: [
              { selected: false, content: { continuation: 'wrong-tab' } },
              { selected: true, content: { continuation: 'home-token-1' } },
            ],
          }),
        },
      },
    } as unknown as YTMusic.HomeFeed;

    const first = homePage(feed);
    expect(first.next).not.toBeNull();
    executeMock.mockResolvedValueOnce({ data: {} });
    await first.next!();

    expect(legacyContinuation).not.toHaveBeenCalled();
    expect(executeMock).toHaveBeenCalledWith('/browse', {
      client: 'YTMUSIC',
      continuation: 'home-token-1',
    });
  });

  it('supports home continuation_contents pages and terminates cleanly when absent', async () => {
    const continuationFeed = {
      has_continuation: true,
      sections: [],
      page: { continuation_contents: { continuation: 'home-token-2' } },
    } as unknown as YTMusic.HomeFeed;

    const page = homePage(continuationFeed);
    executeMock.mockResolvedValueOnce({ data: {} });
    const next = await page.next!();
    expect(executeMock).toHaveBeenCalledWith('/browse', {
      client: 'YTMUSIC',
      continuation: 'home-token-2',
    });
    expect(next.next).toBeNull();
  });

  it('extracts playlist shelf and ContinuationItem endpoints without holding AST pages', async () => {
    const legacyContinuation = vi.fn();
    const shelfPage = {
      has_continuation: true,
      items: [],
      getContinuation: legacyContinuation,
      page: {
        contents_memo: new Map([['MusicPlaylistShelf', [{ continuation: 'pl-token-1' }]]]),
      },
    } as unknown as YTMusic.Playlist;

    const first = playlistTracks(shelfPage);
    executeMock.mockResolvedValueOnce({ data: {} });
    await first.next!();

    expect(legacyContinuation).not.toHaveBeenCalled();
    expect(executeMock).toHaveBeenCalledWith('/browse', {
      client: 'YTMUSIC',
      continuation: 'pl-token-1',
    });

    const itemPage = {
      has_continuation: true,
      items: [
        {
          type: 'ContinuationItem',
          endpoint: {
            command: {
              commands: [
                {
                  getApiPath: () => '/browse',
                  buildRequest: () => ({ continuation: 'pl-token-2' }),
                },
              ],
            },
          },
        },
      ],
      page: {},
    } as unknown as YTMusic.Playlist;

    const second = playlistTracks(itemPage);
    executeMock.mockResolvedValueOnce({ data: {} });
    await second.next!();
    expect(executeMock).toHaveBeenCalledWith('/browse', {
      continuation: 'pl-token-2',
      client: 'YTMUSIC',
    });
  });
});
