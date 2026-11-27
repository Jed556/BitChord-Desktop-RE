// @vitest-environment node
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { afterEach, expect, it, vi } from 'vitest';

const source = readFileSync(
  new URL('../../src-tauri/src/providers/spotify-hook.js', import.meta.url),
  'utf8',
);
const bearer = 'fixture-signed-in-bearer';
const clientToken = 'fixture-client-token';
const bootstrap = {
  accessToken: bearer,
  accessTokenExpirationTimestampMs: Date.now() + 3_600_000,
  isAnonymous: false,
};

function fixture(options: { session?: string; bridge?: boolean; origin?: string } = {}) {
  const events = new Map<string, () => void>();
  const invoke = vi.fn(async () => {});
  const fetch = vi.fn(
    async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response('{}', { headers: { 'content-type': 'application/json' } }),
  );
  class Xhr {
    response: unknown = null;
    responseText = '';
    listeners = new Map<string, () => void>();
    open(_method: string, _url: string) {}
    setRequestHeader(_name: string, _value: string) {}
    send(_body?: string) {}
    addEventListener(name: string, callback: () => void) {
      this.listeners.set(name, callback);
    }
  }
  const originalOpen = vi.spyOn(Xhr.prototype, 'open');
  const originalHeader = vi.spyOn(Xhr.prototype, 'setRequestHeader');
  const originalSend = vi.spyOn(Xhr.prototype, 'send');
  const window = {
    fetch,
    __TAURI_INTERNALS__: options.bridge === false ? undefined : { invoke },
    __bitChordTokenHook: undefined as
      | undefined
      | {
          version: number;
          reports: number;
          failures: number;
          source: string | null;
          lastError: string | null;
        },
    addEventListener: (name: string, listener: () => void) => events.set(name, listener),
  };
  const location = new URL(options.origin ?? 'https://open.spotify.com/');
  const context = {
    window,
    location,
    navigator: { userAgent: 'fixture-agent' },
    document: { getElementById: () => (options.session ? { textContent: options.session } : null) },
    localStorage: {},
    XMLHttpRequest: Xhr,
    Headers,
    Request,
    URL,
    atob,
    Date,
    Promise,
    setTimeout,
    clearTimeout,
  };
  runInNewContext(source, context);
  return {
    window,
    invoke,
    fetch,
    Xhr,
    events,
    context,
    originalOpen,
    originalHeader,
    originalSend,
  };
}

async function settle() {
  for (let i = 0; i < 12; i++) await Promise.resolve();
}
afterEach(() => vi.useRealTimers());

it.each(['json', 'base64'])(
  'captures the %s session bootstrap without waiting for another token request',
  async (format) => {
    const session = JSON.stringify(bootstrap);
    const f = fixture({ session: format === 'base64' ? btoa(session) : session });
    await settle();
    expect(f.invoke).toHaveBeenCalledWith('desktop_provider_token', {
      payload: { ...bootstrap, captureSource: 'bootstrap', userAgent: 'fixture-agent' },
    });
    expect(f.window.__bitChordTokenHook!.reports).toBe(1);
  },
);

it('captures bearer/client headers on fetch while preserving the original request and response', async () => {
  const f = fixture();
  const response = new Response('fixture-response');
  f.fetch.mockResolvedValueOnce(response);
  const request = new Request('https://api-partner.spotify.com/pathfinder/v2/query', {
    headers: {
      authorization: `Bearer ${bearer}`,
      'client-token': clientToken,
      'spotify-app-version': 'fixture-version',
    },
  });
  expect(await f.window.fetch(request as never)).toBe(response);
  await settle();
  expect(f.fetch).toHaveBeenCalledWith(request);
  expect(f.invoke).toHaveBeenCalledWith('desktop_provider_token', {
    payload: expect.objectContaining({
      accessToken: bearer,
      clientToken,
      appVersion: 'fixture-version',
    }),
  });
  expect(f.window.__bitChordTokenHook!.source).toBe('request');
});

