import { beforeEach, expect, it, vi } from 'vitest';
vi.mock('@/desktop/api', () => ({ desktop: true, readStore: vi.fn(), writeStore: vi.fn() }));
import { readStore, writeStore } from '@/desktop/api';
import { completeOnboarding, initOnboarding, useOnboarding } from '@/onboarding/state';

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.removeItem('bitchord:desktop-onboarding');
  useOnboarding.setState({ completed: false });
});
it('restores completed setup from native storage', async () => {
  vi.mocked(readStore).mockResolvedValue({ completed: true });
  await initOnboarding();
  expect(useOnboarding.getState().completed).toBe(true);
});
it('requires setup when native completion is missing, even if the renderer cache says completed', async () => {
  useOnboarding.setState({ completed: true });
  vi.mocked(readStore).mockResolvedValue(null);
  await initOnboarding();
  expect(useOnboarding.getState().completed).toBe(false);
});
it('saves completion before dismissing setup and keeps it open if saving fails', async () => {
  vi.mocked(writeStore).mockRejectedValueOnce(new Error('Disk unavailable'));
  await expect(completeOnboarding()).rejects.toThrow('Disk unavailable');
  expect(useOnboarding.getState().completed).toBe(false);
  expect(localStorage.getItem('bitchord:desktop-onboarding')).toBeNull();
  vi.mocked(writeStore).mockResolvedValueOnce(undefined);
  await completeOnboarding();
  expect(writeStore).toHaveBeenLastCalledWith('onboarding', { completed: true });
  expect(useOnboarding.getState().completed).toBe(true);
});
