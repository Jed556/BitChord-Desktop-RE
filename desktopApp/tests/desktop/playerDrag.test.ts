import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { playerDrag } from '@/desktop/playerDrag';

let body: HTMLDivElement;
let action: Exclude<ReturnType<typeof playerDrag>, void>;
const ondrag = vi.fn();
const onrelease = vi.fn();
let time = 0;

function pointer(target: HTMLElement, type: string, x: number, y: number) {
  time += 200;
  target.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      button: 0,
      isPrimary: true,
      pointerId: 1,
      clientX: x,
      clientY: y,
    }),
  );
}

beforeEach(() => {
  time = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => time);
  body = document.createElement('div');
  body.setAttribute('role', 'dialog');
  document.body.append(body);
  body.setPointerCapture = vi.fn();
  body.hasPointerCapture = vi.fn(() => true);
  body.releasePointerCapture = vi.fn();
  action = playerDrag(body, { ondrag, onrelease })!;
});

afterEach(() => {
  action.destroy?.();
  body.remove();
  vi.clearAllMocks();
});

it('drags from non-interactive artwork and dismisses past the threshold', () => {
  const artwork = document.createElement('img');
  artwork.draggable = false;
  body.append(artwork);
  pointer(artwork, 'pointerdown', 200, 200);
  pointer(body, 'pointermove', 200, 400);
  pointer(body, 'pointerup', 200, 400);
  expect(ondrag).toHaveBeenCalledExactlyOnceWith(200);
  expect(onrelease).toHaveBeenCalledExactlyOnceWith(true);
  expect(body.style.userSelect).toBe('');
});

it('settles a short body drag and suppresses its trailing click', () => {
  pointer(body, 'pointerdown', 200, 200);
  pointer(body, 'pointermove', 200, 240);
  pointer(body, 'pointerup', 200, 240);
  const click = new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 });
  body.dispatchEvent(click);
  expect(onrelease).toHaveBeenCalledExactlyOnceWith(false);
  expect(click.defaultPrevented).toBe(true);
});

it('leaves stationary clicks, horizontal drags, and upward drags alone', () => {
  for (const [x, y] of [
    [201, 202],
    [260, 210],
    [200, 160],
  ] as const) {
    pointer(body, 'pointerdown', 200, 200);
    pointer(body, 'pointermove', x, y);
    pointer(body, 'pointerup', x, y);
  }
  expect(ondrag).not.toHaveBeenCalled();
  expect(onrelease).not.toHaveBeenCalled();
  const click = new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 });
  body.dispatchEvent(click);
  expect(click.defaultPrevented).toBe(false);
});

it('preserves buttons, links, sliders, editable fields, scroll panels, and overlays', () => {
  body.innerHTML = `
    <button><span>Pause</span></button><a href="#album"><span>Album</span></a>
    <input type="range"><div role="slider"><span>Seek</span></div>
    <div contenteditable="true"><span>Edit</span></div>
    <section data-player-pane="lyrics"><span>Lyrics</span></section>
    <section data-player-pane="queue"><span>Queue</span></section>
    <div role="dialog"><span>Overlay</span></div>`;
  for (const element of body.querySelectorAll<HTMLElement>('span, input')) {
    pointer(element, 'pointerdown', 200, 200);
    pointer(body, 'pointermove', 200, 400);
    pointer(body, 'pointerup', 200, 400);
  }
  expect(body.setPointerCapture).not.toHaveBeenCalled();
  expect(ondrag).not.toHaveBeenCalled();
  expect(onrelease).not.toHaveBeenCalled();
});

it('cancels safely on pointer cancellation or when the player becomes disabled', () => {
  pointer(body, 'pointerdown', 200, 200);
  pointer(body, 'pointermove', 200, 400);
  pointer(body, 'pointercancel', 200, 400);
  expect(onrelease).toHaveBeenLastCalledWith(false);
  pointer(body, 'pointerdown', 200, 200);
  pointer(body, 'pointermove', 200, 400);
  action.update?.({ disabled: true, ondrag, onrelease });
  pointer(body, 'pointerup', 200, 400);
  expect(onrelease).toHaveBeenCalledTimes(2);
  expect(onrelease).toHaveBeenLastCalledWith(false);
  pointer(body, 'pointerdown', 200, 200);
  pointer(body, 'pointermove', 200, 400);
  expect(ondrag).toHaveBeenCalledTimes(2);
});

it('keeps button clicks usable after a previous body drag', () => {
  pointer(body, 'pointerdown', 200, 200);
  pointer(body, 'pointermove', 200, 240);
  pointer(body, 'pointerup', 200, 240);
  const button = document.createElement('button');
  body.append(button);
  pointer(button, 'pointerdown', 200, 200);
  pointer(button, 'pointerup', 200, 200);
  const click = new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 });
  button.dispatchEvent(click);
  expect(click.defaultPrevented).toBe(false);
});

it('locks horizontal drags on swipe targets without triggering vertical dismiss and suppresses trailing clicks', () => {
  action.destroy?.();
  const onhorizontalstart = vi.fn((target: Element | null) =>
    Boolean(target?.closest('[data-player-swipe-skip]')),
  );
  const onhorizontaldrag = vi.fn();
  const onhorizontalrelease = vi.fn();
  action = playerDrag(body, {
    ondrag,
    onrelease,
    onhorizontalstart,
    onhorizontaldrag,
    onhorizontalrelease,
  })!;

  const stage = document.createElement('div');
  stage.setAttribute('data-player-swipe-skip', '');
  body.append(stage);

  pointer(stage, 'pointerdown', 300, 200);
  pointer(body, 'pointermove', 210, 205);
  pointer(body, 'pointermove', 190, 205);
  pointer(body, 'pointerup', 190, 205);
  const click = new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 });
  stage.dispatchEvent(click);

  expect(onhorizontalstart).toHaveBeenCalledOnce();
  expect(onhorizontaldrag).toHaveBeenLastCalledWith(-110);
  expect(onhorizontalrelease).toHaveBeenCalledExactlyOnceWith(-110, false);
  expect(ondrag).not.toHaveBeenCalled();
  expect(onrelease).not.toHaveBeenCalled();
  expect(click.defaultPrevented).toBe(true);
});

it('ignores horizontal drag outside approved swipe targets', () => {
  action.destroy?.();
  const onhorizontalstart = vi.fn((target: Element | null) =>
    Boolean(target?.closest('[data-player-swipe-skip]')),
  );
  const onhorizontaldrag = vi.fn();
  const onhorizontalrelease = vi.fn();
  action = playerDrag(body, {
    ondrag,
    onrelease,
    onhorizontalstart,
    onhorizontaldrag,
    onhorizontalrelease,
  })!;

  pointer(body, 'pointerdown', 300, 200);
  pointer(body, 'pointermove', 180, 204);
  pointer(body, 'pointerup', 180, 204);

  expect(onhorizontalstart).toHaveBeenCalledOnce();
  expect(onhorizontaldrag).not.toHaveBeenCalled();
  expect(onhorizontalrelease).not.toHaveBeenCalled();
});
