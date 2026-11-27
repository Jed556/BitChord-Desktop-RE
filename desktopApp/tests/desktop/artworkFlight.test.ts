import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  cancelArtworkFlight,
  dragArtwork,
  flyArtworkClose,
  flyArtworkOpen,
  settleArtworkDrag,
} from '@/desktop/artworkFlight';

let modal: HTMLDivElement;
let mini: HTMLDivElement;
let expanded: HTMLDivElement;
let animations: {
  element: HTMLElement;
  frames: Keyframe[];
  finish: () => void;
  cancel: () => void;
}[];

function rect(left: number, top: number, size: number): DOMRect {
  return new DOMRect(left, top, size, size);
}

function finishAnimations() {
  animations.forEach((animation) => animation.finish());
}

function lastFrames(element: HTMLElement) {
  return animations.filter((animation) => animation.element === element).at(-1)!.frames as [
    Keyframe,
    Keyframe,
  ];
}

beforeEach(() => {
  animations = [];
  modal = document.createElement('div');
  mini = document.createElement('div');
  expanded = document.createElement('div');
  mini.dataset.playerArtwork = 'mini';
  expanded.dataset.playerArtwork = 'expanded';
  modal.append(expanded);
  document.body.append(mini, modal);
  Object.defineProperty(modal, 'clientHeight', { value: 800 });
  vi.spyOn(mini, 'getBoundingClientRect').mockReturnValue(rect(600, 740, 40));
  vi.spyOn(expanded, 'getBoundingClientRect').mockImplementation(() => {
    // Browser geometry includes the drawer's current translation.
    const offset = Number(modal.style.transform.match(/translateY\(([-\d.]+)px\)/)?.[1] ?? 0);
    return rect(100, 160 + offset, 400);
  });
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callback(0);
    return 1;
  });
  Object.defineProperty(HTMLElement.prototype, 'animate', {
    configurable: true,
    value: function (this: HTMLElement, frames: Keyframe[]) {
      let finish!: () => void;
      let reject!: (reason: Error) => void;
      const finished = new Promise<void>((resolve, rejectPromise) => {
        finish = resolve;
        reject = rejectPromise;
      });
      const cancel = () => reject(new Error('cancelled'));
      animations.push({ element: this, frames, finish, cancel });
      return { finished, cancel };
    },
  });
});

afterEach(() => {
  cancelArtworkFlight();
  mini.remove();
  modal.remove();
  delete (HTMLElement.prototype as Partial<HTMLElement>).animate;
  vi.unstubAllGlobals();
});

it('slides the drawer up from the bottom and down again on pill close', async () => {
  const opening = flyArtworkOpen(modal);
  await Promise.resolve();
  expect(lastFrames(modal)).toEqual([
    { transform: 'translateY(800px)' },
    { transform: 'translateY(0px)' },
  ]);
  const artwork = document.querySelector<HTMLElement>('.desktop-artwork-flight')!;
  const startTransform = String(lastFrames(artwork)[0].transform);
  expect(startTransform).toMatch(/^translate\(600px, 740px\) scale\(/);
  const scale = startTransform.match(/scale\(([^,]+), ([^)]+)\)/)!;
  expect(Number(scale[1])).toBeCloseTo(0.1);
  expect(Number(scale[2])).toBeCloseTo(0.1);
  expect(lastFrames(artwork)[1].transform).toBe('translate(100px, 160px) scale(1, 1)');
  expect(lastFrames(artwork)[0].boxShadow).toContain('/ 0)');
  expect(lastFrames(artwork)[1].boxShadow).toBe(`0 18px 36px rgb(0 0 0 / ${4 / 15})`);
  finishAnimations();
  await opening;
  expect(modal.style.transform).toBe('');

  const onClosed = vi.fn();
  const closing = flyArtworkClose(modal, {}, onClosed);
  expect(lastFrames(modal)[1]).toEqual({ transform: 'translateY(800px)' });
  expect(onClosed).not.toHaveBeenCalled();
  expect(
    lastFrames(document.querySelector<HTMLElement>('.desktop-artwork-flight')!)[1].boxShadow,
  ).toContain('/ 0)');
  finishAnimations();
  await closing;
  expect(onClosed).toHaveBeenCalledOnce();
  expect(document.querySelector('.desktop-artwork-flight')).toBeNull();
});

