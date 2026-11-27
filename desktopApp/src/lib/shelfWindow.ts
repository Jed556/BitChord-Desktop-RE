export interface ShelfWindow {
  start: number;
  end: number;
  rows: number;
  columns: number;
}

/** Window whole columns, keeping multi-row song shelves in their original order. */
export function shelfWindow(
  count: number,
  rows: number,
  width: number,
  gap: number,
  scrollLeft: number,
  viewport: number,
  padding: number,
): ShelfWindow {
  rows = Math.max(1, rows);
  const columns = Math.ceil(count / rows);
  const stride = Math.max(1, width + gap);
  const first = Math.min(
    Math.max(0, columns - 1),
    Math.max(0, Math.floor((scrollLeft - padding) / stride) - 2),
  );
  const last = Math.min(columns, Math.ceil((scrollLeft + viewport - padding) / stride) + 2);
  return {
    start: Math.min(count, first * rows),
    end: Math.min(count, Math.max(first + 1, last) * rows),
    rows,
    columns,
  };
}
