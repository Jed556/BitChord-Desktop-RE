import type { Action } from 'svelte/action';

interface PlayerDragOptions {
  disabled?: boolean;
  handle?: boolean;
  ondrag: (distance: number) => void;
  onrelease: (dismiss: boolean) => void;
  onclose?: () => void;
  onhorizontalstart?: (target: Element | null) => boolean;
  onhorizontaldrag?: (deltaX: number) => void;
  onhorizontalrelease?: (deltaX: number, cancelled: boolean) => void;
}

const interactive = [
  'button',
  'a',
  'input',
  'select',
  'textarea',
  '[role="button"]',
  '[role="slider"]',
  '[role="link"]',
  '[role="menu"]',
  '[role="dialog"]',
  '[contenteditable]:not([contenteditable="false"])',
  '[draggable="true"]',
  '[data-scrubber]',
  '[data-player-drag-ignore]',
  '[data-player-pane]:not([data-player-pane="main"])',
].join(',');

/** Shared gesture for the close pill and non-interactive player body. */
export const playerDrag: Action<HTMLElement, PlayerDragOptions> = (node, initialOptions) => {
  let options = initialOptions;
  let pointerId: number | null = null;
  let downTarget: Element | null = null;
  let axis: 'x' | 'y' | null = null;
  let startX = 0;
  let startY = 0;
  let lastX = 0;
  let lastY = 0;
  let lastTime = 0;
  let velocity = 0;
  let distance = 0;
  let moved = false;
  let userSelect = '';

  function pointerDown(event: PointerEvent) {
    if (event.button !== 0 || !event.isPrimary || pointerId !== null) return;
    moved = false;
    axis = null;
    downTarget = null;
    if (options.disabled) return;
    const target = event.target instanceof Element ? event.target : null;
    if (!options.handle) {
      const control = target?.closest(interactive);
      if (control && control !== node) return;
    }
    downTarget = target;
    pointerId = event.pointerId;
    startX = event.clientX;
    startY = lastY = event.clientY;
    lastX = 0;
    lastTime = performance.now();
    velocity = distance = 0;
    userSelect = node.style.userSelect;
    node.style.userSelect = 'none';
    // Capture on the original surface so a stationary pill release still clicks.
    node.setPointerCapture(event.pointerId);
  }

  function pointerMove(event: PointerEvent) {
    if (event.pointerId !== pointerId) return;
    const delta = event.clientY - startY;
    const deltaX = event.clientX - startX;
    if (axis === null) {
      if (Math.hypot(deltaX, delta) < 6) return;
      if (!options.handle && Math.abs(deltaX) > Math.abs(delta)) {
        if (options.onhorizontaldrag && (!options.onhorizontalstart || options.onhorizontalstart(downTarget))) {
          axis = 'x';
          moved = true;
        } else {
          return;
        }
      } else if (!options.handle && (delta <= 0 || Math.abs(deltaX) > delta)) {
        return;
      } else {
        axis = 'y';
        moved = true;
      }
    }
    if (axis === 'x') {
      event.preventDefault();
      lastX = deltaX;
      options.onhorizontaldrag?.(deltaX);
      return;
    }
    distance = Math.max(0, delta);
    event.preventDefault();
    options.ondrag(distance);
    const now = performance.now();
    const dt = now - lastTime;
    if (dt > 10) {
      velocity = ((event.clientY - lastY) / dt) * 1000;
      lastY = event.clientY;
      lastTime = now;
    }
  }

  function releaseCapture(id: number) {
    node.style.userSelect = userSelect;
    if (node.hasPointerCapture(id)) node.releasePointerCapture(id);
  }

  function finish(event: PointerEvent, cancelled = false) {
    if (event.pointerId !== pointerId) return;
    pointerId = null;
    const activeAxis = axis;
    axis = null;
    downTarget = null;
    if (cancelled) moved = true;
    if (activeAxis === 'x') {
      options.onhorizontalrelease?.(lastX, cancelled);
    } else if (moved) {
      options.onrelease(
        !cancelled &&
          (distance > Math.min(160, window.innerHeight * 0.22) ||
            (distance > 12 && velocity > 700 && performance.now() - lastTime < 100)),
      );
    }
    releaseCapture(event.pointerId);
  }

  const pointerUp = (event: PointerEvent) => finish(event);
  const pointerCancel = (event: PointerEvent) => finish(event, true);
  function click(event: MouseEvent) {
    if (moved && event.detail !== 0) {
      event.preventDefault();
      event.stopPropagation();
    } else if (!options.disabled) {
      options.onclose?.();
    }
  }

  node.addEventListener('pointerdown', pointerDown);
  node.addEventListener('pointermove', pointerMove);
  node.addEventListener('pointerup', pointerUp);
  node.addEventListener('pointercancel', pointerCancel);
  node.addEventListener('lostpointercapture', pointerCancel);
  node.addEventListener('click', click);
  return {
    update(nextOptions) {
      options = nextOptions;
      if (options.disabled && pointerId !== null) {
        const id = pointerId;
        const activeAxis = axis;
        pointerId = null;
        axis = null;
        downTarget = null;
        if (activeAxis === 'x') options.onhorizontalrelease?.(lastX, true);
        else if (moved) options.onrelease(false);
        releaseCapture(id);
      }
    },
    destroy() {
      node.removeEventListener('pointerdown', pointerDown);
      node.removeEventListener('pointermove', pointerMove);
      node.removeEventListener('pointerup', pointerUp);
      node.removeEventListener('pointercancel', pointerCancel);
      node.removeEventListener('lostpointercapture', pointerCancel);
      node.removeEventListener('click', click);
      if (pointerId !== null) releaseCapture(pointerId);
    },
  };
};
