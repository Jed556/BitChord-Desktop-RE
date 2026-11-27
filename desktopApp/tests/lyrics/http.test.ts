import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BridgeCallError } from '@bitchord/shared/bridge';

const { bridge, call } = vi.hoisted(() => {
  const call = vi.fn();
  return { call, bridge: { call } };
});
vi.mock('@/extension/bridge', () => ({ getBridge: () => bridge }));
import { lyricsGet, ungrantedOrigins } from '@/lyrics/http';

const desktop = import.meta.env.VITE_DESKTOP === '1';
const url = 'https://lyrics-api.boidu.dev/getLyrics?s=Fallen+Star';
let pageFetch: ReturnType<typeof vi.fn>;

beforeEach(() => {
  call.mockReset();
  ungrantedOrigins.clear();
  pageFetch = vi.fn().mockResolvedValue(new Response('page lyrics'));
  vi.stubGlobal('fetch', pageFetch);
});
afterEach(() => vi.unstubAllGlobals());

it('routes desktop direct providers through native HTTP before attempting a page fetch', async () => {
  call.mockResolvedValue({ status: 200, body: 'native lyrics', bodyEncoding: 'text' });
  expect(await lyricsGet(url, { headers: { 'X-Test': 'value' } })).toBe(
    desktop ? 'native lyrics' : 'page lyrics',
  );
  if (desktop) {
    expect(pageFetch).not.toHaveBeenCalled();
    expect(call).toHaveBeenCalledWith(
      'lyrics.fetch',
      { url, headers: { Accept: 'application/json, text/plain, */*', 'X-Test': 'value' } },
      { timeoutMs: 15_000 },
    );
  } else {
    expect(pageFetch).toHaveBeenCalledOnce();
    expect(call).not.toHaveBeenCalled();
  }
});

it('decodes UTF-8 bodies from providers returned as base64', async () => {
  call.mockResolvedValue({ status: 200, body: 'Y2Fmw6k=', bodyEncoding: 'base64' });
  expect(await lyricsGet(url, { route: 'extension' })).toBe('café');
  expect(pageFetch).not.toHaveBeenCalled();
});

it.each([404, 503])('keeps HTTP %s as a provider miss', async (status) => {
  call.mockResolvedValue({ status, body: 'unavailable', bodyEncoding: 'text' });
  expect(await lyricsGet(url, { route: 'extension' })).toBeNull();
});

it('contains bridge failures so the remaining providers can continue', async () => {
  call.mockRejectedValue(new Error('network unavailable'));
  expect(await lyricsGet(url, { route: 'extension' })).toBeNull();
});

it('retains browser CORS fallback through the bridge', async () => {
  pageFetch.mockRejectedValue(new TypeError('Failed to fetch'));
  call.mockResolvedValue({ status: 200, body: 'fallback lyrics', bodyEncoding: 'text' });
  expect(await lyricsGet(url)).toBe('fallback lyrics');
  expect(pageFetch).toHaveBeenCalledTimes(desktop ? 0 : 1);
});

it('retains permission reporting for browser extension providers', async () => {
  call.mockRejectedValue(new BridgeCallError('permission', 'Host permission required'));
  expect(await lyricsGet(url, { route: 'extension' })).toBeNull();
  expect(ungrantedOrigins.has(new URL(url).origin)).toBe(true);
});
