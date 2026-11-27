import { computed, effect, observe, read, state, type Value } from '@/lib/reactivity.svelte';
import { createStore } from 'zustand/vanilla';
import { desktop, invoke } from './api';
import { LruCache } from '@/lib/lruCache';
const known = new LruCache<string, Promise<string>>(64);
const resolved = new LruCache<string, string>(128);
const artworkEpoch = createStore(() => ({ epoch: 0 }));
let listenerAttached = false;

function ensureClearListener(): void {
  if (listenerAttached || typeof window === 'undefined') return;
  listenerAttached = true;
  window.addEventListener('bitchord:artwork-cleared', () => {
    known.clear();
    resolved.clear();
    artworkEpoch.setState((s) => ({ epoch: s.epoch + 1 }));
  });
}

export function clearArtworkProxyMemoryCache(): void {
  known.clear();
}

export function useArtworkCache(input: Value<string | null>) {
  ensureClearListener();
  const epochStore = observe(artworkEpoch);
  const cached = state<{ source: string; revision: number; url: string } | null>(null),
    failedSource = state<{ source: string; revision: number } | null>(null);
  effect(() => {
    const url = read(input),
      revision = epochStore.current.epoch;
    if (
      !desktop ||
      !url ||
      !/^https?:/.test(url) ||
      /^http:\/\/127\.0\.0\.1:\d+\/(art|media)\//.test(url)
    )
      return;
    const hit = resolved.get(url);
    if (hit) {
      cached.current = { source: url, revision, url: hit + '?cache=' + revision };
      return;
    }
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
        resolved.set(url, proxy);
        if (active) cached.current = { source: url, revision, url: proxy + '?cache=' + revision };
      })
      .catch(() => {
        if (active) failedSource.current = { source: url, revision };
      });
    return () => {
      active = false;
    };
  });
  return computed(() => {
    const url = read(input),
      revision = epochStore.current.epoch;
    if (
      !desktop ||
      !url ||
      !/^https?:/.test(url) ||
      /^http:\/\/127\.0\.0\.1:\d+\/(art|media)\//.test(url)
    ) {
      return url;
    }
    if (cached.current?.source === url && cached.current.revision === revision) {
      return cached.current.url;
    }
    const hit = resolved.get(url);
    if (hit) return hit + '?cache=' + revision;
    // Wait for the local disk-cached proxy URL rather than double-fetching the remote CDN URL.
    return failedSource.current?.source === url && failedSource.current.revision === revision
      ? url
      : null;
  });
}
