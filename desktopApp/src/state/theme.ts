import { createStore as create } from 'zustand/vanilla';
import { clearThemeReveal, revealThemeFrom } from '@/lib/themeTransition';

export type Theme = 'light' | 'dark';
type Preference = Theme | 'system';
const KEY = 'bitchord:theme';
const systemTheme = (): Theme =>
  window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
function savedPreference(): Preference {
  try {
    const value = localStorage.getItem(KEY);
    return value === 'light' || value === 'dark' ? value : 'system';
  } catch {
    return 'system';
  }
}
const preference = savedPreference();
export const useTheme = create<{
  theme: Theme;
  preference: Preference;
  toggle: (origin?: HTMLElement) => void;
  setPreference: (value: Preference, origin?: HTMLElement) => void;
}>((set, get) => ({
  preference,
  theme: preference === 'system' ? systemTheme() : preference,
  setPreference: (preference, origin) => {
    if (origin) {
      void revealThemeFrom(origin, () => get().setPreference(preference));
      return;
    }
    try {
      if (preference === 'system') localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, preference);
    } catch {}
    set({ preference, theme: preference === 'system' ? systemTheme() : preference });
  },
  toggle: (origin) => {
    if (origin) {
      void revealThemeFrom(origin, () => get().toggle());
      return;
    }
    get().setPreference(get().theme === 'dark' ? 'light' : 'dark');
  },
}));

/** Keep OS defaults until the user chooses, then retain their explicit choice. */
export function initializeTheme() {
  const apply = () => {
    document.documentElement.dataset.theme = useTheme.getState().theme;
  };
  apply();
  const off = useTheme.subscribe(apply);
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  const onSystem = () => {
    if (useTheme.getState().preference === 'system') {
      clearThemeReveal();
      useTheme.setState({ theme: systemTheme() });
    }
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key !== KEY && event.key !== null) return;
    clearThemeReveal();
    const preference = savedPreference();
    useTheme.setState({ preference, theme: preference === 'system' ? systemTheme() : preference });
  };
  media.addEventListener('change', onSystem);
  window.addEventListener('storage', onStorage);
  window.addEventListener('resize', clearThemeReveal);
  const onVisibility = () => {
    if (document.hidden) clearThemeReveal();
  };
  document.addEventListener('visibilitychange', onVisibility);
  return () => {
    clearThemeReveal();
    off();
    media.removeEventListener('change', onSystem);
    window.removeEventListener('storage', onStorage);
    window.removeEventListener('resize', clearThemeReveal);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}
