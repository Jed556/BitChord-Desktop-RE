import { createStore } from 'zustand/vanilla';
import { desktop, readStore, writeStore } from '@/desktop/api';

const KEY = 'bitchord:desktop-onboarding';
function cachedCompletion(): boolean {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? 'null')?.completed === true;
  } catch {
    return false;
  }
}

export const useOnboarding = createStore<{ completed: boolean }>(() => ({
  completed: cachedCompletion(),
}));

export async function initOnboarding() {
  if (!desktop) return;
  const saved = await readStore<{ completed?: boolean }>('onboarding');
  useOnboarding.setState({ completed: saved?.completed === true });
}

/** Only dismiss setup after its completion has been saved successfully. */
export async function completeOnboarding() {
  const saved = { completed: true };
  if (desktop) await writeStore('onboarding', saved);
  localStorage.setItem(KEY, JSON.stringify(saved));
  useOnboarding.setState(saved);
}
