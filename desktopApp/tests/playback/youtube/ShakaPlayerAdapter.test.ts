import { beforeEach, expect, it, vi } from 'vitest';
import type shaka from 'shaka-player/dist/shaka-player.compiled';
import type { CacheManager, RequestMetadataManager } from 'googlevideo/utils';

const transport = vi.hoisted(() => ({
  schemes: new Map<string, (...args: any[]) => any>(),
  fallback: vi.fn(() => ({ promise: Promise.resolve({}) })),
  unregister: vi.fn(),
}));
vi.mock('shaka-player/dist/shaka-player.compiled', () => ({
  default: {
    net: {
      NetworkingEngine: {
        registerScheme: (scheme: string, plugin: (...args: any[]) => any) =>
          transport.schemes.set(scheme, plugin),
        unregisterScheme: transport.unregister,
        PluginPriority: { PREFERRED: 2 },
      },
      HttpFetchPlugin: { isSupported: () => true, parse: transport.fallback },
    },
    util: {
      AbortableOperation: class {
        constructor(public promise: Promise<unknown>) {}
      },
    },
  },
}));
import { ShakaPlayerAdapter } from '@/playback/youtube/ShakaPlayerAdapter';

function deck() {
  const filters = new Set<Function>();
  const network = {
    registerRequestFilter: (filter: Function) => filters.add(filter),
    unregisterRequestFilter: (filter: Function) => filters.delete(filter),
  };
  const player = { getNetworkingEngine: () => network } as unknown as shaka.Player;
  const metadata = { getRequestMetadata: vi.fn() } as unknown as RequestMetadataManager;
  const adapter = new ShakaPlayerAdapter();
  adapter.initialize(player, metadata, {} as CacheManager);
  return { adapter, metadata, filters };
}

beforeEach(() => {
  transport.schemes.clear();
  vi.clearAllMocks();
});

it('routes overlapping streams through their own SABR metadata and leaves ordinary requests alone', async () => {
  const first = deck();
  const second = deck();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('audio', { status: 200 })),
  );
  const send = (owner?: ReturnType<typeof deck>) => {
    const request = { headers: {}, method: 'GET', retryParameters: { timeout: 0 } };
    owner?.filters.forEach((filter) => filter(1, request));
    return transport.schemes.get('https')!(
      'https://audio.example/song',
      request,
      1,
      vi.fn(),
      vi.fn(),
      {},
    );
  };
  try {
    await send(first).promise;
    expect(first.metadata.getRequestMetadata).toHaveBeenCalledOnce();
    expect(second.metadata.getRequestMetadata).not.toHaveBeenCalled();
    await send(second).promise;
    expect(second.metadata.getRequestMetadata).toHaveBeenCalledOnce();
    second.adapter.dispose();
    expect(second.filters.size).toBe(0);
    expect(transport.unregister).not.toHaveBeenCalled();
    await send(first).promise;
    expect(first.metadata.getRequestMetadata).toHaveBeenCalledTimes(2);
    await send().promise;
    expect(transport.fallback).toHaveBeenCalledOnce();
  } finally {
    first.adapter.dispose();
    vi.unstubAllGlobals();
  }
});
