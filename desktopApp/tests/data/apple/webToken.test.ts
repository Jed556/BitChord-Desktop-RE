import { describe, expect, it } from 'vitest';
import {
  findBundleScripts,
  isWebPlayerToken,
  pickWebPlayerToken,
  tokenExpiry,
} from '@/data/apple/webToken';

function mockJwt(header: Record<string, unknown>, payload: Record<string, unknown>): string {
  const enc = (obj: unknown) =>
    btoa(JSON.stringify(obj)).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
  return `${enc(header)}.${enc(payload)}.signature`;
}

describe('Apple web player token scraping', () => {
  it('identifies index bundle scripts with tilde, hyphen, and legacy variants', () => {
    const html = `
      <script src="/assets/index-D7b39a.js"></script>
      <script src="/assets/index~A8c21f.js"></script>
      <script src="/assets/index-legacy-B123f.js"></script>
      <script src="/assets/vendor-99ff.js"></script>
    `;
    const scripts = findBundleScripts(html);
    expect(scripts).toEqual([
      '/assets/index-D7b39a.js',
      '/assets/index~A8c21f.js',
      '/assets/index-legacy-B123f.js',
    ]);
  });

  it('detects web player token from header kid and payload iss', () => {
    const webToken = mockJwt(
      { kid: 'WebPlayKid_1' },
      { iss: 'AMPWebPlay', exp: Math.floor(Date.now() / 1000) + 3600 },
    );
    const otherToken = mockJwt(
      { kid: 'OtherKid' },
      { iss: 'OtherService', exp: Math.floor(Date.now() / 1000) + 3600 },
    );

    expect(isWebPlayerToken(webToken)).toBe(true);
    expect(isWebPlayerToken(otherToken)).toBe(false);
  });

  it('reads token expiry timestamp in milliseconds', () => {
    const expSec = 1750000000;
    const jwt = mockJwt({ alg: 'ES256' }, { exp: expSec });
    expect(tokenExpiry(jwt)).toBe(expSec * 1000);
  });

  it('prioritizes valid web player token over other unexpired JWTs', () => {
    const now = 1700000000000;
    const futureSec = Math.floor(now / 1000) + 7200;
    const pastSec = Math.floor(now / 1000) - 3600;

    const expiredWeb = mockJwt({ kid: 'WebPlayKid' }, { iss: 'AMPWebPlay', exp: pastSec });
    const validOther = mockJwt({ kid: 'Telemetry' }, { iss: 'TelemetryService', exp: futureSec });
    const validWeb = mockJwt({ kid: 'WebPlayKid' }, { iss: 'AMPWebPlay', exp: futureSec + 100 });

    const picked = pickWebPlayerToken([expiredWeb, validOther, validWeb], now);
    expect(picked).not.toBeNull();
    expect(picked?.token).toBe(validWeb);
    expect(picked?.expiresAt).toBe((futureSec + 100) * 1000);
  });
});
