import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import type { BridgeEvent } from '@/bridge/protocol';
import { queryClient } from '@/lib/queryClient';
import LifecycleHarness from '../support/LifecycleHarness.svelte';

const events = vi.hoisted(() => ({
  listener: null as ((event: BridgeEvent) => void) | null,
  call: vi.fn(),
  unsubscribe: vi.fn(),
}));
vi.mock('@/extension/useExtension', () => ({
  extensionQueryKey: ['extension', 'detect'],
  useExtension: () => ({
    current: {
      state: 'present',
      extension: {
        info: { capabilities: ['spotify'] },
        bridge: {
          call: events.call,
          subscribe: (listener: (event: BridgeEvent) => void) => {
            events.listener = listener;
            return events.unsubscribe;
          },
        },
      },
    },
  }),
}));
vi.mock('@/extension/bridge', () => ({ getBridge: () => ({ call: events.call }) }));
let app: ReturnType<typeof mount> | undefined;
let target: HTMLDivElement;
beforeEach(() => {
  target = document.createElement('div');
  document.body.append(target);
  events.listener = null;
  events.unsubscribe.mockClear();
  events.call.mockReset();
});
afterEach(async () => {
  if (app) await unmount(app);
  app = undefined;
  target.remove();
  queryClient.clear();
});
describe('Svelte hook lifetimes', () => {
  it('updates account state from bridge events and releases its subscription', async () => {
    const signedOut = {
      browserSignedIn: false,
      connected: true,
      signedIn: false,
      user: null,
      problem: null,
    };
    events.call.mockResolvedValue(signedOut);
    queryClient.setQueryData(['extension', 'detect'], {
      info: { capabilities: ['spotify'] },
      bridge: { call: events.call },
    });
    app = mount(LifecycleHarness, { target, props: { mode: 'auth' } });
    await vi.waitFor(() => expect(target.textContent).toBe('Signed out'));
    events.listener?.({
      event: 'spotify.authState',
      data: {
        ...signedOut,
        browserSignedIn: true,
        signedIn: true,
        user: { name: 'Test listener', avatarUrl: null },
      },
    });
    flushSync();
    await vi.waitFor(() => expect(target.textContent).toBe('Test listener'));
    await unmount(app);
    app = undefined;
    expect(events.unsubscribe).toHaveBeenCalledTimes(1);
  });
  it('ignores a stale permission response after the requested origins change', async () => {
    let first!: (value: { granted: string[] }) => void,
      second!: (value: { granted: string[] }) => void;
    events.call
      .mockImplementationOnce(() => new Promise((resolve) => (first = resolve)))
      .mockImplementationOnce(() => new Promise((resolve) => (second = resolve)));
    const mounted = mount(LifecycleHarness, { target, props: { mode: 'permissions' } });
    app = mounted;
    flushSync();
    mounted.setOrigins(['second']);
    flushSync();
    second({ granted: ['second'] });
    await vi.waitFor(() => expect(target.textContent).toBe('granted'));
    first({ granted: [] });
    await Promise.resolve();
    flushSync();
    expect(target.textContent).toBe('granted');
  });
});
