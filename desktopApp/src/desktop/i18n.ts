import { observe } from '@/lib/reactivity.svelte';
import strings from './mobileStrings.json';
import { useDesktopPreferences } from './preferences';
const tables = strings as Record<string, Record<string, string>>;
export const LANGUAGES = [
  { value: 'system', label: 'System' },
  { value: 'en', label: 'English' },
  { value: 'de', label: 'Deutsch' },
  { value: 'es', label: 'Español' },
  { value: 'fr', label: 'Français' },
  { value: 'he', label: 'עברית' },
  { value: 'hi', label: 'हिन्दी' },
  { value: 'id', label: 'Bahasa Indonesia' },
  { value: 'it', label: 'Italiano' },
  { value: 'ja', label: '日本語' },
  { value: 'pl', label: 'Polski' },
  { value: 'pt', label: 'Português' },
  { value: 'ru', label: 'Русский' },
  { value: 'th', label: 'ไทย' },
  { value: 'tr', label: 'Türkçe' },
  { value: 'zh', label: '简体中文' },
  { value: 'zh-Hant', label: '繁體中文' },
];
export function effectiveLanguage(language = useDesktopPreferences.getState().values.language) {
  const requested = language === 'system' ? navigator.language : language;
  return requested === 'zh-TW' || requested === 'zh-HK'
    ? 'zh-Hant'
    : tables[requested]
      ? requested
      : tables[requested.split('-')[0]!]
        ? requested.split('-')[0]!
        : 'en';
}
export function text(key: string, fallback?: string, language = effectiveLanguage()): string {
  return (tables[language]?.[key] ?? tables.en?.[key] ?? fallback ?? key)
    .replace(/\\'/g, "'")
    .replace(/\u2014/g, ',');
}
const titleKeys: Record<string, string> = {
  Home: 'home',
  Explore: 'explore',
  Library: 'library',
  Search: 'search',
  History: 'history',
  Downloads: 'downloads',
  'Local Music': 'local_music',
  'Liked Music': 'liked_music',
  'Cached Songs': 'cached_songs',
  Settings: 'settings',
  Songs: 'songs',
  Artists: 'artists',
  Albums: 'albums',
  'Account & integrations': 'account_integrations',
  Play: 'play',
  Shuffle: 'shuffle',
  Cancel: 'cancel',
  Save: 'save',
  Done: 'done',
};
export function uiTitle(value: string, language = effectiveLanguage()) {
  const key = titleKeys[value];
  return key ? text(key, value, language) : value;
}
export function useI18n() {
  const prefs = observe(useDesktopPreferences);
  const language = () => prefs.current.values.language;
  return {
    t: (key: string, fallback?: string) => text(key, fallback, effectiveLanguage(language())),
    u: (value: string) => uiTitle(value, effectiveLanguage(language())),
    get language() {
      return effectiveLanguage(language());
    },
  };
}