it('captures the alternate token-response path and keeps the response body available to Spotify', async () => {
  const f = fixture();
  f.fetch.mockResolvedValueOnce(
    new Response(JSON.stringify(bootstrap), { headers: { 'content-type': 'application/json' } }),
  );
  const response = await f.window.fetch('/get_access_token?reason=transport' as never);
  expect(await response.json()).toEqual(bootstrap);
  await vi.waitFor(() =>
    expect(f.invoke).toHaveBeenCalledWith('desktop_provider_token', {
      payload: { ...bootstrap, captureSource: 'response', userAgent: 'fixture-agent' },
    }),
  );
});

it('captures XHR headers set through setRequestHeader without changing XHR behavior', async () => {
  const f = fixture();
  const xhr = new f.Xhr();
  xhr.open('POST', 'https://api-partner.spotify.com/pathfinder/v2/query');
  xhr.setRequestHeader('Authorization', `Bearer ${bearer}`);
  xhr.setRequestHeader('client-token', clientToken);
  xhr.send('fixture-body');
  await settle();
  expect(f.originalOpen).toHaveBeenCalledWith(
    'POST',
    'https://api-partner.spotify.com/pathfinder/v2/query',
  );
  expect(f.originalHeader).toHaveBeenCalledTimes(2);
  expect(f.originalSend).toHaveBeenCalledWith('fixture-body');
  expect(f.invoke).toHaveBeenCalledWith('desktop_provider_token', {
    payload: expect.objectContaining({ accessToken: bearer, clientToken }),
  });
});

it('queues an early bootstrap until the native bridge is ready', async () => {
  vi.useFakeTimers();
  const f = fixture({ session: JSON.stringify(bootstrap), bridge: false });
  expect(f.invoke).not.toHaveBeenCalled();
  f.window.__TAURI_INTERNALS__ = { invoke: f.invoke };
  await vi.advanceTimersByTimeAsync(100);
  expect(f.invoke).toHaveBeenCalledOnce();
  expect(f.window.__bitChordTokenHook!.lastError).toBeNull();
});

it('retries a failed native report without dropping the captured credentials', async () => {
  vi.useFakeTimers();
  const f = fixture();
  f.invoke.mockRejectedValueOnce(new Error('fixture bridge not ready'));
  await f.window.fetch(
    'https://api.spotify.com/v1/me' as never,
    { headers: { authorization: `Bearer ${bearer}` } } as never,
  );
  await vi.advanceTimersByTimeAsync(100);
  expect(f.invoke).toHaveBeenCalledTimes(2);
  expect(f.window.__bitChordTokenHook).toMatchObject({ reports: 1, failures: 1, lastError: null });
});

it('does not report known anonymous bearer tokens or capture credentials sent to another origin', async () => {
  const f = fixture({ session: JSON.stringify({ ...bootstrap, isAnonymous: true }) });
  await f.window.fetch(
    'https://api.spotify.com/v1/me' as never,
    { headers: { authorization: `Bearer ${bearer}` } } as never,
  );
  await f.window.fetch(
    'https://spotify.com.example.org/api/token' as never,
    { headers: { authorization: 'Bearer unrelated-secret', 'client-token': clientToken } } as never,
  );
  await settle();
  expect(f.invoke).not.toHaveBeenCalled();
});

it('does not wrap the page twice and exposes only non-sensitive diagnostic fields', async () => {
  const f = fixture({ session: JSON.stringify(bootstrap) });
  const wrapped = f.window.fetch;
  runInNewContext(source, f.context);
  expect(f.window.fetch).toBe(wrapped);
  await settle();
  expect(f.invoke).toHaveBeenCalledOnce();
  expect(JSON.stringify(f.window.__bitChordTokenHook)).not.toContain(bearer);
  expect(JSON.stringify(f.window.__bitChordTokenHook)).not.toContain(clientToken);
});
