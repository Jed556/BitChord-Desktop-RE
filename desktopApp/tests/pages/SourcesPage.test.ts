import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
vi.mock('@/desktop/api', () => ({
  desktop: true,
  invoke: vi.fn(),
  nativeRequest: vi.fn(),
  nativeJson: vi.fn(),
  readStore: vi.fn(async () => null),
  writeStore: vi.fn(async () => {}),
}));
import { nativeJson } from '@/desktop/api';
import { jioSaavnSource, useSources, type Source } from '@/desktop/sources';
import SourcesPage from '@/pages/SourcesPage.svelte';
import {
  usePlatformStatus,
  useDesktopPreferences,
  validatePreferences,
} from '@/desktop/preferences';

let app: ReturnType<typeof mount>, target: HTMLDivElement;
const addon: Source = {
  id: 'studio',
  name: 'Studio Hi-Fi',
  kind: 'addon',
  enabled: true,
  url: 'https://studio.example.com',
  settings: {},
  manifest: {
    id: 'studio',
    name: 'Studio Hi-Fi',
    version: '1.0.3',
    resources: ['search', 'stream'],
  },
};
const streaming: Source = {
  ...addon,
  id: 'streaming',
  name: 'Stream Server',
  url: 'https://stream.example.com',
  manifest: { ...addon.manifest!, id: 'streaming', name: 'Stream Server', allowDownloads: false },
};
beforeEach(() => {
  vi.clearAllMocks();
  useDesktopPreferences.setState({ values: validatePreferences(null) });
  usePlatformStatus.setState({
    status: {
      metered: false,
      outputName: 'Speakers',
      outputKind: 'speaker',
      outputTransport: 'builtin',
    },
  });
  vi.mocked(nativeJson).mockImplementation(async (url) =>
    url.includes('studio.example.com') ? addon.manifest : streaming.manifest,
  );
  useSources.setState({ ready: true, sources: [addon, streaming, jioSaavnSource] });
  target = document.createElement('div');
  document.body.append(target);
  app = mount(SourcesPage, { target });
  flushSync();
});
afterEach(async () => {
  await unmount(app);
  target.remove();
});

it('renders source versions, capability text and both download-policy icons', async () => {
  await vi.waitFor(() =>
    expect(target.textContent).toContain('Studio Hi-Fi v1.0.3 · FLAC · Lossless · Hi-Res'),
  );
  expect(target.textContent).toContain('Downloads allowed');
  expect(target.textContent).toContain('Streaming only');
  expect(target.textContent).toContain('Outdated addon');
  expect(target.querySelectorAll('[data-reorder-handle]')).toHaveLength(2);
  expect(target.querySelector('[aria-label="Enable JioSaavn"]')).not.toBeNull();
  expect(target.textContent!.indexOf('JioSaavn')).toBeLessThan(
    target.textContent!.indexOf('YouTube Music'),
  );
  expect(vi.mocked(nativeJson).mock.calls.every(([url]) => !url.includes('jiosaavn'))).toBe(true);
});

it('shows official app verification details in the compact warning tooltip', async () => {
  const manifest = { ...addon.manifest!, bitchordAuth: true };
  vi.mocked(nativeJson).mockResolvedValue(manifest);
  useSources.setState({ sources: [{ ...addon, manifest }] });
  flushSync();
  const row = target.querySelector('[data-reorder-id="studio"]');
  expect(row?.querySelector('[role="status"]')?.textContent).toBe('Studio Hi-Fi v1.0.3 · FLAC · Lossless · Hi-Res');
  const warning = row?.querySelector('[title]');
  expect(warning?.previousElementSibling?.textContent?.trim()).toBe('Downloads allowed');
  expect(warning?.textContent?.trim()).toBe('Official App Only');
  expect(warning?.querySelector('svg')).toBeTruthy();
  expect(warning?.getAttribute('title')).toBe(
    'This add-on requires official app verification, which is unavailable on desktop.',
  );
});

