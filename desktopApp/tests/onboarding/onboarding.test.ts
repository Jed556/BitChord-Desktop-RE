import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import type { YtAuthState } from '@/bridge/protocol';
import { queryClient } from '@/lib/queryClient';
import { useSources, jioSaavnSource } from '@/desktop/sources';
import { useDesktopPreferences } from '@/desktop/preferences';
import { onboardingSteps } from '@/onboarding/steps';
import OnboardingHarness from '../support/OnboardingHarness.svelte';

const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  call: vi.fn(),
  subscribe: vi.fn(() => vi.fn()),
}));
vi.mock('@/desktop/api', () => ({
  desktop: true,
  invoke: native.invoke,
  readStore: vi.fn(async () => null),
  writeStore: vi.fn(async () => {}),
  nativeJson: vi.fn(),
  nativeRequest: vi.fn(),
}));
vi.mock('@/extension/useExtension', () => ({
  extensionQueryKey: ['extension', 'detect'],
  useExtension: () => ({
    current: {
      state: 'present',
      extension: { info: { capabilities: ['yt.auth'] }, bridge: native },
    },
  }),
}));
vi.mock('@/playback/youtube/resolver', () => ({ onSessionChanged: vi.fn() }));

const signedOut: YtAuthState = {
  signedIn: false,
  browserSignedIn: false,
  connected: true,
  active: null,
  accounts: [],
  problem: null,
};
const signedIn: YtAuthState = {
  ...signedOut,
  signedIn: true,
  browserSignedIn: true,
  active: {
    id: 'personal',
    name: 'Listener',
    handle: '@listener',
    avatarUrl: null,
    brand: false,
    authUser: '0',
  },
};
let app: ReturnType<typeof mount> | undefined;
let target: HTMLDivElement;
const button = (label: string) =>
  [...target.querySelectorAll('button')].find((b) => b.textContent?.trim() === label)!;
const click = (label: string) => {
  expect(button(label)).toBeDefined();
  button(label).click();
  flushSync();
};
async function auth(value: YtAuthState) {
  queryClient.setQueryData(['yt', 'auth'], value);
  await vi.waitFor(() => {
    flushSync();
    expect(button('Continue').disabled).toBe(!value.signedIn);
  });
}
beforeEach(() => {
  vi.clearAllMocks();
  native.invoke.mockImplementation(async (cmd) =>
    cmd === 'desktop_scrobbling' ? {} : { connected: false, problem: null },
  );
  native.call.mockResolvedValue(signedOut);
  useSources.setState({ ready: true, sources: [jioSaavnSource] });
  useDesktopPreferences.setState((s) => ({ values: { ...s.values, reduceAnimation: true } }));
  queryClient.setQueryData(['extension', 'detect'], {
    info: { capabilities: ['yt.auth'] },
    bridge: native,
  });
  queryClient.setQueryData(['yt', 'auth'], signedOut);
  target = document.createElement('div');
  document.body.append(target);
});
afterEach(async () => {
  if (app) await unmount(app);
  app = undefined;
  target.remove();
  queryClient.clear();
});
function render(onfinish = vi.fn(async () => {}), extra = false) {
  app = mount(OnboardingHarness, {
    target,
    props: {
      onfinish,
      steps: extra
        ? [
            ...onboardingSteps,
            { ...onboardingSteps[2]!, id: 'extra', title: 'Another optional step' },
          ]
        : onboardingSteps,
    },
  });
  flushSync();
  return onfinish;
}

it('requires a verified YouTube account; opening sign-in and clicking progress cannot bypass it', async () => {
  render();
  expect(button('Continue').disabled).toBe(true);
  expect(target.textContent).not.toContain('Skip this step');
  click('Sign in to YouTube');
  await vi.waitFor(() =>
    expect(native.invoke).toHaveBeenCalledWith('desktop_sign_in', { provider: 'youtube' }),
  );
  await vi.waitFor(() => {
    flushSync();
    expect(button('Sign in to YouTube').disabled).toBe(false);
  });
  expect(button('Continue').disabled).toBe(true);
  expect(target.querySelector<HTMLButtonElement>('[aria-label^="Step 3"]')?.disabled).toBe(true);
  await auth(signedIn);
  click('Continue');
  expect(target.querySelector('h1')?.textContent).toBe('Make it yours');
  expect(target.textContent).toContain('Spotify');
  expect(target.textContent).toContain('Last.fm');
  expect(target.textContent).toContain('ListenBrainz');
  expect(target.textContent).toContain('Show what you’re playing');
});

