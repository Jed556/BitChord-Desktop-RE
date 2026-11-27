import { afterEach, beforeEach, expect, it } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import SettingsPage from '@/pages/SettingsPage.svelte';
import { parseRoute, route } from '@/routes';

let app: ReturnType<typeof mount>, target: HTMLDivElement;

const searchInput = () =>
  target.querySelector<HTMLInputElement>('input[aria-label="Search settings"]');
const clearButton = () =>
  target.querySelector<HTMLButtonElement>('button[aria-label="Clear search"]');

function setSearch(value: string) {
  const input = searchInput()!;
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  flushSync();
}

beforeEach(() => {
  sessionStorage.removeItem('bitchord:settings-search');
  route.set(parseRoute('/settings'));
  target = document.createElement('div');
  document.body.append(target);
  app = mount(SettingsPage, { target });
  flushSync();
});

afterEach(async () => {
  sessionStorage.removeItem('bitchord:settings-search');
  await unmount(app);
  target.remove();
});

it('filters settings when typing and reveals the Clear search button', () => {
  expect(clearButton()).toBeNull();
  setSearch('equalizer');
  expect(clearButton()).not.toBeNull();
  expect(target.querySelector('[data-setting="equalizer"]')).not.toBeNull();
  expect(target.querySelector('[data-setting="downloads"]')).toBeNull();
});

it('clears the query and restores focus when clicking Clear search', () => {
  setSearch('equalizer');
  clearButton()!.click();
  flushSync();
  expect(searchInput()!.value).toBe('');
  expect(clearButton()).toBeNull();
  expect(document.activeElement).toBe(searchInput());
});

it('clears a non-empty query when pressing Escape', () => {
  setSearch('discord');
  searchInput()!.focus();
  searchInput()!.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
  );
  flushSync();
  expect(searchInput()!.value).toBe('');
});

it('focuses the search input on Ctrl+F', () => {
  window.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true, cancelable: true }),
  );
  expect(document.activeElement).toBe(searchInput());
});

it('renders the localized empty state and clears from its button', () => {
  setSearch('zzznomatch');
  expect(target.textContent).toContain('No settings match “zzznomatch”');
  const emptyClear = [...target.querySelectorAll('button')].find(
    (node) => node.textContent?.trim() === 'Clear search',
  )!;
  emptyClear.click();
  flushSync();
  expect(searchInput()!.value).toBe('');
});

it('keeps the search bar available inside category pages and searches across all settings', () => {
  route.set(parseRoute('/settings/playback'));
  flushSync();
  expect(searchInput()).not.toBeNull();
  expect(target.querySelector('[data-setting="equalizer"]')).not.toBeNull();
  expect(target.querySelector('[data-setting="glass_style"]')).toBeNull();
  setSearch('glass');
  expect(target.querySelector('[data-setting="glass_style"]')).not.toBeNull();
});
