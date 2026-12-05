// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import type { RawNode, YTMusic } from 'youtubei.js/web';

const { executeMock } = vi.hoisted(() => ({
  executeMock: vi.fn(),
}));

vi.mock('@/playback/youtube/innertube', () => ({
  getInnertube: vi.fn(),
  getMusicClient: vi.fn(async () => ({ actions: { execute: executeMock } })),
  getSignedInnertube: vi.fn(),
}));

import { fetchHome, playlistTracks } from '@/data/music/api';

afterEach(() => {
  executeMock.mockReset();
});

describe('pagination continuation hygiene', () => {
  it('loads mixed Home shelves in order and follows tokens across grid and empty pages', async () => {
    const raw = JSON.parse(
      readFileSync(new URL('../../fixtures/innertube/browse-home.json', import.meta.url), 'utf8'),
    );
    const tabs = raw.contents.singleColumnBrowseResultsRenderer.tabs;
    const list = tabs[0].tabRenderer.content.sectionListRenderer;
    const [first, second] = list.contents;
    const card = first.musicCarouselShelfRenderer.contents[0];
    const grid = {
      musicGridCarouselShelfViewModel: {
        header: { sectionHeaderViewModel: { headline: { content: 'Listen again' } } },
        items: [{ tiles: [card] }],
      },
    };
    const continuations = (token: string) => [{ nextContinuationData: { continuation: token } }];
    const title = (section: RawNode) =>
      section.musicCarouselShelfRenderer.header.musicCarouselShelfBasicHeaderRenderer.title.runs[0]
        .text;
    list.contents = [first, grid, { musicGridCarouselShelfViewModel: {} }, second];
    list.continuations = continuations('first-token');
    tabs.unshift({
      tabRenderer: {
        selected: false,
        content: {
          sectionListRenderer: { contents: [], continuations: continuations('wrong-tab') },
        },
      },
    });
    executeMock
      .mockResolvedValueOnce({ data: raw })
      .mockResolvedValueOnce({
        data: {
          continuationContents: {
            sectionListContinuation: {
              contents: [grid, second],
              continuations: continuations('second-token'),
            },
          },
        },
      })
      .mockResolvedValueOnce({
        data: {
          continuationContents: {
            sectionListContinuation: {
              contents: [],
            },
          },
        },
      });

    const page = await fetchHome();
    expect(page.data.map((s) => s.title)).toEqual([title(first), 'Listen again', title(second)]);
    expect(page.data[1]?.items).toEqual([page.data[0]!.items[0]]);
    const more = await page.next!();
    expect(more.data.map((s) => s.title)).toEqual(['Listen again', title(second)]);
    expect(await more.next!()).toEqual({ data: [], next: null });
    expect(executeMock.mock.calls).toEqual([
      ['/browse', { client: 'YTMUSIC', browseId: 'FEmusic_home' }],
      ['/browse', { client: 'YTMUSIC', continuation: 'first-token' }],
      ['/browse', { client: 'YTMUSIC', continuation: 'second-token' }],
    ]);
  });

  it('reports an unreadable initial Home response so it can be retried', async () => {
    executeMock.mockResolvedValueOnce({ data: {} });
    await expect(fetchHome()).rejects.toThrow(/Home feed/);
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
