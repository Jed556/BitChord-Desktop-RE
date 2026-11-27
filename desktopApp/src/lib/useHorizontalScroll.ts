const editable = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';

/** Mouse dragging for shelves; wheel/trackpad scrolling stays native without snap-back. */
export function horizontalScroll(el: HTMLElement) {
  let drag: { id: number; x: number; y: number; left: number } | null = null;
  let dragged = false;
  const isEditable = (target: EventTarget | null) =>
    target instanceof Element && !!target.closest(editable);

  const down = (event: PointerEvent) => {
    drag = null;
    dragged = false;
    if (event.pointerType !== 'mouse') delete el.dataset.scrollInput;
    if (
      event.pointerType !== 'mouse' ||
      event.button !== 0 ||
      isEditable(event.target) ||
      el.scrollWidth <= el.clientWidth
    )
      return;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, left: el.scrollLeft };
  };

  const finish = () => {
    const id = drag?.id;
    drag = null;
    delete el.dataset.dragging;
    if (id !== undefined && el.hasPointerCapture(id)) el.releasePointerCapture(id);
  };

  const move = (event: PointerEvent) => {
    if (!drag || event.pointerId !== drag.id) return;
    if (!(event.buttons & 1)) {
      finish();
      return;
    }
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (!dragged) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 6) return;
      if (Math.abs(dy) > Math.abs(dx)) {
        drag = null;
        return;
      }
      dragged = true;
      el.dataset.dragging = '';
      delete el.dataset.scrollInput;
      el.setPointerCapture(event.pointerId);
    }
    event.preventDefault();
    el.scrollLeft = drag.left - dx;
  };

  const click = (event: MouseEvent) => {
    if (!dragged || event.detail === 0) return;
    event.preventDefault();
    event.stopPropagation();
  };

  const dragStart = (event: DragEvent) => {
    // Pull the shelf instead of starting the browser's artwork/link drag-and-drop.
    if (!isEditable(event.target)) event.preventDefault();
  };

  const wheel = (event: WheelEvent) => {
    if (event.ctrlKey) return;
    // Keep this mode through wheel momentum and idle time: restoring mandatory
    // snapping on a timer would pull the shelf back after the gesture ends.
    el.dataset.scrollInput = 'wheel';
  };

  el.addEventListener('pointerdown', down);
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', finish);
  window.addEventListener('pointercancel', finish);
  el.addEventListener('lostpointercapture', finish);
  el.addEventListener('click', click, true);
  el.addEventListener('dragstart', dragStart);
  el.addEventListener('wheel', wheel, { passive: true });
  return {
    destroy() {
      finish();
      el.removeEventListener('pointerdown', down);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      el.removeEventListener('lostpointercapture', finish);
      el.removeEventListener('click', click, true);
      el.removeEventListener('dragstart', dragStart);
      el.removeEventListener('wheel', wheel);
      delete el.dataset.scrollInput;
    },
  };
}