it('keeps output and outdated warnings visible while blocked, then probes after switching to USB', async () => {
  await vi.waitFor(() => expect(target.textContent).toContain('Studio Hi-Fi v1.0.3'));
  const manifest = { ...addon.manifest!, checkValidLossless: true };
  vi.mocked(nativeJson)
    .mockClear()
    .mockImplementation(async (url) => (url.includes('studio') ? manifest : streaming.manifest));
  usePlatformStatus.setState({
    status: {
      metered: false,
      outputName: 'Headphones',
      outputKind: 'headphones',
      outputTransport: 'bluetooth',
    },
  });
  useSources.setState({ sources: [{ ...addon, manifest }, streaming, jioSaavnSource] });
  flushSync();
  const row = target.querySelector('[data-reorder-id="studio"]')!;
  expect(row.textContent).toContain('can’t tell which Bluetooth codec is in use');
  expect(row.textContent).toContain('Outdated addon');
  expect(row.textContent).toContain('Downloads allowed');
  expect(vi.mocked(nativeJson).mock.calls.some(([url]) => url.includes('studio'))).toBe(false);
  usePlatformStatus.setState({
    status: {
      metered: false,
      outputName: 'DAC',
      outputKind: 'headphones',
      outputTransport: 'usb',
    },
  });
  flushSync();
  await vi.waitFor(() =>
    expect(vi.mocked(nativeJson).mock.calls.some(([url]) => url.includes('studio'))).toBe(true),
  );
  expect(row.textContent).not.toContain('Needs a lossless output');
});

it('requires accepting the mismatch warning and preserves opt-in while reordering add-ons', async () => {
  const toggle = target.querySelector<HTMLInputElement>('[aria-label="Enable JioSaavn"]')!;
  toggle.click();
  flushSync();
  expect(toggle.checked).toBe(false);
  expect(useSources.getState().sources.at(-1)?.enabled).toBe(false);
  const confirm = [...target.querySelectorAll('button')].find(
    (button) => button.textContent === 'Enable JioSaavn anyway',
  )!;
  expect(confirm).toBeDefined();
  confirm.click();
  flushSync();
  expect(useSources.getState().sources.at(-1)?.enabled).toBe(true);
  target
    .querySelector('[data-reorder-handle]')!
    .dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }),
    );
  flushSync();
  expect(useSources.getState().sources.map((source) => source.id)).toEqual([
    'streaming',
    'studio',
    'jiosaavn',
  ]);
  expect(useSources.getState().sources.at(-1)?.enabled).toBe(true);
});

it('keeps the saved streaming-only policy visible when a source is unavailable', async () => {
  vi.mocked(nativeJson).mockRejectedValue(new Error('Server unavailable'));
  const row = target.querySelector('[data-reorder-id="streaming"]')!;
  row.querySelector('button')!.click();
  flushSync();
  row.querySelector<HTMLButtonElement>('[aria-label="Test and refresh Stream Server"]')!.click();
  await vi.waitFor(() => expect(row.textContent).toContain('Server unavailable'));
  expect(row.textContent).toContain('Streaming only');
});

it('persists the add-on quality selected from its own manifest options', async () => {
  await vi.waitFor(() => expect(target.textContent).toContain('Studio Hi-Fi v1.0.3'));
  const manifest = {
    ...addon.manifest!,
    settings: [
      {
        key: 'quality',
        options: [
          { value: 'studio', label: 'Studio master' },
          { value: 'high', label: 'High' },
        ],
      },
    ],
  };
  useSources.setState({ sources: [{ ...addon, manifest }, streaming, jioSaavnSource] });
  flushSync();
  const row = target.querySelector('[data-reorder-id="studio"]')!;
  row.querySelector('button')!.click();
  flushSync();
  row
    .querySelector<HTMLButtonElement>('[aria-label="Studio Hi-Fi quality: Studio master"]')!
    .click();
  flushSync();
  [...document.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')]
    .find((button) => button.textContent?.trim() === 'High')!
    .click();
  await vi.waitFor(() => expect(useSources.getState().sources[0]?.settings.quality).toBe('high'));
});

it('renders an editable link at the bottom alongside test and remove buttons', async () => {
  await vi.waitFor(() => expect(target.textContent).toContain('Studio Hi-Fi v1.0.3'));
  const row = target.querySelector('[data-reorder-id="studio"]')!;
  row.querySelector('button')!.click();
  flushSync();

  expect(row.textContent).not.toContain('This add-on is out of date. Ask its developer');
  expect(row.textContent).not.toContain('Used with Lossless streaming and downloads');

  const input = row.querySelector<HTMLInputElement>('input[aria-label="Studio Hi-Fi URL"]')!;
  expect(input).not.toBeNull();
  expect(input.value).toBe(addon.url);

  const parentRow = input.parentElement!;
  const testBtn = parentRow.querySelector('[aria-label="Test and refresh Studio Hi-Fi"]');
  const removeBtn = parentRow.querySelector('[aria-label="Remove Studio Hi-Fi"]');
  expect(testBtn).not.toBeNull();
  expect(removeBtn).not.toBeNull();

  input.value = 'https://studio-new.example.com';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
  flushSync();

  expect(useSources.getState().sources.find((s) => s.id === 'studio')?.url).toBe(
    'https://studio-new.example.com',
  );
});

