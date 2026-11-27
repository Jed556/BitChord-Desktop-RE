/** Handle-only sorting: lift a row, slide its neighbours, then settle before saving. */
export function reorder(node: HTMLElement, options: { onChange: (ids: string[]) => void }) {
  let config = options;
  let active: {
    pointer: number;
    row: HTMLElement;
    rows: HTMLElement[];
    ghost: HTMLElement;
    from: number;
    to: number;
    offset: number;
    y: number;
    scroll: HTMLElement | null;
    frame: number;
    settling: boolean;
  } | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const duration = () => (reduced() ? 0 : 160);
  const rows = () => [...node.querySelectorAll<HTMLElement>(':scope > [data-reorder-id]')];
  function clear() {
    if (!active) return;
    cancelAnimationFrame(active.frame);
    clearTimeout(timer);
    active.ghost.remove();
    for (const row of active.rows) {
      row.style.removeProperty('transform');
      row.style.removeProperty('transition');
      row.style.removeProperty('visibility');
    }
    document.body.style.removeProperty('cursor');
    document.body.style.removeProperty('user-select');
    active = null;
  }
  function place() {
    const a = active;
    if (!a || a.settling) return;
    const rect = a.row.getBoundingClientRect();
    // Transforms belong only to neighbours; the origin keeps its layout slot.
    const originTop = rect.top;
    const centre = a.y - a.offset + rect.height / 2;
    const others = a.rows.filter((row) => row !== a.row);
    a.to = others.filter((row) => {
      return originTop + row.offsetTop - a.row.offsetTop + row.offsetHeight / 2 < centre;
    }).length;
    a.ghost.style.top = `${a.y - a.offset}px`;
    for (const [index, row] of a.rows.entries()) {
      const shift =
        index > a.from && index <= a.to
          ? -rect.height
          : index < a.from && index >= a.to
            ? rect.height
            : 0;
      row.style.transform = `translateY(${shift}px)`;
    }
    // Keep the preview horizontally aligned if the viewport moves while dragging.
    a.ghost.style.left = `${rect.left}px`;
  }
  function frame() {
    const a = active;
    if (!a || a.settling) return;
    if (a.scroll) {
      const box = a.scroll.getBoundingClientRect();
      const edge = 44;
      const speed =
        a.y < box.top + edge
          ? -Math.min(12, (box.top + edge - a.y) / 4)
          : a.y > box.bottom - edge
            ? Math.min(12, (a.y - box.bottom + edge) / 4)
            : 0;
      a.scroll.scrollTop += speed;
    }
    place();
    a.frame = requestAnimationFrame(frame);
  }
  function down(event: PointerEvent) {
    if (active || event.button !== 0 || !event.isPrimary) return;
    const handle = (event.target as Element).closest<HTMLElement>('[data-reorder-handle]');
    const row = handle?.closest<HTMLElement>('[data-reorder-id]');
    if (!handle || !row || row.parentElement !== node) return;
    event.preventDefault();
    handle.focus();
    const all = rows(),
      box = row.getBoundingClientRect();
    if (all.length < 2) return;
    const ghost = row.cloneNode(true) as HTMLElement;
    ghost.removeAttribute('id');
    ghost.removeAttribute('data-reorder-id');
    ghost.setAttribute('aria-hidden', 'true');
    ghost.inert = true;
    ghost.style.cssText = `position:fixed;top:${box.top}px;left:${box.left}px;width:${box.width}px;height:${box.height}px;box-sizing:border-box;z-index:100005;pointer-events:none;list-style:none;background:var(--opaqueShelfBG,#2b2b2b);border:1px solid var(--keyColor,#fa586a);border-radius:6px;box-shadow:0 12px 32px #0009;`;
    document.body.append(ghost);
    let scroll = node.parentElement;
    while (scroll && !/(auto|scroll)/.test(getComputedStyle(scroll).overflowY))
      scroll = scroll.parentElement;
    active = {
      pointer: event.pointerId,
      row,
      rows: all,
      ghost,
      from: all.indexOf(row),
      to: all.indexOf(row),
      offset: event.clientY - box.top,
      y: event.clientY,
      scroll,
      frame: 0,
      settling: false,
    };
    row.style.visibility = 'hidden';
    for (const item of all)
      item.style.transition = `transform ${duration()}ms cubic-bezier(.16,1,.3,1)`;
    document.body.style.cursor = 'grabbing';
    document.body.style.userSelect = 'none';
    active.frame = requestAnimationFrame(frame);
  }
  function move(event: PointerEvent) {
    if (!active || active.pointer !== event.pointerId || active.settling) return;
    event.preventDefault();
    active.y = event.clientY;
    place();
  }
  function finish(event: PointerEvent) {
    const a = active;
    if (!a || a.pointer !== event.pointerId || a.settling) return;
    if (event.type === 'pointercancel') {
      clear();
      return;
    }
    a.y = event.clientY;
    place();
    a.settling = true;
    cancelAnimationFrame(a.frame);
    const order = [...a.rows];
    order.splice(a.from, 1);
    order.splice(a.to, 0, a.row);
    const targetTop =
      a.row.getBoundingClientRect().top +
      a.rows[0]!.offsetTop -
      a.row.offsetTop +
      order.slice(0, a.to).reduce((height, row) => height + row.getBoundingClientRect().height, 0);
    a.ghost.style.transition = `top ${duration()}ms cubic-bezier(.16,1,.3,1)`;
    a.ghost.style.top = `${targetTop}px`;
    timer = setTimeout(() => {
      const ids = order.map((row) => row.dataset.reorderId!);
      const changed = a.from !== a.to;
      clear();
      if (changed) config.onChange(ids);
    }, duration());
  }
  function key(event: KeyboardEvent) {
    if (event.key === 'Escape' && active) {
      event.preventDefault();
      event.stopPropagation();
      clear();
      return;
    }
    const handle = (event.target as Element).closest('[data-reorder-handle]');
    const row = handle?.closest<HTMLElement>('[data-reorder-id]');
    if (
      !row ||
      row.parentElement !== node ||
      active ||
      !['ArrowUp', 'ArrowDown'].includes(event.key)
    )
      return;
    event.preventDefault();
    const all = rows(),
      at = all.indexOf(row),
      to = at + (event.key === 'ArrowUp' ? -1 : 1);
    if (to < 0 || to >= all.length) return;
    all.splice(at, 1);
    all.splice(to, 0, row);
    config.onChange(all.map((item) => item.dataset.reorderId!));
  }
  node.addEventListener('pointerdown', down);
  window.addEventListener('pointermove', move, { passive: false });
  window.addEventListener('pointerup', finish);
  window.addEventListener('pointercancel', finish);
  // Cancel the drag before a modal's document-level Escape handler closes it.
  window.addEventListener('keydown', key, true);
  window.addEventListener('blur', clear);
  return {
    update(next: typeof options) {
      config = next;
    },
    destroy() {
      clear();
      node.removeEventListener('pointerdown', down);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('blur', clear);
    },
  };
}
