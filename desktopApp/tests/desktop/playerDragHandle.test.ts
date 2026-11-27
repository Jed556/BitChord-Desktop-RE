import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import PlayerDragHandle from '@/desktop/PlayerDragHandle.svelte';

let app: ReturnType<typeof mount>;
let target: HTMLDivElement;
let button: HTMLButtonElement;
const ondrag = vi.fn();
const onrelease = vi.fn();
const onclose = vi.fn();
let time = 0;

function pointer(type: string, x: number, y: number, pointerId = 1) {
  time += 200;
  button.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      button: 0,
      isPrimary: true,
      pointerId,
      clientX: x,
      clientY: y,
    }),
  );
}

function click(detail = 1) {
  button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }));
}

beforeEach(() => {
  time = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => time);
  target = document.createElement('div');
  document.body.append(target);
  app = mount(PlayerDragHandle, { target, props: { ondrag, onrelease, onclose } });
  flushSync();
  button = target.querySelector('button')!;
  button.setPointerCapture = vi.fn();
  button.hasPointerCapture = vi.fn(() => true);
  button.releasePointerCapture = vi.fn();
});

afterEach(async () => {
  await unmount(app);
  target.remove();
  vi.clearAllMocks();
});

describe('expanded player handle', () => {
  it('captures on the pill and closes after a click with small hand movement', () => {
    pointer('pointerdown', 100, 16);
    expect(button.setPointerCapture).toHaveBeenCalledWith(1);
    pointer('pointermove', 102, 18);
    pointer('pointerup', 102, 18);
    click();
    expect(ondrag).not.toHaveBeenCalled();
    expect(onrelease).not.toHaveBeenCalled();
    expect(onclose).toHaveBeenCalledOnce();
  });

  it('settles a short drag without closing through the subsequent click', () => {
    pointer('pointerdown', 100, 16);
    pointer('pointermove', 100, 56);
    pointer('pointerup', 100, 56);
    click();
    expect(ondrag).toHaveBeenLastCalledWith(40);
    expect(onrelease).toHaveBeenCalledWith(false);
    expect(onclose).not.toHaveBeenCalled();
    // Keyboard activation still works after a drag.
    click(0);
    expect(onclose).toHaveBeenCalledOnce();
  });

  it('dismisses a downward drag past the threshold', () => {
    pointer('pointerdown', 100, 16);
    pointer('pointermove', 100, 196);
    pointer('pointerup', 100, 196);
    click();
    expect(onrelease).toHaveBeenCalledExactlyOnceWith(true);
    expect(onclose).not.toHaveBeenCalled();
  });

  it('settles a cancelled drag and ignores its click', () => {
    pointer('pointerdown', 100, 16);
    pointer('pointermove', 100, 196);
    pointer('pointercancel', 100, 196);
    pointer('lostpointercapture', 100, 196);
    click();
    expect(onrelease).toHaveBeenCalledExactlyOnceWith(false);
    expect(onclose).not.toHaveBeenCalled();
  });

  it('ignores other pointers and a fresh click works after settling', () => {
    pointer('pointerdown', 100, 16);
    pointer('pointermove', 100, 196, 2);
    pointer('pointerup', 100, 196, 2);
    expect(ondrag).not.toHaveBeenCalled();
    expect(onrelease).not.toHaveBeenCalled();
    pointer('pointermove', 100, 56);
    pointer('pointerup', 100, 56);
    pointer('pointerdown', 100, 16);
    pointer('pointerup', 100, 16);
    click();
    expect(onclose).toHaveBeenCalledOnce();
  });

  it('does not start a gesture from the surrounding player', () => {
    target.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, button: 0, isPrimary: true }),
    );
    pointer('pointermove', 100, 196);
    pointer('pointerup', 100, 196);
    expect(button.setPointerCapture).not.toHaveBeenCalled();
    expect(ondrag).not.toHaveBeenCalled();
    expect(onrelease).not.toHaveBeenCalled();
  });
});