it('allows skipping both optional steps and only finishes at the end', async () => {
  const finish = render();
  await auth(signedIn);
  click('Continue');
  click('Skip this step');
  expect(target.querySelector('h1')?.textContent).toBe('Choose your music sources');
  expect(finish).not.toHaveBeenCalled();
  expect(target.textContent).toContain('YouTube Music');
  click('Skip & finish');
  await vi.waitFor(() => expect(finish).toHaveBeenCalledOnce());
});

it('supports back navigation and returns to the required step if the session is lost', async () => {
  const finish = render();
  await auth(signedIn);
  click('Continue');
  click('Skip this step');
  click('Back');
  expect(target.querySelector('h1')?.textContent).toBe('Make it yours');
  queryClient.setQueryData(['yt', 'auth'], signedOut);
  await vi.waitFor(() => {
    flushSync();
    expect(target.querySelector('h1')?.textContent).toBe('Sign in to YouTube');
  });
  expect(button('Continue').disabled).toBe(true);
  expect(finish).not.toHaveBeenCalled();
});

it('supports additional registered steps and retries failed completion', async () => {
  const finish = vi
    .fn<() => Promise<void>>()
    .mockRejectedValueOnce(new Error('Disk unavailable'))
    .mockResolvedValue(undefined);
  render(finish, true);
  await auth(signedIn);
  click('Continue');
  click('Skip this step');
  click('Skip this step');
  expect(target.textContent).toContain('Step 4 of 4');
  expect(target.querySelector('h1')?.textContent).toBe('Another optional step');
  click('Start listening');
  await vi.waitFor(() => {
    flushSync();
    expect(target.querySelector('[role="alert"]')?.textContent).toContain('Disk unavailable');
  });
  click('Start listening');
  await vi.waitFor(() => expect(finish).toHaveBeenCalledTimes(2));
});

it('renders channel/user photos in the Listen as list and selects clicked profiles', async () => {
  native.call.mockResolvedValue({ ok: true });
  render();
  await auth({
    ...signedIn,
    active: {
      id: 'personal',
      name: 'Jed556',
      handle: '@Jed556',
      avatarUrl: null,
      brand: false,
      authUser: '0',
    },
    accounts: [
      {
        authUser: '0',
        name: 'Jed556',
        email: 'jed@example.com',
        avatarUrl: 'https://example.com/account.jpg',
        channels: [
          {
            id: 'personal',
            name: 'Jed556',
            handle: '@Jed556',
            avatarUrl: null,
            brand: false,
          },
          {
            id: 'brand-with-photo',
            name: 'Jed',
            handle: '@556jed',
            avatarUrl: 'https://example.com/brand.jpg',
            brand: true,
          },
          {
            id: 'brand-no-photo',
            name: 'Studio',
            handle: '@studio',
            avatarUrl: null,
            brand: true,
          },
        ],
      },
    ],
  });

  const profiles = [...target.querySelectorAll<HTMLButtonElement>('.profiles .profile')];
  expect(profiles).toHaveLength(3);
  expect(profiles[0]!.querySelector<HTMLImageElement>('.profile-avatar img')?.getAttribute('src')).toBe(
    'https://example.com/account.jpg',
  );
  expect(profiles[1]!.querySelector<HTMLImageElement>('.profile-avatar img')?.getAttribute('src')).toBe(
    'https://example.com/brand.jpg',
  );
  expect(profiles[2]!.querySelector('.profile-avatar img')).toBeNull();
  expect(target.querySelector<HTMLImageElement>('.account-avatar img')?.getAttribute('src')).toBe(
    'https://example.com/account.jpg',
  );

  profiles[1]!.click();
  await vi.waitFor(() =>
    expect(native.call).toHaveBeenCalledWith('yt.selectChannel', { channelId: 'brand-with-photo' }),
  );
});
