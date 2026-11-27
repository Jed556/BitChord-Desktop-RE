import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { state } from '@/lib/reactivity.svelte';
import ArtworkColorProbe from '../support/ArtworkColorProbe.svelte';
import { meshPalette } from '@/lib/meshPalette';

let apps: ReturnType<typeof mount>[] = [];
let targets: HTMLElement[] = [];
let decode: ReturnType<typeof vi.fn>;
beforeEach(() => {
  decode = vi.fn(async () => {});
  vi.stubGlobal(
    'Image',
    class {
      src = '';
      decode = decode;
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () =>
      ({
        drawImage: vi.fn(),
        getImageData: (_x: number, _y: number, w: number, h: number) => ({
          data: new Uint8ClampedArray(w * h * 4).fill(80),
        }),
      }) as unknown as CanvasRenderingContext2D,
  );
});
afterEach(async () => {
  for (const app of apps) await unmount(app);
  for (const target of targets) target.remove();
  apps = [];
  targets = [];
  vi.unstubAllGlobals();
});
const probe = (url: ReturnType<typeof state<string | null>>) => {
  const target = document.createElement('div');
  document.body.append(target);
  targets.push(target);
  const app = mount(ArtworkColorProbe, {
    target,
    props: {
      get url() {
        return url.current;
      },
    },
  });
  apps.push(app);
  flushSync();
  return app;
};

it('deduplicates simultaneous color measurements and returns cached colors immediately when revisited', async () => {
  const url = state<string | null>('https://example.com/color-cached.jpg');
  const first = probe(url);
  const second = probe(url);
  await vi.waitFor(() => expect(first.color()).toBeTruthy());
  expect(second.color()).toEqual(first.color());
  expect(decode).toHaveBeenCalledOnce();
  const known = first.color();
  url.current = null;
  flushSync();
  expect(first.color()).toBeNull();
  url.current = 'https://example.com/color-cached.jpg';
  flushSync();
  expect(first.color()).toBe(known);
  expect(decode).toHaveBeenCalledOnce();
});

it('coalesces mesh requests and retries a failed image instead of caching a rejection', async () => {
  const url = 'https://example.com/mesh-cached.jpg';
  const first = meshPalette(url);
  expect(meshPalette(url)).toBe(first);
  expect(await first).toHaveLength(16);
  await meshPalette(url);
  expect(decode).toHaveBeenCalledOnce();
  decode.mockRejectedValueOnce(new Error('image offline'));
  await expect(meshPalette('https://example.com/retry.jpg')).rejects.toThrow('image offline');
  expect(await meshPalette('https://example.com/retry.jpg')).toHaveLength(16);
  expect(decode).toHaveBeenCalledTimes(3);
});
