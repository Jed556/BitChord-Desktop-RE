import { computed, effect } from '@/lib/reactivity.svelte';
import { useMutation, useQuery } from '@/lib/query';
import type {
  DetectedExtension,
  DiscordPresenceOptions,
  DiscordState,
} from '@bitchord/shared/bridge';
import { createStore as create } from 'zustand/vanilla';
import { persist } from 'zustand/middleware';
import { queryClient } from '@/lib/queryClient';
import { extensionQueryKey, useExtension } from './useExtension';

/**
 * Discord rich presence (prompt §7.2–7.3). The extension holds the account
 * and the gateway; this page only says what's playing. How the card reads is
 * chosen here, with the phone's options (DiscordScreen) and defaults.
 */

export const discordQueryKey = ['discord', 'state'] as const;

const UNAVAILABLE: DiscordState = {
  available: false,
  connected: false,
  enabled: false,
  user: null,
  gateway: 'off',
  problem: null,
};

function detected(): DetectedExtension | null {
  return queryClient.getQueryData<DetectedExtension | null>(extensionQueryKey) ?? null;
}

const supported = (extension: DetectedExtension | null) =>
  !!extension?.info.capabilities.includes('discord');

const adopt = (state: DiscordState) => queryClient.setQueryData(discordQueryKey, state);

export function discordSnapshot(): DiscordState {
  return queryClient.getQueryData<DiscordState>(discordQueryKey) ?? UNAVAILABLE;
}

async function readState(): Promise<DiscordState> {
  const extension = detected();
  if (!extension || !supported(extension)) return UNAVAILABLE;
  const state = await extension.bridge.call('discord.state', {});
  adopt(state);
  return state;
}

export type DiscordStatus =
  { state: 'checking' } | { state: 'unavailable' } | { state: 'ready'; discord: DiscordState };

export function useDiscord() {
  const extension = useExtension();
  const present = computed(() =>
    extension.current.state === 'present' ? extension.current.extension : null,
  );
  const query = useQuery(() => ({
    queryKey: discordQueryKey,
    queryFn: readState,
    enabled: supported(present.current),
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    retry: 1,
  }));
  effect(() => {
    const current = present.current;
    if (!current || !supported(current)) return;
    return current.bridge.subscribe((event) => {
      if (event.event === 'discord.state') adopt(event.data);
    });
  });
  return computed<DiscordStatus>(() => {
    const enabled = supported(present.current);
    if (extension.current.state === 'checking' || (enabled && query.isPending))
      return { state: 'checking' };
    if (!enabled) return { state: 'unavailable' };
    return { state: 'ready', discord: query.data ?? UNAVAILABLE };
  });
}

function bridgeCall() {
  const extension = detected();
  if (!extension) throw new Error('The extension is not installed');
  return extension.bridge;
}

export function useDiscordConnect() {
  return useMutation(() => ({ mutationFn: () => bridgeCall().call('discord.connect', {}) }));
}

export function useDiscordDisconnect() {
  return useMutation(() => ({
    mutationFn: () => bridgeCall().call('discord.disconnect', {}),
    onSuccess: adopt,
  }));
}

export function useDiscordEnabled() {
  return useMutation(() => ({
    mutationFn: (on: boolean) => bridgeCall().call('discord.setEnabled', { enabled: on }),
    onSuccess: adopt,
  }));
}

// ---- How the card reads --------------------------------------------------------

export const DEFAULT_DISCORD_OPTIONS: DiscordPresenceOptions = {
  activityType: 'listening',
  status: 'online',
  useDetails: false,
  activityName: '',
  button1Text: '',
  button1Visible: true,
  button2Text: 'BitChord Desktop RE',
  button2Visible: true,
  showAnimatedArtwork: true,
  animatedArtworkConverter: null,
};

interface DiscordOptionsStore {
  options: DiscordPresenceOptions;
  set: (change: Partial<DiscordPresenceOptions>) => void;
  reset: () => void;
}

export function migrateDiscordOptions(state: unknown): { options: DiscordPresenceOptions } {
  const saved = (state as { options?: Partial<DiscordPresenceOptions> } | null)?.options;
  const options = { ...DEFAULT_DISCORD_OPTIONS, ...saved };
  const shorten = (text: string) => text.replace(/\{(song|artist|album)_name\}/g, '{$1}');
  options.button1Text = shorten(options.button1Text);
  options.button2Text =
    !options.button2Text.trim() || ['Visit BitChord', 'BitChord Desktop'].includes(options.button2Text)
      ? DEFAULT_DISCORD_OPTIONS.button2Text
      : shorten(options.button2Text);
  options.showAnimatedArtwork = saved?.showAnimatedArtwork ?? true;
  options.animatedArtworkConverter = saved?.animatedArtworkConverter ?? null;
  return { options };
}

export const useDiscordOptions = create<DiscordOptionsStore>()(
  persist(
    (set) => ({
      options: DEFAULT_DISCORD_OPTIONS,
      set: (change) => set((s) => ({ options: { ...s.options, ...change } })),
      reset: () => set({ options: DEFAULT_DISCORD_OPTIONS }),
    }),
    { name: 'bitchord:discord', version: 3, migrate: migrateDiscordOptions },
  ),
);
