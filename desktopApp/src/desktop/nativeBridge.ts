import type {
  Bridge,
  BridgeEvent,
  BridgeMethod,
  DetectedExtension,
  ParamsOf,
  ResultOf,
  SpotifyAuthState,
  YtAuthState,
} from '@bitchord/shared/bridge';
import { BRIDGE_PROTOCOL, BridgeCallError } from '@bitchord/shared/bridge';
import { invoke, nativeRequest, type NativeResponse } from './api';
async function serve(method: BridgeMethod, params: Record<string, unknown>): Promise<unknown> {
  switch (method) {
    case 'ping':
      return {
        version: '1.9.1',
        protocol: BRIDGE_PROTOCOL,
        browser: 'native',
        capabilities: ['yt', 'yt.auth', 'yt.stats', 'lyrics', 'addon', 'spotify'],
      };
    case 'yt.fetch':
      return invoke('desktop_youtube_fetch', {
        request: { ...params, auth: undefined },
        auth: params.auth ?? false,
      });
    case 'yt.authState':
      return invoke('desktop_provider_state', {
        provider: 'youtube',
        refresh: params.refresh ?? false,
      });
    case 'yt.setConnected':
      return invoke('desktop_provider_connected', {
        provider: 'youtube',
        connected: params.connected,
      });
    case 'yt.selectChannel':
      return invoke('desktop_youtube_channel', { channelId: params.channelId });
    case 'lyrics.fetch':
      return nativeRequest(String(params.url), params as Parameters<typeof nativeRequest>[1]);
    case 'lyrics.permissions':
      return { granted: params.origins ?? [] };
    case 'lyrics.requestPermissions':
      return {};
    case 'spotify.authState':
      return invoke('desktop_provider_state', {
        provider: 'spotify',
        refresh: params.refresh ?? false,
      });
    case 'spotify.setConnected':
      return invoke('desktop_provider_connected', {
        provider: 'spotify',
        connected: params.connected,
      });
    case 'spotify.signIn':
      await invoke('desktop_sign_in', { provider: 'spotify' });
      return {};
    case 'spotify.playlists':
      return (await import('./spotifyBridge')).playlists(Number(params.offset) || 0);
    case 'spotify.tracks':
      return (await import('./spotifyBridge')).tracks(
        String(params.playlistId),
        Number(params.offset) || 0,
      );
    case 'spotify.playlist':
      return (await import('./spotifyBridge')).playlistInfo(String(params.playlistId));
    case 'spotify.searchTracks':
      return (await import('./spotifyBridge')).searchTracks(String(params.query));
    case 'spotify.canvas':
      return { url: await (await import('./spotifyBridge')).canvas(String(params.trackId)) };
    default:
      throw new BridgeCallError('unsupported', `The native bridge does not serve ${method}`);
  }
}
export function awaitNative<T>(
  work: Promise<T>,
  options?: { signal?: AbortSignal; timeoutMs?: number },
): Promise<T> {
  const signal = options?.signal;
  if (signal?.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    };
    const abort = () => {
      cleanup();
      reject(new DOMException('Aborted', 'AbortError'));
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new BridgeCallError('timeout', 'The desktop connection took too long to respond'));
    }, options?.timeoutMs ?? 30000);
    signal?.addEventListener('abort', abort, { once: true });
    work.then(
      (value) => {
        cleanup();
        resolve(value);
      },
      (error) => {
        cleanup();
        reject(error);
      },
    );
  });
}
const listeners = new Set<(event: BridgeEvent) => void>();
let listening = false;
function refreshAuth() {
  if (listeners.size === 0) return;
  void invoke<YtAuthState>('desktop_provider_state', { provider: 'youtube', refresh: true })
    .then((data) => {
      for (const listener of listeners) listener({ event: 'yt.authState', data });
    })
    .catch(() => {});
  void invoke<SpotifyAuthState>('desktop_provider_state', { provider: 'spotify', refresh: true })
    .then((data) => {
      for (const listener of listeners) listener({ event: 'spotify.authState', data });
    })
    .catch(() => {});
}
function ensureAuthListeners() {
  if (listening || typeof window === 'undefined') return;
  listening = true;
  window.addEventListener('bitchord:auth-changed', refreshAuth);
  window.addEventListener('bitchord:youtube-auth', (event) => {
    const data = (event as CustomEvent<YtAuthState>).detail;
    for (const listener of listeners) listener({ event: 'yt.authState', data });
  });
}
export const nativeBridgeInstance: Bridge = {
  transport: 'native',
  async call<M extends BridgeMethod>(
    method: M,
    params: ParamsOf<M>,
    options?: { signal?: AbortSignal; timeoutMs?: number },
  ): Promise<ResultOf<M>> {
    if (options?.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    return (await awaitNative(
      serve(method, params as Record<string, unknown>),
      options,
    )) as ResultOf<M>;
  },
  subscribe(listener) {
    ensureAuthListeners();
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};
export async function nativeBridge(): Promise<DetectedExtension> {
  return { bridge: nativeBridgeInstance, info: await nativeBridgeInstance.call('ping', {}) };
}
/** YouTube.js bootstrap, player scripts and API calls all share native networking. */
export async function nativeProviderFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const request = input instanceof Request ? input : null,
    url = request ? request.url : String(input);
  if (!/^https?:/.test(url)) return fetch(input, init);
  const method = init?.method ?? request?.method ?? 'GET',
    headers = Object.fromEntries(new Headers(init?.headers ?? request?.headers));
  headers['User-Agent'] ??= navigator.userAgent;
  let body = init?.body,
    bodyEncoding = 'text';
  if (body === undefined && request && !['GET', 'HEAD'].includes(method))
    body = await request.arrayBuffer();
  if (body !== undefined && body !== null && typeof body !== 'string') {
    const bytes = new Uint8Array(await new Response(body).arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 8192)
      binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    body = btoa(binary);
    bodyEncoding = 'base64';
  }
  const result = await awaitNative(
    invoke<NativeResponse>('desktop_youtube_fetch', {
      request: {
        url,
        method,
        headers,
        ...(typeof body === 'string' ? { body, bodyEncoding } : {}),
      },
      auth: false,
    }),
    { signal: init?.signal ?? request?.signal ?? undefined },
  );
  const data =
    result.bodyEncoding === 'base64'
      ? Uint8Array.from(atob(result.body), (c) => c.charCodeAt(0))
      : result.body;
  const response = new Response([204, 304].includes(result.status) ? null : data, {
    status: result.status,
    headers: result.headers,
  });
  Object.defineProperty(response, 'url', { value: result.url ?? url });
  return response;
}
