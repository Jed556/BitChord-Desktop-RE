import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import EqualizerPage from '@/pages/EqualizerPage.svelte';
import { useDesktopPreferences, validatePreferences } from '@/desktop/preferences';
import { EQ_PRESETS } from '@/desktop/equalizer';

let app: ReturnType<typeof mount>, target: HTMLDivElement;
const values = () => useDesktopPreferences.getState().values;
const button = (name: string) =>
  [...target.querySelectorAll('button')].find((node) => node.textContent?.trim() === name)!;
const slider = (name: string) =>
  target.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`)!;
function input(name: string, value: number) {
  const node = slider(name);
  node.value = String(value);
  node.dispatchEvent(new Event('input', { bubbles: true }));
  flushSync();
}

beforeEach(() => {
  useDesktopPreferences.setState({ values: validatePreferences({ equalizerEnabled: true }) });
  target = document.createElement('div');
  document.body.append(target);
  app = mount(EqualizerPage, { target });
  flushSync();
});
afterEach(async () => {
  await unmount(app);
  target.remove();
});

it('keeps both tunings when changing modes, and resets only the active tuning', () => {
  input('Tilt', 4);
  input('Contour', -3);
  button('Manual').click();
  flushSync();
  input('60 Hz', 6);
  input('1000 Hz', -2);
  expect(values().equalizerPreset).toBe('Custom');
  button('Dynamic').click();
  flushSync();
  expect(slider('Tilt').value).toBe('4');
  expect(slider('Contour').value).toBe('-3');
  button('Reset tone').click();
  flushSync();
  expect(values().equalizerBands).toEqual([6, 0, 0, -2, 0, 0, 0]);
  button('Manual').click();
  flushSync();
  expect(slider('60 Hz').value).toBe('6');
  button('Reset all bands').click();
  flushSync();
  expect(values().equalizerPreset).toBe('Flat');
  expect(values().equalizerBands.every((gain) => gain === 0)).toBe(true);
});

it('applies mobile presets, then recognizes edits back to the same preset', async () => {
  button('Manual').click();
  flushSync();
  target.querySelector<HTMLButtonElement>('[aria-label="Equalizer preset: Flat"]')!.click();
  flushSync();
  [...document.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')]
    .find((node) => node.textContent?.trim() === 'Bass boost')!
    .click();
  flushSync();
  await vi.waitFor(() => expect(values().equalizerBands).toEqual(EQ_PRESETS['Bass boost']));
  input('60 Hz', 5);
  expect(values().equalizerPreset).toBe('Custom');
  input('60 Hz', 6);
  expect(values().equalizerPreset).toBe('Bass boost');
});

it('changes contour width without moving either tone axis', () => {
  input('Tilt', -2);
  input('Contour', 5);
  button('Focused').click();
  flushSync();
  expect(values().eqWidth).toBeCloseTo(0.7 / 2.2);
  expect(values().eqTilt).toBe(-2);
  expect(values().eqContour).toBe(5);
  expect(button('Focused').getAttribute('aria-pressed')).toBe('true');
  button('Broad').click();
  flushSync();
  expect(values().eqWidth).toBe(1);
});

it('disables every tuning control when off and restores values when re-enabled', () => {
  input('Tilt', 3);
  const toggle = target.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
  toggle.click();
  flushSync();
  expect(slider('Tilt').disabled).toBe(true);
  expect(slider('Contour').disabled).toBe(true);
  expect(slider('Balance').disabled).toBe(true);
  expect([...target.querySelectorAll('button')].every((node) => node.disabled)).toBe(true);
  toggle.click();
  flushSync();
  expect(slider('Tilt').value).toBe('3');
  expect(button('Manual').disabled).toBe(false);
});

it('centers the balance near zero without resetting it when modes change', () => {
  input('Balance', -0.8);
  expect(target.textContent).toContain('80% left');
  button('Manual').click();
  flushSync();
  expect(values().equalizerBalance).toBe(-0.8);
  input('Balance', 0.02);
  expect(values().equalizerBalance).toBe(0);
  expect(target.textContent).toContain('Center');
});
