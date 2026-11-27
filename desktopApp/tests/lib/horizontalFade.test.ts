import { afterEach, describe, expect, it, vi } from 'vitest';
import { horizontalFade } from '@/lib/horizontalFade';

afterEach(() => vi.unstubAllGlobals());
describe('horizontal edge fades', () => {
  it('fades only overflowing sides, follows scroll and resize, and cleans up', () => {
    let resize = () => {};
    let next: FrameRequestCallback = () => {};
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(fn: () => void) {
          resize = fn;
        }
        observe() {}
        disconnect() {}
      },
    );
    vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => {
      next = fn;
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    const element = document.createElement('div');
    Object.defineProperties(element, {
      clientWidth: { configurable: true, value: 300 },
      scrollWidth: { configurable: true, value: 1000 },
    });
    const action = horizontalFade(element);
    expect(element.style.maskImage).toContain('rgba(0,0,0,1) 0px');
    expect(element.style.maskImage).toContain('rgba(0,0,0,0) 100%');
    element.scrollLeft = 300;
    element.dispatchEvent(new Event('scroll'));
    next(0);
    expect(element.style.maskImage).toContain('rgba(0,0,0,0) 0px');
    element.scrollLeft = 700;
    element.dispatchEvent(new Event('scroll'));
    next(0);
    expect(element.style.maskImage).toContain('rgba(0,0,0,1) 100%');
    Object.defineProperty(element, 'scrollWidth', { value: 300 });
    resize();
    next(0);
    expect(element.style.maskImage).toBe('');
    action.destroy();
    element.dispatchEvent(new Event('scroll'));
    expect(element.style.maskImage).toBe('');
  });
});
