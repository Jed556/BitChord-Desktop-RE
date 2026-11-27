import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { horizontalScroll } from '@/lib/useHorizontalScroll';

let element: HTMLDivElement;
let action: ReturnType<typeof horizontalScroll>;

function pointer(type: string, x: number, pointerType = 'mouse') {
  element.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      pointerId: 1,
      pointerType,
      button: 0,
      buttons: type === 'pointerup' ? 0 : 1,
      clientX: x,
      clientY: 10,
    }),
  );
}

beforeEach(() => {
  element = document.createElement('div');
  Object.defineProperties(element, {
    clientWidth: { value: 300 },
    scrollWidth: { value: 1000 },
  });
  element.setPointerCapture = vi.fn();
  element.hasPointerCapture = vi.fn(() => false);
  element.releasePointerCapture = vi.fn();
  document.body.append(element);
  action = horizontalScroll(element);
});

afterEach(() => {
  action.destroy();
  element.remove();
});

describe('horizontal shelf input', () => {
  it('keeps wheel and trackpad scrolling native with snapping disabled through momentum', () => {
    for (const delta of [{ deltaX: 75 }, { deltaY: 100, shiftKey: true }, { deltaX: 2 }]) {
      const event = new WheelEvent('wheel', { ...delta, cancelable: true });
      element.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
      expect(element.dataset.scrollInput).toBe('wheel');
    }
    // A click after scrolling must not re-enable snapping and move the shelf.
    pointer('pointerdown', 100);
    pointer('pointerup', 100);
    expect(element.dataset.scrollInput).toBe('wheel');
  });

  it('restores drag settling only once the mouse actually drags', () => {
    element.dispatchEvent(new WheelEvent('wheel', { deltaX: 75 }));
    element.scrollLeft = 100;
    pointer('pointerdown', 100);
    pointer('pointermove', 98);
    expect(element.dataset.scrollInput).toBe('wheel');
    pointer('pointermove', 60);
    expect(element.scrollLeft).toBe(140);
    expect(element.dataset.scrollInput).toBeUndefined();
    expect(element.dataset.dragging).toBe('');
    pointer('pointerup', 60);
    expect(element.dataset.dragging).toBeUndefined();
    const click = new MouseEvent('click', { cancelable: true, detail: 1 });
    element.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
  });

  it('preserves native touch snapping, ignores pinch zoom, and cleans up the wheel listener', () => {
    const pinch = new WheelEvent('wheel', { deltaY: 100, ctrlKey: true });
    // Happy DOM's WheelEvent currently omits MouseEvent modifier properties.
    Object.defineProperty(pinch, 'ctrlKey', { value: true });
    element.dispatchEvent(pinch);
    expect(element.dataset.scrollInput).toBeUndefined();
    element.dispatchEvent(new WheelEvent('wheel', { deltaX: 75 }));
    pointer('pointerdown', 100, 'touch');
    pointer('pointermove', 50, 'touch');
    expect(element.dataset.scrollInput).toBeUndefined();
    expect(element.scrollLeft).toBe(0);
    action.destroy();
    element.dispatchEvent(new WheelEvent('wheel', { deltaX: 75 }));
    expect(element.dataset.scrollInput).toBeUndefined();
  });
});
