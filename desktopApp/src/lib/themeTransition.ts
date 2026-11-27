import { tick } from 'svelte';
import { tooltipManager } from '@/tooltip/tooltipManager';

interface RevealLayer {
  element: HTMLDivElement;
  animation?: Animation;
}

const layers: RevealLayer[] = [];
let captureQueue = Promise.resolve();
let pendingCaptures = 0;
let snapshotId = 0;
let generation = 0;

/** AutoMIDIPlayer's stacked snapshots keep every wave independent and controls clickable. */
function snapshotPage(): RevealLayer {
  const element = document.createElement('div');
  element.className = 'theme-reveal-layer';
  element.inert = true;
  element.setAttribute('aria-hidden', 'true');
  const rootStyle = getComputedStyle(document.documentElement);
  for (let index = 0; index < rootStyle.length; index++) {
    const property = rootStyle.item(index);
    if (property.startsWith('--'))
      element.style.setProperty(property, rootStyle.getPropertyValue(property));
  }
  const bodyStyle = getComputedStyle(document.body);
  element.style.background = bodyStyle.backgroundColor;
  element.style.color = bodyStyle.color;
  element.style.font = bodyStyle.font;

  const prefix = `theme-snapshot-${++snapshotId}-`;
  const scrollPositions: Array<[Element, number, number]> = [];
  for (const source of Array.from(document.body.children)) {
    if (
      source.matches(
        '.theme-reveal-layer, .bitchord-tooltip-portal-root, .amp-tooltip-portal-root, script, style, link',
      )
    )
      continue;
    const copy = source.cloneNode(true) as Element;
    const originals = [source, ...source.querySelectorAll('*')];
    const copies = [copy, ...copy.querySelectorAll('*')];
    originals.forEach((original, index) => {
      const clone = copies[index]!;
      // Freeze selectors that depend on :root as well as inherited theme tokens.
      if (clone instanceof HTMLElement || clone instanceof SVGElement) {
        const paint = getComputedStyle(original);
        for (const property of [
          'background',
          'color',
          'border-color',
          'box-shadow',
          'fill',
          'stroke',
          'opacity',
        ]) {
          clone.style.setProperty(property, paint.getPropertyValue(property));
        }
      }
      scrollPositions.push([clone, original.scrollLeft, original.scrollTop]);
      if (original instanceof HTMLCanvasElement && clone instanceof HTMLCanvasElement) {
        if (original.width && original.height) clone.getContext('2d')?.drawImage(original, 0, 0);
      } else if (original instanceof HTMLInputElement && clone instanceof HTMLInputElement) {
        clone.name = prefix + original.name;
        clone.value = original.value;
        clone.checked = original.checked;
      } else if (original instanceof HTMLTextAreaElement && clone instanceof HTMLTextAreaElement) {
        clone.value = original.value;
      } else if (original instanceof HTMLSelectElement && clone instanceof HTMLSelectElement) {
        clone.value = original.value;
      }
    });
    const ids = new Map(
      copies.filter((node) => node.id).map((node) => [node.id, prefix + node.id]),
    );
    for (const clone of copies) {
      if (clone.id) clone.id = ids.get(clone.id)!;
      for (const attribute of Array.from(clone.attributes)) {
        let value = attribute.value.replace(/url\(#([^)]*)\)/g, (match, id: string) =>
          ids.has(id) ? `url(#${ids.get(id)})` : match,
        );
        if (
          ['href', 'xlink:href'].includes(attribute.name) &&
          value.startsWith('#') &&
          ids.has(value.slice(1))
        )
          value = `#${ids.get(value.slice(1))}`;
        if (
          ['for', 'aria-labelledby', 'aria-describedby', 'aria-controls'].includes(attribute.name)
        )
          value = value
            .split(' ')
            .map((id) => ids.get(id) ?? id)
            .join(' ');
        if (value !== attribute.value) clone.setAttribute(attribute.name, value);
      }
    }
    copy.querySelectorAll('script, [inert]').forEach((node) => node.remove());
    if (copy instanceof HTMLElement) {
      const bounds = source.getBoundingClientRect();
      Object.assign(copy.style, {
        position: 'absolute',
        left: `${bounds.left}px`,
        top: `${bounds.top}px`,
        width: `${bounds.width}px`,
        height: `${bounds.height}px`,
        margin: '0',
      });
    }
    element.append(copy);
  }
  document.body.append(element);
  for (const [node, left, top] of scrollPositions) {
    if (left) node.scrollLeft = left;
    if (top) node.scrollTop = top;
  }
  const layer = { element };
  layers.push(layer);
  return layer;
}

function removeLayers(count = layers.length) {
  for (const layer of layers.splice(0, count)) {
    layer.animation?.cancel();
    layer.element.remove();
  }
  if (!layers.length) document.documentElement.classList.remove('theme-revealing');
}

/** Discard stale captures on teardown, resize, or an external appearance change. */
export function clearThemeReveal() {
  generation++;
  removeLayers();
}

function nextPaint(): Promise<void> {
  return new Promise((resolve) => {
    // A window hidden between capture and paint must not stall the queue.
    const timer = window.setTimeout(() => {
      cancelAnimationFrame(frame);
      resolve();
    }, 100);
    const frame = requestAnimationFrame(() => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function startReveal(origin: HTMLElement, update: () => void, current: number) {
  if (current !== generation) return;
  const root = document.documentElement;
  if (
    root.dataset.reduceAnimation === 'true' ||
    document.hidden ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
    typeof Element.prototype.animate !== 'function'
  ) {
    removeLayers();
    update();
    return;
  }

  const bounds = origin.getBoundingClientRect();
  const x = bounds.left + bounds.width / 2;
  const y = bounds.top + bounds.height / 2;
  const radius = Math.ceil(Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y)));
  const previousTheme = root.dataset.theme;
  root.classList.add('theme-revealing');
  tooltipManager.hide(true);
  await tick();
  if (current !== generation) return;
  if (!layers.length) snapshotPage();
  update();
  await tick();
  await nextPaint();
  if (current !== generation) return;
  if (root.dataset.theme === previousTheme) {
    if (layers.length === 1 && !layers[0]!.animation) removeLayers();
    return;
  }
  const layer = snapshotPage();
  layer.animation = layer.element.animate(
    { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
    { duration: 560, easing: 'cubic-bezier(0.4, 0, 0.2, 1)', fill: 'both' },
  );
  void layer.animation.finished
    .then(() => {
      const index = layers.indexOf(layer);
      if (index < 0) return;
      // Once a circle fills the viewport, its older snapshots are fully covered.
      removeLayers(index);
      if (layers.at(-1) === layer && pendingCaptures === 0) removeLayers();
    })
    .catch(() => {
      // Cancellation must never leave a frozen snapshot covering the application.
      if (layers.includes(layer)) removeLayers();
    });
}

/** Serialize capture preparation only; rapid clicks add waves without restarting earlier ones. */
export function revealThemeFrom(origin: HTMLElement, update: () => void): Promise<void> {
  const current = generation;
  pendingCaptures++;
  let updated = false;
  const capture = captureQueue.then(() =>
    startReveal(
      origin,
      () => {
        updated = true;
        update();
      },
      current,
    ),
  );
  captureQueue = capture
    .catch(() => {
      removeLayers();
      if (!updated && current === generation) update();
    })
    .finally(() => {
      pendingCaptures--;
      if (
        !pendingCaptures &&
        layers.every((layer) => !layer.animation || layer.animation.playState === 'finished')
      )
        removeLayers();
    });
  return captureQueue;
}
