import { afterEach, beforeEach, expect, it, vi } from 'vitest';
vi.mock('@/desktop/api', () => ({
  desktop: true,
  readStore: vi.fn(),
  writeStore: vi.fn(async () => {}),
}));
import { readStore, writeStore } from '@/desktop/api';
import { initializeSettingsStorage } from '@/desktop/settingsStorage';

let stop: (() => void) | undefined;
// happy-dom binds Storage methods onto each instance; native browsers dispatch
// through the prototype. Model that dispatch here and also verify it in Chromium.
class MemoryStorage implements Storage {
  private data = new Map<string, string>();
  get length() {
    return this.data.size;
  }
  key(index: number) {
    return [...this.data.keys()][index] ?? null;
  }
  getItem(key: string) {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.data.set(key, String(value));
  }
  removeItem(key: string) {
    this.data.delete(key);
  }
  clear() {
    this.data.clear();
  }
}
beforeEach(() => {
  vi.stubGlobal('localStorage', new MemoryStorage());
  vi.stubGlobal('sessionStorage', new MemoryStorage());
  vi.clearAllMocks();
});
afterEach(() => {
  stop?.();
  stop = undefined;
  vi.unstubAllGlobals();
});

it('restores native settings before the stores initialize and removes stale cached values', async () => {
  localStorage.setItem('bitchord:theme', 'light');
  localStorage.setItem('bitchord:lyrics', 'stale');
  localStorage.setItem('unrelated', 'preserved');
  vi.mocked(readStore).mockResolvedValueOnce({
    'bitchord:theme': { format: 'text', value: 'dark' },
    'bitchord:desktop-discord': { format: 'json', value: { state: { enabled: true } } },
    'untrusted-key': { format: 'text', value: 'ignored' },
  });
  stop = await initializeSettingsStorage();
  expect(localStorage.getItem('bitchord:theme')).toBe('dark');
  expect(JSON.parse(localStorage.getItem('bitchord:desktop-discord')!).state.enabled).toBe(true);
  expect(localStorage.getItem('bitchord:lyrics')).toBeNull();
  expect(localStorage.getItem('unrelated')).toBe('preserved');
  expect(localStorage.getItem('untrusted-key')).toBeNull();
});

it('migrates renderer preferences and saves changes without persisting session storage or unrelated keys', async () => {
  vi.mocked(readStore).mockResolvedValueOnce(null);
  localStorage.setItem('bitchord:theme', 'dark');
  stop = await initializeSettingsStorage();
  expect(writeStore).toHaveBeenCalledWith('renderer', {
    'bitchord:theme': { format: 'text', value: 'dark' },
  });
  vi.mocked(writeStore).mockClear();
  sessionStorage.setItem('bitchord:theme', 'light');
  localStorage.setItem('unrelated', 'ignored');
  await Promise.resolve();
  expect(writeStore).not.toHaveBeenCalled();
  localStorage.setItem('bitchord:desktop-discord', JSON.stringify({ state: { enabled: true } }));
  await vi.waitFor(() =>
    expect(writeStore).toHaveBeenCalledWith(
      'renderer',
      expect.objectContaining({
        'bitchord:desktop-discord': { format: 'json', value: { state: { enabled: true } } },
      }),
    ),
  );
  localStorage.removeItem('bitchord:theme');
  await vi.waitFor(() =>
    expect(vi.mocked(writeStore).mock.lastCall?.[1]).not.toHaveProperty('bitchord:theme'),
  );
});
