import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import type { BridgeEvent, YtAuthState } from '@/bridge/protocol';
import { queryClient } from '@/lib/queryClient';
import AccountControlHarness from '../support/AccountControlHarness.svelte';
import Select from '@/components/Select.svelte';

const bridge = vi.hoisted(() => ({
  call: vi.fn(),
  subscribe: vi.fn<(listener: (event: BridgeEvent) => void) => () => void>(),
  invoke: vi.fn(),
  listener: null as ((event: BridgeEvent) => void) | null,
}));
vi.mock('@/extension/useExtension', () => ({
  extensionQueryKey: ['extension', 'detect'],
  useExtension: () => ({
    current: { state: 'present', extension: { info: { capabilities: ['yt.auth'] }, bridge } },
  }),
}));
vi.mock('@/desktop/api', () => ({ desktop: true, invoke: bridge.invoke }));
vi.mock('@/playback/youtube/resolver', () => ({ onSessionChanged: vi.fn() }));

const personal = {
  id: 'personal',
  name: 'A very long listener name',
  avatarUrl: null,
  handle: '@listener',
  brand: false,
};
const brand = { id: 'brand', name: 'Studio', avatarUrl: null, handle: '@studio', brand: true };
const signedIn: YtAuthState = {
  browserSignedIn: true,
  connected: true,
  signedIn: true,
  problem: null,
  accounts: [
    {
      authUser: '0',
      name: 'Listener',
      email: 'listener@example.test',
      avatarUrl: null,
      channels: [personal, brand],
    },
  ],
  active: { ...personal, authUser: '0' },
};
let app: ReturnType<typeof mount> | undefined, target: HTMLDivElement;
beforeEach(() => {
  target = document.createElement('div');
  document.body.append(target);
  bridge.call.mockReset();
  bridge.invoke.mockReset();
  bridge.invoke.mockResolvedValue(undefined);
  bridge.listener = null;
  bridge.subscribe.mockImplementation((listener: (event: BridgeEvent) => void) => {
    bridge.listener = listener;
    return vi.fn();
  });
  queryClient.setQueryData(['extension', 'detect'], {
    info: { capabilities: ['yt.auth'] },
    bridge,
  });
});
afterEach(async () => {
  if (app) await unmount(app);
  app = undefined;
  target.remove();
  queryClient.clear();
});
function render(auth: YtAuthState) {
  queryClient.setQueryData(['yt', 'auth'], auth);
  app = mount(AccountControlHarness, { target });
  flushSync();
}
const click = (element: Element | null) => {
  expect(element).not.toBeNull();
  (element as HTMLElement).click();
  flushSync();
};
const key = (value: string) => {
  document.dispatchEvent(
    new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true }),
  );
  flushSync();
};

