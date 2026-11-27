import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchSourceAudio } from '@/playback/automix/fetchAudio';
vi.mock('@/playback/youtube/botguard', () => ({ botguard: {} }));
vi.mock('@/extension/useYtAuth', () => ({ ytAuthSnapshot: () => ({ signedIn: false }) }));
vi.mock('@/playback/youtube/innertube', () => ({
  getInnertube: vi.fn(),
  getSignedInnertube: vi.fn(),
}));
vi.mock('@/playback/youtube/resolver', () => ({
  resolvePlayer: vi.fn(),
  UnplayableError: Error,
  usesWebPo: vi.fn(),
}));
afterEach(() => vi.unstubAllGlobals());
describe('repository AutoMix analysis audio', () => {
  it('preserves the exact provider bytes', async () => {
    const bytes = new Uint8Array([102, 76, 97, 67, 0, 1, 255]);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(bytes)));
    expect(new Uint8Array(await fetchSourceAudio('http://127.0.0.1/audio'))).toEqual(bytes);
  });
  it('refuses oversized analysis before buffering the file', async () => {
    const cancel = vi.fn();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        headers: new Headers({ 'content-length': String(100 * 1024 * 1024) }),
        body: { cancel },
      }),
    );
    await expect(fetchSourceAudio('http://127.0.0.1/audio')).rejects.toThrow('memory budget');
    expect(cancel).toHaveBeenCalledOnce();
  });
  it('propagates an unavailable provider rather than analysing its error document', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('provider failed', { status: 530 })),
    );
    await expect(fetchSourceAudio('http://127.0.0.1/audio')).rejects.toThrow('HTTP 530');
  });
});
