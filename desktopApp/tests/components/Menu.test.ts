import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRawSnippet, flushSync, mount, unmount } from 'svelte';
import Menu from '@/components/Menu.svelte';
import { glassAppearance } from '@/desktop/glass';

describe('Menu animations', () => {
  let app: ReturnType<typeof mount> | undefined;
  let pendingOutro: Promise<void> | undefined;
  let target: HTMLDivElement;
  let anchor: HTMLButtonElement;
  let menuSize = { width: 190, height: 180 };

  const origOffsetWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth');
  const origOffsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
  const origAnimate = HTMLElement.prototype.animate;

  beforeEach(() => {
    vi.clearAllMocks();
    pendingOutro = undefined;
    menuSize = { width: 190, height: 180 };
    glassAppearance.setState({ mode: 'frosted', motion: true });
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1200 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });

    vi.spyOn(HTMLElement.prototype, 'animate').mockImplementation(function (
      this: HTMLElement,
      ...args: Parameters<typeof origAnimate>
    ) {
      const animation = origAnimate.apply(this, args);
      void animation.finished.catch(() => {});
      return animation;
    });

    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
      configurable: true,
      get(this: HTMLElement) {
        if (this.getAttribute('role') === 'menu') {
          return this.style.width ? parseFloat(this.style.width) : menuSize.width;
        }
        return origOffsetWidth?.get ? origOffsetWidth.get.call(this) : 0;
      },
    });
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get(this: HTMLElement) {
        if (this.getAttribute('role') === 'menu') {
          return this.style.height ? parseFloat(this.style.height) : menuSize.height;
        }
        return origOffsetHeight?.get ? origOffsetHeight.get.call(this) : 0;
      },
    });

    target = document.createElement('div');
    anchor = document.createElement('button');
    anchor.getBoundingClientRect = () =>
      ({ left: 100, right: 140, top: 80, bottom: 110, width: 40, height: 30 }) as DOMRect;
    target.append(anchor);
    document.body.append(target);
  });

  afterEach(async () => {
    document.body
      .querySelectorAll('[role="menu"]')
      .forEach((el) => el.getAnimations?.().forEach((animation) => animation.finish()));
    if (pendingOutro) await pendingOutro;
    pendingOutro = undefined;
    if (app) await unmount(app);
    app = undefined;
    target.remove();
    glassAppearance.setState({ mode: 'frosted', motion: false });
    if (origOffsetWidth) {
      Object.defineProperty(HTMLElement.prototype, 'offsetWidth', origOffsetWidth);
    }
    if (origOffsetHeight) {
      Object.defineProperty(HTMLElement.prototype, 'offsetHeight', origOffsetHeight);
    }
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function mountMenu() {
    let bodyNode: Element | undefined;
    const children = createRawSnippet(() => ({
      render: () => '<div data-menu-body><button type="button" role="menuitem">One</button></div>',
      setup(node) {
        bodyNode = node;
      },
    }));
    app = mount(Menu, {
      target,
      props: {
        anchor,
        onClose: vi.fn(),
        label: 'Test menu',
        children,
      },
    });
    flushSync();
    return {
      panel: document.body.querySelector<HTMLElement>('[role="menu"]')!,
      getBody: () => bodyNode!,
    };
  }

  it('smoothly animates width and height on content resize when motion is enabled', async () => {
    const { panel, getBody } = mountMenu();

    expect(panel.style.width).toBe('');
    expect(panel.style.height).toBe('');

    menuSize = { width: 240, height: 340 };
    const extra = document.createElement('button');
    extra.setAttribute('role', 'menuitem');
    extra.textContent = 'Two';
    getBody().append(extra);

    await Promise.resolve();

    expect(panel.style.overflowY).toBe('hidden');
    expect(panel.style.transition).toContain('width 220ms');
    expect(panel.style.transition).toContain('height 220ms');
    expect(panel.style.width).toBe('240px');
    expect(panel.style.height).toBe('340px');

    panel.dispatchEvent(Object.assign(new Event('transitionend'), { propertyName: 'height' }));

    expect(panel.style.transition).toBe('');
    expect(panel.style.width).toBe('');
    expect(panel.style.height).toBe('');
    expect(panel.style.overflowY).toBe('');
  });

  it('skips resize animation when motion is reduced', async () => {
    glassAppearance.setState({ mode: 'frosted', motion: false });
    const { panel, getBody } = mountMenu();

    menuSize = { width: 240, height: 340 };
    getBody().append(document.createElement('div'));

    await Promise.resolve();

    expect(panel.style.transition).toBe('');
    expect(panel.style.width).toBe('');
    expect(panel.style.height).toBe('');
    expect(panel.style.overflowY).toBe('');
  });

  it('plays an out transition and disables pointer events on close when motion is enabled', async () => {
    mountMenu();
    await Promise.resolve();

    pendingOutro = unmount(app!, { outro: true });
    app = undefined;
    flushSync();
    await new Promise((resolve) => setTimeout(resolve, 15));

    const outroPanel = document.body.querySelector<HTMLElement>('[role="menu"]');
    expect(outroPanel).not.toBeNull();
    expect(outroPanel!.inert).toBe(true);
    expect(outroPanel!.style.pointerEvents).toBe('none');

    await pendingOutro;
    pendingOutro = undefined;
    expect(document.body.querySelector('[role="menu"]')).toBeNull();
  });

  it('unmounts immediately without waiting on out transition when motion is reduced', async () => {
    glassAppearance.setState({ mode: 'frosted', motion: false });
    mountMenu();

    pendingOutro = unmount(app!, { outro: true });
    app = undefined;
    flushSync();

    expect(document.body.querySelector('[role="menu"]')).toBeNull();
    await pendingOutro;
    pendingOutro = undefined;
  });

  it('clears closing state and pointer-events restrictions when introstart fires after outrostart', () => {
    const { panel } = mountMenu();
    const backdrop = panel.previousElementSibling as HTMLElement;

    panel.dispatchEvent(new CustomEvent('outrostart'));
    flushSync();
    expect(panel.style.pointerEvents).toBe('none');
    expect(backdrop.style.pointerEvents).toBe('none');

    panel.dispatchEvent(new CustomEvent('introstart'));
    flushSync();
    expect(panel.style.pointerEvents).toBe('');
    expect(backdrop.style.pointerEvents).toBe('');
    expect(panel.classList.contains('pointer-events-none')).toBe(false);
    expect(backdrop.classList.contains('pointer-events-none')).toBe(false);
  });
});
