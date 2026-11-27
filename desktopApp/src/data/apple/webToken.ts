import { lyricsGet } from '@/lyrics/http';

let cachedToken: string | null = null;
let tokenExpiresAtMs = 0;
let retryTokenAfterMs = 0;
let pendingFetch: Promise<string | null> | null = null;

const BUNDLE_REGEX = /\/assets\/index(?:-legacy)?[~-][A-Za-z0-9_-]+\.js/g;
const JWT_REGEX = /ey[A-Za-z0-9_-]+\.ey[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g;

function decodeBase64Url(str: string): string {
  try {
    let b64 = str.replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    return atob(b64);
  } catch {
    return '';
  }
}

export function isWebPlayerToken(jwt: string): boolean {
  try {
    const parts = jwt.split('.');
    if (parts.length < 2 || !parts[0] || !parts[1]) return false;
    const header = decodeBase64Url(parts[0]);
    const payload = decodeBase64Url(parts[1]);
    return header.includes('WebPlayKid') || payload.includes('AMPWebPlay');
  } catch {
    return false;
  }
}

export function tokenExpiry(jwt: string): number | null {
  try {
    const parts = jwt.split('.');
    if (parts.length < 2 || !parts[1]) return null;
    const payloadJson = decodeBase64Url(parts[1]);
    const payload = JSON.parse(payloadJson);
    return typeof payload.exp === 'number' ? payload.exp * 1000 : null;
  } catch {
    return null;
  }
}

export function findBundleScripts(html: string): string[] {
  const matches = html.match(BUNDLE_REGEX);
  return matches ? Array.from(new Set(matches)) : [];
}

export function pickWebPlayerToken(candidates: string[], now = Date.now()): { token: string; expiresAt: number } | null {
  const valid = candidates
    .filter((jwt, idx, arr) => arr.indexOf(jwt) === idx)
    .map((jwt) => ({ jwt, exp: tokenExpiry(jwt) }))
    .filter((item): item is { jwt: string; exp: number } => item.exp !== null && item.exp > now);

  if (!valid.length) return null;

  const webPlay = valid.find((item) => isWebPlayerToken(item.jwt));
  const chosen = webPlay ?? valid[0];
  if (!chosen) return null;
  return { token: chosen.jwt, expiresAt: chosen.exp };
}

/**
 * Apple's anonymous web player bearer token, scraped from its modern web player
 * bundle (via desktop native bridge). Held until shortly before expiration.
 */
export async function appleWebToken(): Promise<string | null> {
  const now = Date.now();
  if (cachedToken && now < tokenExpiresAtMs - 60_000) {
    return cachedToken;
  }
  if (now < retryTokenAfterMs) {
    return null;
  }
  if (pendingFetch) {
    return pendingFetch;
  }

  pendingFetch = (async () => {
    try {
      const page =
        (await lyricsGet('https://music.apple.com/us/browse', { route: 'extension' })) ??
        (await lyricsGet('https://music.apple.com/us/new', { route: 'extension' }));

      if (!page) {
        retryTokenAfterMs = Date.now() + 5 * 60_000;
        return null;
      }

      const scripts = findBundleScripts(page);
      for (const scriptPath of scripts) {
        const source = await lyricsGet(`https://music.apple.com${scriptPath}`, { route: 'extension' });
        if (!source) continue;

        const candidates = source.match(JWT_REGEX) ?? [];
        const picked = pickWebPlayerToken(candidates);
        if (picked) {
          cachedToken = picked.token;
          tokenExpiresAtMs = picked.expiresAt;
          retryTokenAfterMs = 0;
          return picked.token;
        }
      }

      retryTokenAfterMs = Date.now() + 15 * 60_000;
      return null;
    } catch {
      retryTokenAfterMs = Date.now() + 5 * 60_000;
      return null;
    } finally {
      pendingFetch = null;
    }
  })();

  return pendingFetch;
}
