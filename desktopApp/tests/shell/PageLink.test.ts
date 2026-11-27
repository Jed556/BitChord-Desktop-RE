import { afterEach, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import PageLink from '@/shell/PageLink.svelte';
import { navigate } from '@/routes';

vi.mock('@/routes', () => ({ navigate: vi.fn() }));
let app: ReturnType<typeof mount>;
let target: HTMLDivElement;
afterEach(async () => {
  if (app) await unmount(app);
  target?.remove();
});

it.each([true, false])(
  'waits for the player navigation handler for a known or resolved destination (%s)',
  async (known) => {
    target = document.createElement('div');
    document.body.append(target);
    let finish!: () => void;
    const onNavigate = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    app = mount(PageLink, {
      target,
      props: { href: known ? '/album/one' : null, resolve: async () => '/artist/one', onNavigate },
    });
    flushSync();
    const link = target.querySelector('a, button')!;
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    link.dispatchEvent(click);
    await vi.waitFor(() => expect(onNavigate).toHaveBeenCalled());
    flushSync();
    expect(click.defaultPrevented).toBe(true);
    expect(onNavigate).toHaveBeenCalledWith(known ? '/album/one' : '/artist/one');
    expect(link.getAttribute('aria-busy')).toBe('true');
    expect(navigate).not.toHaveBeenCalled();
    finish();
    await vi.waitFor(() => {
      flushSync();
      expect(link.hasAttribute('aria-busy')).toBe(false);
    });
  },
);

it('preserves modified clicks on real links', () => {
  target = document.createElement('div');
  document.body.append(target);
  const onNavigate = vi.fn();
  app = mount(PageLink, { target, props: { href: '/artist/one', onNavigate } });
  flushSync();
  const click = new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true });
  target.querySelector('a')!.dispatchEvent(click);
  expect(click.defaultPrevented).toBe(false);
  expect(onNavigate).not.toHaveBeenCalled();
});
