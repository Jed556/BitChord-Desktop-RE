import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, tick, unmount } from 'svelte';
import TooltipHost from '@/tooltip/TooltipHost.svelte';
import { tooltipManager } from '@/tooltip/tooltipManager';
import { useTooltipStore } from '@/tooltip/tooltipStore';

let app: ReturnType<typeof mount> | undefined;
let target: HTMLDivElement;
const originalAnimate = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate');

function button(text: string, left = 100, top = 100) {
  const node = document.createElement('button');
  node.title = text;
  vi.spyOn(node, 'getBoundingClientRect').mockReturnValue(new DOMRect(left, top, 50, 30));
  target.append(node);
  return node;
}

function hover(node: HTMLElement) {
  const rect = node.getBoundingClientRect();
  node.dispatchEvent(
    new MouseEvent('mouseover', {
      bubbles: true,
      clientX: rect.left + 10,
      clientY: rect.top + 10,
    }),
  );
}

async function settle(ms = 0) {
  await vi.advanceTimersByTimeAsync(ms);
  flushSync();
  await tick();
  flushSync();
}

function start() {
  app = mount(TooltipHost, { target });
  flushSync();
}

beforeEach(() => {
  vi.useFakeTimers();
  tooltipManager.resetForTesting();
  useTooltipStore.getState().reset();
  target = document.createElement('div');
  // The portal must escape even a clipped app container.
  target.style.overflow = 'hidden';
  document.body.append(target);
});

afterEach(async () => {
  if (app) await unmount(app);
  app = undefined;
  tooltipManager.resetForTesting();
  target.remove();
  document.documentElement.removeAttribute('data-reduce-animation');
  vi.useRealTimers();
  vi.unstubAllGlobals();
  if (originalAnimate) Object.defineProperty(HTMLElement.prototype, 'animate', originalAnimate);
  else delete (HTMLElement.prototype as Partial<HTMLElement>).animate;
});