describe('desktop account control', () => {
  it('waits for saved-session restoration at startup without opening sign-in', async () => {
    let restored!: (auth: YtAuthState) => void;
    bridge.call.mockReturnValue(new Promise<YtAuthState>((resolve) => (restored = resolve)));
    app = mount(AccountControlHarness, { target });
    flushSync();
    await vi.waitFor(() =>
      expect(bridge.call).toHaveBeenCalledWith(
        'yt.authState',
        { refresh: false },
        { timeoutMs: 60_000 },
      ),
    );
    expect(target.querySelector('button')?.disabled).toBe(true);
    restored(signedIn);
    await vi.waitFor(() =>
      expect(target.querySelector('button')?.title).toBe(`Signed in as ${personal.name}`),
    );
    expect(bridge.invoke).not.toHaveBeenCalled();
  });
  it('opens native sign-in from the signed-out pill', async () => {
    render({
      browserSignedIn: false,
      connected: true,
      signedIn: false,
      accounts: [],
      active: null,
      problem: null,
    });
    expect(target.textContent?.trim()).toBe('Sign In');
    click(target.querySelector('button'));
    await vi.waitFor(() =>
      expect(bridge.invoke).toHaveBeenCalledWith('desktop_sign_in', { provider: 'youtube' }),
    );
  });
  it('reconnects an available browser session and updates the displayed account', async () => {
    bridge.call.mockResolvedValue(signedIn);
    render({ ...signedIn, connected: false, signedIn: false, active: null });
    expect(target.textContent?.trim()).toBe('Connect');
    click(target.querySelector('button'));
    await vi.waitFor(() =>
      expect(bridge.call).toHaveBeenCalledWith('yt.setConnected', { connected: true }),
    );
    await vi.waitFor(() =>
      expect(target.querySelector('button')?.title).toBe(`Signed in as ${personal.name}`),
    );
  });
  it('reopens native sign-in for an expired session and adopts the recovered account', async () => {
    let opened!: () => void;
    bridge.invoke.mockReturnValue(new Promise<void>((resolve) => (opened = resolve)));
    render({ ...signedIn, signedIn: false, active: null, problem: 'Session expired' });
    expect(target.textContent?.trim()).toBe('Retry Sign-In');
    click(target.querySelector('button'));
    await vi.waitFor(() =>
      expect(bridge.invoke).toHaveBeenCalledWith('desktop_sign_in', { provider: 'youtube' }),
    );
    expect(target.querySelector('button')?.disabled).toBe(true);
    expect(target.textContent?.trim()).toBe('Signing in…');
    click(target.querySelector('button'));
    expect(bridge.invoke).toHaveBeenCalledTimes(1);
    opened();
    await vi.waitFor(() => expect(target.querySelector('button')?.disabled).toBe(false));
    bridge.listener?.({ event: 'yt.authState', data: signedIn });
    await vi.waitFor(() =>
      expect(target.querySelector('button')?.title).toBe(`Signed in as ${personal.name}`),
    );
  });
  it('shows a failed retry and lets the user open sign-in again', async () => {
    bridge.invoke.mockRejectedValueOnce(new Error('Sign-in window could not open'));
    render({ ...signedIn, signedIn: false, active: null, problem: 'Session expired' });
    click(target.querySelector('button'));
    await vi.waitFor(() =>
      expect(target.querySelector('[role="alert"]')?.textContent).toContain(
        'Sign-in window could not open',
      ),
    );
    expect(target.querySelector('button')?.disabled).toBe(false);
    click(target.querySelector('button'));
    await vi.waitFor(() => expect(bridge.invoke).toHaveBeenCalledTimes(2));
    expect(target.querySelector('[role="alert"]')).toBeNull();
  });
  it('groups channels, restores keyboard focus, switches identity and disconnects', async () => {
    render(signedIn);
    const opener = target.querySelector('button')!;
    expect(opener.textContent).toContain('Account');
    click(opener);
    const menu = document.querySelector('[role="menu"]')!;
    expect(target.contains(menu)).toBe(false);
    expect(menu.querySelector('[role="group"]')?.getAttribute('aria-label')).toBe(
      'listener@example.test',
    );
    expect(menu.querySelector('[aria-checked="true"]')?.textContent).toContain(personal.name);
    expect(menu.textContent).toContain('Brand');
    key('Escape');
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(opener);
    click(opener);
    click(
      [...document.querySelectorAll('[role="menuitem"]')].find((e) =>
        e.textContent?.includes('Add Account'),
      )!,
    );
    await vi.waitFor(() =>
      expect(bridge.invoke).toHaveBeenCalledWith('desktop_open_url', {
        url: expect.stringContaining('prompt=select_account'),
      }),
    );
    bridge.call.mockResolvedValue({ ...signedIn, active: { ...brand, authUser: '0' } });
    click(opener);
    click(document.querySelectorAll('[role="menuitemradio"]')[1]!);
    await vi.waitFor(() =>
      expect(bridge.call).toHaveBeenCalledWith('yt.selectChannel', { channelId: 'brand' }),
    );
    await vi.waitFor(() => expect(opener.title).toBe('Signed in as Studio'));
    bridge.call.mockResolvedValue({ ...signedIn, connected: false, signedIn: false, active: null });
    click(opener);
    click(
      [...document.querySelectorAll('[role="menuitem"]')].find((e) =>
        e.textContent?.includes('Disconnect'),
      )!,
    );
    await vi.waitFor(() =>
      expect(bridge.call).toHaveBeenCalledWith('yt.setConnected', { connected: false }),
    );
    await vi.waitFor(() => expect(target.textContent?.trim()).toBe('Connect'));
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });
});

describe('settings pop-up selector', () => {
  it('supports keyboard traversal and commits selection with focus returned to the trigger', () => {
    const onChange = vi.fn();
    app = mount(Select, {
      target,
      props: {
        label: 'Quality',
        value: 'high',
        options: [
          { value: 'high', label: 'High' },
          { value: 'low', label: 'Low' },
        ],
        onChange,
      },
    });
    flushSync();
    const opener = target.querySelector('button')!;
    click(opener);
    expect(document.activeElement?.textContent).toContain('High');
    key('End');
    expect(document.activeElement?.textContent).toContain('Low');
    click(document.activeElement);
    expect(onChange).toHaveBeenCalledWith('low', opener);
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });
  it('closes on page scroll and releases the portal when unmounted', async () => {
    app = mount(Select, {
      target,
      props: {
        label: 'Quality',
        value: 'high',
        options: [{ value: 'high', label: 'High' }],
        onChange: vi.fn(),
      },
    });
    flushSync();
    click(target.querySelector('button'));
    document.dispatchEvent(new Event('scroll'));
    flushSync();
    expect(document.querySelector('[role="menu"]')).toBeNull();
    click(target.querySelector('button'));
    expect(document.querySelector('[role="menu"]')).not.toBeNull();
    await unmount(app);
    app = undefined;
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.querySelector('[aria-hidden="true"][role="presentation"]')).toBeNull();
  });
});
