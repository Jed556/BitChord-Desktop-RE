import { afterEach, expect, it, vi } from 'vitest';
import { useDesktopPreferences, type DesktopPreferences } from '@/desktop/preferences';
import { initUpdates } from '@/desktop/updates/updateStore';
import { nativeJson } from '@/desktop/api';

vi.mock('@/desktop/api', async (original) => ({
  ...(await original<typeof import('@/desktop/api')>()),
  desktop: true,
  invoke: vi.fn(async () => null),
  nativeJson: vi.fn(async () => []),
}));
vi.mock('@tauri-apps/api/app', () => ({ getVersion: async () => '1.0.0' }));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('checks once on launch, reschedules when frequency changes and stops when disabled', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('__TAURI_INTERNALS__', {});
  await initUpdates();
  expect(nativeJson).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(86_400_000);
  expect(nativeJson).toHaveBeenCalledTimes(1);

  const change = (values: Partial<DesktopPreferences>) =>
    useDesktopPreferences.setState((s) => ({ values: { ...s.values, ...values } }));
  change({ updateFrequency: 'tenMinutes' });
  await vi.advanceTimersByTimeAsync(0);
  expect(nativeJson).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(600_000);
  expect(nativeJson).toHaveBeenCalledTimes(3);
  change({ autoCheckUpdates: false });
  await vi.advanceTimersByTimeAsync(600_000);
  expect(nativeJson).toHaveBeenCalledTimes(3);
});
