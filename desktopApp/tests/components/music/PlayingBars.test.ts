import { afterEach, expect, it } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import PlayingBars from '@/components/music/PlayingBars.svelte';
import { useUi } from '@/state/ui';

let app: ReturnType<typeof mount> | undefined;
let target: HTMLDivElement;

afterEach(async () => {
  if (app) await unmount(app);
  app = undefined;
  target?.remove();
  useUi.setState({ fullScreen: false });
  window.dispatchEvent(new Event('focus'));
});

it('renders the 3-bar equalizer plate with accessible attributes', () => {
  target = document.createElement('div');
  document.body.append(target);

  app = mount(PlayingBars, {
    target,
    props: { playing: true },
  });
  flushSync();

  const plate = target.querySelector('.playing-bars-plate');
  expect(plate).not.toBeNull();
  expect(plate?.getAttribute('role')).toBe('img');
  expect(plate?.getAttribute('aria-label')).toBe('Now playing');

  const container = target.querySelector('.playing-bars');
  expect(container).not.toBeNull();
  expect(container?.classList.contains('paused')).toBe(false);

  const bars = target.querySelectorAll('.playing-bar');
  expect(bars).toHaveLength(3);
});

it('toggles paused state when playing prop is false', () => {
  target = document.createElement('div');
  document.body.append(target);

  app = mount(PlayingBars, {
    target,
    props: { playing: false },
  });
  flushSync();

  const container = target.querySelector('.playing-bars');
  expect(container?.classList.contains('paused')).toBe(true);
});

it('accepts and applies custom class names', () => {
  target = document.createElement('div');
  document.body.append(target);

  app = mount(PlayingBars, {
    target,
    props: { class: 'custom-modifier-class' },
  });
  flushSync();

  const plate = target.querySelector('.playing-bars-plate');
  expect(plate?.classList.contains('custom-modifier-class')).toBe(true);
});

it('pauses equalizer animation on window blur or fullscreen player and resumes when active', () => {
  target = document.createElement('div');
  document.body.append(target);

  app = mount(PlayingBars, {
    target,
    props: { playing: true },
  });
  flushSync();

  const container = target.querySelector('.playing-bars')!;
  expect(container.classList.contains('paused')).toBe(false);

  window.dispatchEvent(new Event('blur'));
  flushSync();
  expect(container.classList.contains('paused')).toBe(true);

  window.dispatchEvent(new Event('focus'));
  flushSync();
  expect(container.classList.contains('paused')).toBe(false);

  useUi.setState({ fullScreen: true });
  flushSync();
  expect(container.classList.contains('paused')).toBe(true);

  useUi.setState({ fullScreen: false });
  flushSync();
  expect(container.classList.contains('paused')).toBe(false);
});
