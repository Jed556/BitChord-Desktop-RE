import { afterEach, expect, it, vi } from 'vitest';
import { invoke, nativeJson } from '@/desktop/api';
afterEach(() => {
  delete (window as any).__TAURI_INTERNALS__;
});
it('passes binary audio and request headers through the native bridge without serializing samples', async () => {
  const call = vi.fn(async () => ({ sampleRate: 44100 }));
  (window as any).__TAURI_INTERNALS__ = { invoke: call };
  const bytes = new Uint8Array([1, 2, 3]).buffer;
  const options = { headers: { 'x-bitchord-decode-id': 'fixture' } };
  await expect(invoke('desktop_automix_decode_start', bytes, options)).resolves.toEqual({
    sampleRate: 44100,
  });
  expect(call).toHaveBeenCalledWith('desktop_automix_decode_start', bytes, options);
  expect(new Uint8Array(bytes)).toEqual(new Uint8Array([1, 2, 3]));
});
it('recognizes an Android verification challenge even when its response is not JSON', async () => {
  (window as any).__TAURI_INTERNALS__ = {
    invoke: vi.fn(async () => ({
      status: 401,
      headers: { 'www-authenticate': 'BitChord error="required"' },
      body: 'Verification required',
    })),
  };
  await expect(nativeJson('https://addon.example/search')).rejects.toMatchObject({
    addonVerificationRequired: true,
  });
});
it('leaves ordinary HTTP errors distinct from an Android verification refusal', async () => {
  (window as any).__TAURI_INTERNALS__ = {
    invoke: vi.fn(async () => ({
      status: 401,
      headers: { 'www-authenticate': 'Bearer' },
      body: '{"error":"Sign in required"}',
    })),
  };
  await expect(nativeJson('https://addon.example/search')).rejects.toThrow('Sign in required');
});

it.each([404, 429, 503])('preserves HTTP %i even when a proxy returns HTML', async (status) => {
  (window as any).__TAURI_INTERNALS__ = {
    invoke: vi.fn(async () => ({ status, headers: {}, body: '<html>Unavailable</html>' })),
  };
  await expect(nativeJson('https://addon.example/manifest.json')).rejects.toMatchObject({
    status,
    message: `HTTP ${status}`,
  });
});

it('attaches Retry-After on HTTP 429 errors case-insensitively', async () => {
  (window as any).__TAURI_INTERNALS__ = {
    invoke: vi.fn(async () => ({
      status: 429,
      headers: { 'Retry-After': '2' },
      body: '{"error":"Rate limited"}',
    })),
  };
  await expect(nativeJson('https://addon.example/search')).rejects.toMatchObject({
    status: 429,
    retryAfter: '2',
    message: 'Rate limited',
  });
});
