import { describe, expect, it } from 'vitest';
import { shelfWindow } from '@/lib/shelfWindow';

describe('horizontal shelf virtualization', () => {
  it('bounds mounted cards while preserving the complete scroll range', () => {
    const start = shelfWindow(10_000, 1, 144, 10, 0, 1024, 30);
    expect(start.start).toBe(0);
    expect(start.end).toBeLessThan(12);
    expect(start.columns).toBe(10_000);
    const middle = shelfWindow(10_000, 1, 144, 10, 770_000, 1024, 30);
    expect(middle.start).toBeGreaterThan(4900);
    expect(middle.end - middle.start).toBeLessThan(14);
  });
  it('windows whole columns in four-row song shelves, including an incomplete last column', () => {
    const range = shelfWindow(403, 4, 270, 20, 28_000, 900, 30);
    expect(range.rows).toBe(4);
    expect(range.columns).toBe(101);
    expect(range.start % 4).toBe(0);
    expect(range.end).toBe(403);
  });
  it('covers the viewport after resizing and handles an empty shelf', () => {
    const narrow = shelfWindow(300, 2, 298, 10, 600, 400, 20);
    const wide = shelfWindow(300, 2, 340, 20, 600, 1600, 30);
    expect(wide.end - wide.start).toBeGreaterThan(narrow.end - narrow.start);
    expect(shelfWindow(0, 1, 144, 10, 0, 400, 20)).toMatchObject({ start: 0, end: 0, columns: 0 });
    expect(shelfWindow(3, 1, 144, 10, 50000, 400, 20)).toMatchObject({
      start: 2,
      end: 3,
      columns: 3,
    });
  });
});
