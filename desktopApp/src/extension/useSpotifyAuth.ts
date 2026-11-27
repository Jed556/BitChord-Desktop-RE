import { computed, effect } from '@/lib/reactivity.svelte';
import { useMutation, useQuery } from '@/lib/query';
import type { DetectedExtension, SpotifyAuthState } from '@bitchord/shared/bridge';
import { queryClient } from '@/lib/queryClient';
import { extensionQueryKey, useExtension } from './useExtension';

/**
 * The browser's Spotify session as the extension reports it (prompt §7.1):
 * a name and a picture, never the cookie or a token. Kept current like the
 * YouTube one: a read on start, the extension's pushes, a re-read on focus.
 */

export const spotifyAuthQueryKey = ['spotify', 'auth'] as const;

const SIGNED_OUT: SpotifyAuthState = {
  browserSignedIn: false,
  connected: true,
  signedIn: false,
  user: null,
  problem: null,
};

function detected(): DetectedExtension | null {
  return queryClient.getQueryData<DetectedExtension | null>(extensionQueryKey) ?? null;
}

const supported = (extension: DetectedExtension | null) =>
  !!extension?.info.capabilities.includes('spotify');

function adopt(state: SpotifyAuthState): void {
  const before = queryClient.getQueryData<SpotifyAuthState>(spotifyAuthQueryKey);
  queryClient.setQueryData(spotifyAuthQueryKey, state);
  // Another account, or none: every list read as the old one goes.
  if (before && (before.signedIn !== state.signedIn || before.user?.name !== state.user?.name)) {
    void queryClient.resetQueries({ queryKey: ['spotify', 'data'] });
  }
}

async function readAuth(refresh: boolean): Promise<SpotifyAuthState> {
  const extension = detected();
  if (!extension || !supported(extension)) return SIGNED_OUT;
  const state = await extension.bridge.call(
    'spotify.authState',
    { refresh },
    { timeoutMs: 30_000 },
  );
  adopt(state);
  return state;
}

export type SpotifyAuthStatus =
  { state: 'checking' } | { state: 'unavailable' } | { state: 'ready'; auth: SpotifyAuthState };

export function useSpotifyAuth() {
  const extension = useExtension();
  const present = computed(() =>
    extension.current.state === 'present' ? extension.current.extension : null,
  );
  const query = useQuery(() => ({
    queryKey: spotifyAuthQueryKey,
    queryFn: () => readAuth(false),
    enabled: supported(present.current),
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    retry: 1,
  }));
  effect(() => {
    const current = present.current;
    if (!current || !supported(current)) return;
    return current.bridge.subscribe((event) => {
      if (event.event === 'spotify.authState') adopt(event.data);
    });
  });
  return computed<SpotifyAuthStatus>(() => {
    const enabled = supported(present.current);
    if (extension.current.state === 'checking' || (enabled && query.isPending))
      return { state: 'checking' };
    if (!enabled) return { state: 'unavailable' };
    return { state: 'ready', auth: query.data ?? SIGNED_OUT };
  });
}

/** True once Spotify requests will be made as the user. */
export function useSpotifySignedIn() {
  const status = useSpotifyAuth();
  return computed(() => status.current.state === 'ready' && status.current.auth.signedIn);
}

export function useSetSpotifyConnected() {
  return useMutation(() => ({
    mutationFn: async (connected: boolean) => {
      const extension = detected();
      if (!extension) throw new Error('The extension is not installed');
      return extension.bridge.call('spotify.setConnected', { connected });
    },
    onSuccess: adopt,
  }));
}

export function useRefreshSpotifyAuth() {
  return useMutation(() => ({ mutationFn: () => readAuth(true) }));
}

export function openSpotifySignIn(): void {
  if (window.__BITCHORD_DESKTOP__) {
    void window.__BITCHORD_DESKTOP__.signIn('spotify');
    return;
  }
  void detected()?.bridge.call('spotify.signIn', {});
}
