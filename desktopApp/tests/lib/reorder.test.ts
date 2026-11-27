import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { reorder } from '@/lib/reorder';

let list: HTMLUListElement;
let action: ReturnType<typeof reorder>;
const changed = vi.fn();
const pointer = (target: EventTarget, type: string, y: number, pointerId = 1) =>
  target.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      button: 0,
      isPrimary: true,
      pointerId,
      clientY: y,
    }),
  );
beforeEach(() => {
  vi.useFakeTimers();
  changed.mockClear();
  list = document.createElement('ul');
  list.innerHTML = ['a', 'b', 'c']
    .map(
      (id) =>
        `<li data-reorder-id="${id}"><input type="checkbox"><button data-reorder-handle>${id}</button></li>`,
    )
    .join('');
  document.body.append(list);
  [...list.children].forEach((row, index) => {
    Object.defineProperty(row, 'offsetTop', { value: index * 50 });
    Object.defineProperty(row, 'offsetHeight', { value: 50 });
    vi.spyOn(row, 'getBoundingClientRect').mockReturnValue({
      top: index * 50,
      left: 0,
      height: 50,
      width: 400,
      bottom: index * 50 + 50,
      right: 400,
      x: 0,
      y: index * 50,
      toJSON: () => ({}),
    });
  });
  action = reorder(list, { onChange: changed });
});
afterEach(() => {
  action.destroy();
  list.remove();
  vi.useRealTimers();
});
it('lifts from the handle, shifts neighbours and saves only after settling', () => {
  pointer(list.querySelector('button')!, 'pointerdown', 25);
  pointer(window, 'pointermove', 130);
  expect((list.children[0] as HTMLElement).style.visibility).toBe('hidden');
  expect((list.children[1] as HTMLElement).style.transform).toBe('translateY(-50px)');
  expect(changed).not.toHaveBeenCalled();
  const ghost = document.querySelector('[aria-hidden="true"]') as HTMLElement;
  expect(ghost).not.toBeNull();
  expect(ghost.style.zIndex).toBe('100005');
  expect(ghost.style.background).toContain('--opaqueShelfBG');
  pointer(window, 'pointerup', 130);
  vi.advanceTimersByTime(170);
  expect(changed).toHaveBeenCalledExactlyOnceWith(['b', 'c', 'a']);
  expect((list.children[0] as HTMLElement).style.visibility).toBe('');
  expect(document.querySelector('[aria-hidden="true"]')).toBeNull();
});
it('ignores switches and unrelated pointers', () => {
  pointer(list.querySelector('input')!, 'pointerdown', 25);
  pointer(window, 'pointerup', 130);
  expect(changed).not.toHaveBeenCalled();
  pointer(list.querySelector('button')!, 'pointerdown', 25);
  pointer(window, 'pointerup', 130, 2);
  expect(changed).not.toHaveBeenCalled();
  expect(document.querySelector('[aria-hidden="true"]')).not.toBeNull();
});
it.each(['pointercancel', 'Escape', 'blur'])('cancels on %s without saving', (type) => {
  pointer(list.querySelector('button')!, 'pointerdown', 25);
  pointer(window, 'pointermove', 130);
  if (type === 'Escape') window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  else if (type === 'blur') window.dispatchEvent(new Event('blur'));
  else pointer(window, type, 130);
  vi.advanceTimersByTime(200);
  expect(changed).not.toHaveBeenCalled();
  expect(document.querySelector('[aria-hidden="true"]')).toBeNull();
});
it('supports keyboard sorting and ignores handles in other lists', () => {
  const other = document.createElement('ul');
  document.body.append(other);
  const second = reorder(other, {
    onChange: vi.fn(() => {
      throw new Error('Wrong list');
    }),
  });
  list
    .querySelector('button')!
    .dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowDown' }));
  expect(changed).toHaveBeenCalledExactlyOnceWith(['b', 'a', 'c']);
  second.destroy();
  other.remove();
});
it('consumes Escape before the enclosing modal can close', () => {
  const close = vi.fn();
  document.addEventListener('keydown', close, true);
  pointer(list.querySelector('button')!, 'pointerdown', 25);
  list
    .querySelector('button')!
    .dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
  expect(close).not.toHaveBeenCalled();
  expect(changed).not.toHaveBeenCalled();
  document.removeEventListener('keydown', close, true);
});
