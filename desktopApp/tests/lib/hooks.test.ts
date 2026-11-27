import { afterEach, describe, expect, it, vi } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import HookHarness from '../support/HookHarness.svelte';
import { queryClient } from '@/lib/queryClient';
import { fetchSuggestions } from '@/data/music/api';

vi.mock('@/extension/useExtension', () => ({
  extensionQueryKey: ['extension', 'detect'],
  useExtension: () => ({
    current: { state: 'present', extension: { info: { capabilities: ['yt'] } } },
  }),
}));
vi.mock('@/data/music/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/data/music/api')>()),
  fetchSuggestions: vi.fn(async (query: string) => ({
    queries: [{ text: query, typed: query, rest: '' }],
    items: [],
  })),
}));
let component: ReturnType<typeof mount> | undefined;
let target: HTMLDivElement | undefined;
afterEach(async () => {
  if (component) await unmount(component);
  target?.remove();
  component = undefined;
  queryClient.clear();
  vi.useRealTimers();
  vi.clearAllMocks();
});
describe('translated Svelte query hooks', () => {
  it('debounces changing input and fetches the latest value', async () => {
    vi.useFakeTimers();
    target = document.createElement('div');
    document.body.append(target);
    const app = mount(HookHarness, { target });
    component = app;
    flushSync();
    app.setQuery('first');
    flushSync();
    await vi.advanceTimersByTimeAsync(100);
    app.setQuery('second');
    flushSync();
    await vi.advanceTimersByTimeAsync(149);
    expect(fetchSuggestions).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    flushSync();
    await vi.waitFor(() => expect(fetchSuggestions).toHaveBeenCalledWith('second'));
    expect(fetchSuggestions).toHaveBeenCalledTimes(1);
  });
  it('cancels pending debounce work when its component unmounts', async () => {
    vi.useFakeTimers();
    target = document.createElement('div');
    document.body.append(target);
    const app = mount(HookHarness, { target });
    component = app;
    app.setQuery('gone');
    flushSync();
    await unmount(app);
    component = undefined;
    await vi.advanceTimersByTimeAsync(500);
    expect(fetchSuggestions).not.toHaveBeenCalled();
  });
});