it('moves artwork toward the actual pill during drag and closes from that frame', async () => {
  dragArtwork(modal, 200);
  const artwork = document.querySelector<HTMLElement>('.desktop-artwork-flight')!;
  expect(modal.style.transform).toBe('translateY(200px)');
  expect(artwork.style.transform).toBe('translate(225px, 305px) scale(0.775, 0.775)');
  expect(document.body.hasAttribute('data-artwork-docking')).toBe(true);
  const closing = flyArtworkClose(modal);
  expect(document.querySelector('.desktop-artwork-flight')).toBe(artwork);
  expect(lastFrames(artwork)[0].transform).toBe('translate(225px, 305px) scale(0.775, 0.775)');
  expect(lastFrames(modal)[0].transform).toBe('translateY(200px)');
  finishAnimations();
  await closing;
});

it('settles both surfaces back after a short or cancelled drag', async () => {
  dragArtwork(modal, 80);
  const artwork = document.querySelector<HTMLElement>('.desktop-artwork-flight')!;
  const settling = settleArtworkDrag(modal);
  expect(lastFrames(modal)[1].transform).toBe('translateY(0px)');
  expect(lastFrames(artwork)[1].transform).toBe('translate(100px, 160px) scale(1, 1)');
  finishAnimations();
  await settling;
  expect(document.body.hasAttribute('data-artwork-docking')).toBe(false);
  expect(document.querySelector('.desktop-artwork-flight')).toBeNull();
  expect(modal.style.transform).toBe('');
});

it('does not let an interrupted settle clean up the closing flight', async () => {
  dragArtwork(modal, 80);
  const settling = settleArtworkDrag(modal);
  const artwork = document.querySelector('.desktop-artwork-flight');
  const onClosed = vi.fn();
  const closing = flyArtworkClose(modal, {}, onClosed);
  await settling;
  expect(document.querySelector('.desktop-artwork-flight')).toBe(artwork);
  expect(onClosed).not.toHaveBeenCalled();
  finishAnimations();
  await closing;
  expect(onClosed).toHaveBeenCalledOnce();
});

it('cleans up a cancelled close without calling its completion callback', async () => {
  const onClosed = vi.fn();
  const closing = flyArtworkClose(modal, {}, onClosed);
  cancelArtworkFlight();
  await closing;
  expect(onClosed).not.toHaveBeenCalled();
  expect(document.querySelector('.desktop-artwork-flight')).toBeNull();
  expect(modal.style.transform).toBe('');
});

it('slides even when the mini artwork is hidden', async () => {
  mini.remove();
  const opening = flyArtworkOpen(modal);
  await Promise.resolve();
  expect(lastFrames(modal)[0].transform).toBe('translateY(800px)');
  expect(document.querySelector('.desktop-artwork-flight')).toBeNull();
  finishAnimations();
  await opening;
  const closing = flyArtworkClose(modal);
  expect(lastFrames(modal)[1].transform).toBe('translateY(800px)');
  finishAnimations();
  await closing;
});

it('uses mini low-res background and fades in high-res flight image when not yet loaded', async () => {
  const miniLow = document.createElement('img');
  miniLow.src = 'https://lh3.googleusercontent.com/cover=w120-h120-l90-rj';
  mini.append(miniLow);

  const expandedLow = document.createElement('img');
  expandedLow.setAttribute('data-automix-lowres', '');
  expandedLow.src = miniLow.src;
  const expandedHigh = document.createElement('img');
  expandedHigh.setAttribute('data-automix-plain', '');
  expandedHigh.src = 'https://lh3.googleusercontent.com/cover=w1200-h1200-l90-rj';
  expanded.append(expandedLow, expandedHigh);

  const opening = flyArtworkOpen(modal);
  await Promise.resolve();
  const flightEl = document.querySelector<HTMLElement>('.desktop-artwork-flight')!;
  expect(flightEl.style.backgroundImage).toContain('w120-h120-l90-rj');
  const flightImg = flightEl.querySelector('img')!;
  expect(flightImg.src).toBe(expandedHigh.src);
  expect(flightImg.style.opacity).toBe('0');

  flightImg.dispatchEvent(new Event('load'));
  expect(flightImg.style.opacity).toBe('1');
  finishAnimations();
  await opening;
});

it('honors reduced motion for opening, settling, and closing', async () => {
  const options = { reduced: true };
  await flyArtworkOpen(modal, options);
  dragArtwork(modal, 80, options);
  expect(modal.style.transform).toBe('translateY(80px)');
  await settleArtworkDrag(modal, options);
  expect(modal.style.transform).toBe('');
  const onClosed = vi.fn();
  await flyArtworkClose(modal, options, onClosed);
  expect(onClosed).toHaveBeenCalledOnce();
  expect(animations).toHaveLength(0);
});