describe('AutoMIDIPlayer tooltip host', () => {
  it('animates the shared shell and sweeps changed text, unless motion is reduced', async () => {
    const animate = vi.fn((_keyframes: Keyframe[], _options: KeyframeAnimationOptions) => ({
      cancel: vi.fn(),
      finished: Promise.resolve(),
    }));
    Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: animate });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(100, 80, 100, 23),
    );
    const first = button('First');
    const second = button('Longer second label', 160);
    start();
    hover(first);
    await settle(150);
    hover(second);
    await settle();
    expect(animate).toHaveBeenCalledTimes(5);
    expect(animate.mock.calls[0]?.[0]).toEqual([
      { translate: '0px 0px' },
      { translate: '0px 0px' },
    ]);
    expect(document.querySelector('.bitchord-tooltip-label[aria-hidden="true"]')).toBeNull();
    animate.mockClear();
    document.documentElement.dataset.reduceAnimation = 'true';
    hover(first);
    await settle();
    expect(animate).not.toHaveBeenCalled();
    expect(document.querySelector('.bitchord-tooltip-label')?.textContent).toBe('First');
  });

  it('starts interception on mount and renders the styled tooltip outside app clipping', async () => {
    const node = button('Play music');
    node.setAttribute('aria-label', 'Play');
    start();
    expect(node.hasAttribute('title')).toBe(false);
    expect(node.getAttribute('data-tooltip')).toBe('Play music');
    expect(node.getAttribute('aria-label')).toBe('Play');

    hover(node);
    await settle(150);
    const portal = document.querySelector('.bitchord-tooltip-portal-root')!;
    expect(portal.parentElement).toBe(document.body);
    expect(portal.querySelector('[role="tooltip"]')?.getAttribute('aria-hidden')).toBe('false');
    expect(portal.querySelector('.bitchord-tooltip-label')?.textContent).toBe('Play music');
    expect(portal.querySelector('.bitchord-tooltip-surface')).not.toBeNull();
    expect(portal.querySelector('.bitchord-tooltip-anim.is-visible')).not.toBeNull();
  });

  it('supports keyboard focus and Escape dismissal', async () => {
    const node = button('Keyboard action');
    start();
    node.focus();
    await settle(150);
    expect(useTooltipStore.getState().isVisible).toBe(true);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await settle();
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
  });

  it('keeps tooltips dismissed through player focus restoration and reopening', async () => {
    const opener = button('Expand player');
    const pill = button('Close player');
    start();

    hover(opener);
    await settle(150);
    expect(useTooltipStore.getState().isVisible).toBe(true);

    tooltipManager.focusWithoutTooltip(pill);
    await settle(150);
    expect(document.activeElement).toBe(pill);
    expect(document.querySelector('[role="tooltip"]')).toBeNull();

    // Hover still works after automatic focus.
    hover(pill);
    await settle(150);
    expect(useTooltipStore.getState().isVisible).toBe(true);

    tooltipManager.hide(true);
    tooltipManager.focusWithoutTooltip(opener);
    pill.remove();
    await settle(150);
    expect(document.activeElement).toBe(opener);
    expect(document.querySelector('[role="tooltip"]')).toBeNull();

    const reopenedPill = button('Close player');
    tooltipManager.focusWithoutTooltip(reopenedPill);
    await settle(150);
    expect(document.activeElement).toBe(reopenedPill);
    expect(document.querySelector('[role="tooltip"]')).toBeNull();

    // Keyboard navigation can still display the focused control's tooltip.
    opener.focus();
    await settle(150);
    expect(useTooltipStore.getState().isVisible).toBe(true);
  });

  it('does not revive a pending tooltip during a closing player transition', async () => {
    const player = document.createElement('div');
    target.append(player);
    const pill = button('Close player');
    player.append(pill);
    start();
    hover(pill);
    player.setAttribute('data-tooltip-disabled', 'true');
    tooltipManager.hide(true);
    hover(pill);
    pill.focus();
    await settle(300);
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
  });

  it('hands off adjacent controls immediately and exits after the pointer leaves', async () => {
    const first = button('First');
    const second = button('A longer second label', 160);
    start();
    hover(first);
    await settle(150);
    first.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: second }));
    hover(second);
    expect(useTooltipStore.getState().isVisible).toBe(true);
    expect(useTooltipStore.getState().morphContent).toBe(true);
    await settle();
    expect(document.querySelector('.bitchord-tooltip-label')?.textContent).toBe(
      'A longer second label',
    );
    second.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
    await settle(300);
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
  });

  it('uses measured box size when flipping and containing the tooltip at a viewport edge', async () => {
    const node = button('Edge', 0, 1);
    start();
    hover(node);
    await settle(150);
    const box = document.querySelector<HTMLElement>('.bitchord-tooltip-box')!;
    Object.defineProperties(box, {
      offsetWidth: { configurable: true, value: 200 },
      offsetHeight: { configurable: true, value: 60 },
    });
    tooltipManager.updatePosition();
    await settle();
    const { coords } = useTooltipStore.getState();
    expect(coords.actualPosition).toBe('bottom');
    expect(coords.left).toBe(108);
    expect(coords.top).toBe(37);
    expect(document.querySelector('.bitchord-tooltip-wrapper.pos-bottom')).not.toBeNull();
  });

  it('updates a hovered native title and direct tooltip label, and clears an empty title', async () => {
    const node = button('Play');
    start();
    hover(node);
    await settle(150);
    node.title = 'Pause';
    await settle(20);
    expect(node.hasAttribute('title')).toBe(false);
    expect(document.querySelector('.bitchord-tooltip-label')?.textContent).toBe('Pause');
    node.setAttribute('data-tooltip', 'Resume');
    await settle(20);
    expect(document.querySelector('.bitchord-tooltip-label')?.textContent).toBe('Resume');
    node.title = '';
    await settle(20);
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
    expect(node.hasAttribute('data-tooltip')).toBe(false);
  });

  it('intercepts newly inserted controls and dismisses when an active control is removed', async () => {
    start();
    const node = button('New control');
    await settle(20);
    expect(node.hasAttribute('title')).toBe(false);
    hover(node);
    await settle(150);
    node.remove();
    await settle(20);
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
  });

  it('suppresses clicked controls until the pointer leaves', async () => {
    const node = button('Click action');
    start();
    hover(node);
    await settle(150);
    node.click();
    hover(node);
    await settle(150);
    expect(useTooltipStore.getState().isVisible).toBe(false);
    node.dispatchEvent(new MouseEvent('mouseleave'));
    hover(node);
    await settle(150);
    expect(useTooltipStore.getState().isVisible).toBe(true);
  });

  it('respects disabled tooltip regions and restores arrows, variants, and custom width', async () => {
    const node = button('Warning');
    node.setAttribute('data-tooltip-arrow', '');
    node.setAttribute('data-tooltip-variant', 'danger');
    target.setAttribute('data-tooltip-disabled', 'true');
    start();
    hover(node);
    await settle(150);
    expect(useTooltipStore.getState().isVisible).toBe(false);
    target.removeAttribute('data-tooltip-disabled');
    tooltipManager.show(node, {
      text: 'Warning',
      variant: 'danger',
      arrow: true,
      maxWidth: '180px',
    });
    await settle(150);
    const box = document.querySelector<HTMLElement>('.bitchord-tooltip-box.danger')!;
    expect(box).not.toBeNull();
    expect(box.style.getPropertyValue('--tooltip-max-width')).toBe('180px');
    expect(box.querySelector('.bitchord-tooltip-arrow.arrow-top')).not.toBeNull();
  });

  it('honors the app reduced animation preference when dismissing', async () => {
    const node = button('Reduced motion');
    start();
    hover(node);
    await settle(150);
    document.documentElement.dataset.reduceAnimation = 'true';
    node.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
    await settle(121);
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
  });

  it('removes global listeners and the portal on unmount and can mount again cleanly', async () => {
    const node = button('Lifecycle');
    start();
    await unmount(app!);
    app = undefined;
    hover(node);
    await settle(150);
    expect(useTooltipStore.getState().isRendered).toBe(false);
    expect(document.querySelector('.bitchord-tooltip-portal-root')).toBeNull();
    const show = vi.spyOn(tooltipManager, 'show');
    start();
    hover(node);
    await settle(150);
    expect(show).toHaveBeenCalledTimes(1);
    expect(useTooltipStore.getState().isVisible).toBe(true);
  });

  it('releases clicked and active control references when a clicked element unmounts', async () => {
    const first = button('Transient action');
    const second = button('Remaining action', 200);
    start();
    hover(first);
    await settle(150);
    first.click();
    first.remove();
    await settle(20);
    expect((tooltipManager as unknown as { clickSuppressedTarget: HTMLElement | null }).clickSuppressedTarget).toBeNull();
    expect((tooltipManager as unknown as { activeGlobalTarget: HTMLElement | null }).activeGlobalTarget).toBeNull();
    hover(second);
    await settle(150);
    expect(useTooltipStore.getState().isVisible).toBe(true);
    expect(document.querySelector('.bitchord-tooltip-label')?.textContent).toBe('Remaining action');
  });
});
