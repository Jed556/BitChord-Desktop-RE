import { computed, effect, read, state, type Value } from '@/lib/reactivity.svelte';
import { desktop, invoke } from './api';
import { LruCache } from '@/lib/lruCache';
const known = new LruCache<string, Promise<string>>(256);
export function useArtworkCache(input: Value<string | null>) {
  const cached = state<{ source: string; url: string } | null>(null),
    epoch = state(0);
  effect(() => {
    const reset = () => {
      known.clear();
      cached.current = null;
      epoch.current += 1;
    };
    window.addEventListener('bitchord:artwork-cleared', reset);
    return () => window.removeEventListener('bitchord:artwork-cleared', reset);
  });
  effect(() => {
    const url = read(input),
      revision = epoch.current;
    if (
      !desktop ||
      !url ||
      !/^https?:/.test(url) ||
      /^http:\/\/127\.0\.0\.1:\d+\/(art|media)\//.test(url)
    )
      return;
    let active = true,
      request = known.get(url);
    if (!request) {
      request = invoke<string>('desktop_art_url', { url });
      known.set(url, request);
      void request.catch(() => {
        if (known.peek(url) === request) known.delete(url);
      });
    }
    void request
      .then((proxy) => {
        if (active) cached.current = { source: url, url: proxy + '?cache=' + revision };
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  });
  return computed(() =>
    cached.current?.source === read(input) ? cached.current.url : read(input),
  );
}
