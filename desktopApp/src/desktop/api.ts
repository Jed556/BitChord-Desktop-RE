export const desktop = import.meta.env.VITE_DESKTOP === '1';

export function invoke<T>(
  command: string,
  args: Record<string, unknown> | ArrayBuffer = {},
  options?: { headers: HeadersInit },
): Promise<T> {
  const internals = (
    window as unknown as {
      __TAURI_INTERNALS__?: {
        invoke: (
          command: string,
          args: Record<string, unknown> | ArrayBuffer,
          options?: { headers: HeadersInit },
        ) => Promise<T>;
      };
    }
  ).__TAURI_INTERNALS__;
  if (!internals) return Promise.reject(new Error('This feature needs the desktop client'));
  return options ? internals.invoke(command, args, options) : internals.invoke(command, args);
}

export interface NativeResponse {
  status: number;
  url: string;
  headers: Record<string, string>;
  body: string;
  bodyEncoding: 'text' | 'base64';
}
export async function nativeRequest(
  url: string,
  init: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    bodyEncoding?: 'text' | 'base64';
  } = {},
): Promise<NativeResponse> {
  return invoke('desktop_http', { request: { url, ...init } });
}
export async function nativeJson<T>(
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
): Promise<T> {
  const response = await nativeRequest(url, init);
  const challenge = Object.entries(response.headers).find(
    ([key]) => key.toLowerCase() === 'www-authenticate',
  )?.[1];
  if (response.status === 401 && /\bBitChord\b/i.test(challenge ?? '')) {
    throw Object.assign(
      new Error(
        'This add-on requires official Android app verification, which is unavailable on desktop.',
      ),
      {
        addonVerificationRequired: true,
        status: response.status,
      },
    );
  }
  let payload: unknown;
  try {
    payload = JSON.parse(response.body);
  } catch {
    if (response.status >= 200 && response.status < 300)
      throw Object.assign(new Error('That URL answered, but not with valid JSON'), {
        status: response.status,
        invalidJson: true,
      });
  }
  if (response.status < 200 || response.status >= 300) {
    const detail = (payload as { error?: string })?.error;
    const retryAfter = Object.entries(response.headers).find(
      ([key]) => key.toLowerCase() === 'retry-after',
    )?.[1];
    throw Object.assign(new Error(detail || `HTTP ${response.status}`), {
      status: response.status,
      ...(retryAfter !== undefined ? { retryAfter } : {}),
    });
  }
  return payload as T;
}
export const mediaUrl = (url: string, headers: Record<string, string> = {}) =>
  /^http:\/\/127\.0\.0\.1:\d+\/media\/[a-f0-9-]+$/.test(url)
    ? Promise.resolve(url)
    : invoke<string>('desktop_media_url', { url, headers });
export const readStore = <T>(key: string) => invoke<T | null>('desktop_store_get', { key });
export const writeStore = (key: string, value: unknown) =>
  invoke<void>('desktop_store_put', { key, value });
