import { afterEach, describe, expect, it } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import Spinner from '@/components/common/Spinner.svelte';

let app: ReturnType<typeof mount>;
let container: HTMLDivElement;

afterEach(async () => {
  if (app) await unmount(app);
  container?.remove();
});

describe('Spinner component', () => {
  it('renders with shortening and lengthening classes and SVG attributes', () => {
    container = document.createElement('div');
    document.body.append(container);

    app = mount(Spinner, { target: container, props: { size: 24, strokeWidth: 2.5 } });
    flushSync();

    const svg = container.querySelector('svg')!;
    expect(svg).not.toBeNull();
    expect(svg.classList.contains('spinner-ring')).toBe(true);
    expect(svg.classList.contains('animate-spin')).toBe(true);
    expect(svg.getAttribute('width')).toBe('24');
    expect(svg.getAttribute('height')).toBe('24');
    expect(svg.getAttribute('viewBox')).toBe('0 0 24 24');

    const arc = svg.querySelector<SVGCircleElement>('.spinner-arc')!;
    expect(arc).not.toBeNull();
    expect(arc.getAttribute('cx')).toBe('12');
    expect(arc.getAttribute('cy')).toBe('12');
    expect(arc.getAttribute('r')).toBe('9');
    expect(arc.getAttribute('stroke-width')).toBe('2.5');
    expect(arc.getAttribute('stroke-linecap')).toBe('round');
  });

  it('renders track circle when track prop is true', () => {
    container = document.createElement('div');
    document.body.append(container);

    app = mount(Spinner, { target: container, props: { track: true } });
    flushSync();

    const circles = container.querySelectorAll('circle');
    expect(circles.length).toBe(2);
    expect(circles[0]?.getAttribute('opacity')).toBe('0.2');
    expect(circles[1]?.classList.contains('spinner-arc')).toBe(true);
  });
});
