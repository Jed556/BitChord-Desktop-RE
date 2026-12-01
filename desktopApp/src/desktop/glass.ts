import { createStore } from 'zustand/vanilla';
import { useDesktopPreferences } from './preferences';

export type GlassMode = 'solid' | 'frosted' | 'liquid';
export const glassAppearance = createStore(() => ({ mode: 'frosted' as GlassMode, motion: false }));

/** One policy for chrome, portals and the expanded player, in both preview and Tauri. */
export function initializeGlassAppearance() {
  const contrast = matchMedia('(prefers-contrast: more)');
  const transparency = matchMedia('(prefers-reduced-transparency: reduce)');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const root = document.documentElement;
  const apply = () => {
    const p = useDesktopPreferences.getState().values;
    const mode: GlassMode =
      p.reduceDynamicBlur || contrast.matches || transparency.matches
        ? 'solid'
        : p.liquidGlass && !p.glassPerformance
          ? 'liquid'
          : 'frosted';
    const animated = !p.reduceAnimation && !motion.matches;
    root.dataset.glassMode = mode;
    root.dataset.glassPerformance = String(p.glassPerformance);
    root.dataset.motionReduced = String(!animated);
    const current = glassAppearance.getState();
    if (current.mode !== mode || current.motion !== animated)
      glassAppearance.setState({ mode, motion: animated });
  };
  const unsubscribe = useDesktopPreferences.subscribe(apply);
  for (const query of [contrast, transparency, motion]) query.addEventListener('change', apply);
  apply();
  return () => {
    unsubscribe();
    for (const query of [contrast, transparency, motion])
      query.removeEventListener('change', apply);
    delete root.dataset.glassMode;
    delete root.dataset.glassPerformance;
    delete root.dataset.motionReduced;
    glassAppearance.setState({ mode: 'frosted', motion: false });
  };
}

/** Widest bevel, in CSS px, that bends the backdrop (matches mobile 24dp). */
export const LENS_BAND = 24;
/** feDisplacementMap scale: channels span -0.5..0.5, so max shift is scale / 2 = 24px (matches mobile 24dp). */
export const LENS_SCALE = 48;
/** Per-channel scale for edge dispersion (red bends slightly more, blue slightly less). */
const DISPERSION = [1.08, 1.0, 0.92] as const;
/** Full mobile depthEffect (1.0), aspect-clamped to ~mobile mini-player ratio so wide pills bend roundly. */
const DEPTH_EFFECT = 1.0;
const MAX_ASPECT = 5.5;

function gradSdRoundedRect(
  px: number,
  py: number,
  halfW: number,
  halfH: number,
  gradRadius: number,
): [number, number] {
  const gradCornerX = Math.abs(px) - (halfW - gradRadius);
  const gradCornerY = Math.abs(py) - (halfH - gradRadius);
  const signX = px >= 0 ? 1 : -1;
  const signY = py >= 0 ? 1 : -1;

  if (gradCornerX >= 0 || gradCornerY >= 0) {
    const mx = Math.max(gradCornerX, 0);
    const my = Math.max(gradCornerY, 0);
    const len = Math.hypot(mx, my);
    return len > 0 ? [signX * (mx / len), signY * (my / len)] : [0, 0];
  }
  const gradX = gradCornerY <= gradCornerX ? 1 : 0;
  return [signX * gradX, signY * (1 - gradX)];
}

/** Signed-distance lens based on mobile Kyant0/backdrop shaders:
 *  - sdRoundedRect & gradSdRoundedRect for true 2D rounded rectangle SDF and gradient
 *  - circleMap(1.0 - depth / refractionHeight) for circular cross-section lens curvature
 *  - depthEffect blending with normalized center vector for 3D bulbous rim
 *  - Inward refraction (negative refractionAmount in Lens.kt) for convex lens magnification
 *  - Undistorted center where depth >= refractionHeight
 */
export function glassDisplacement(width: number, height: number, radius: number) {
  const ratio = Math.min(1, 384 / Math.max(width, height));
  const w = Math.max(1, Math.round(width * ratio));
  const h = Math.max(1, Math.round(height * ratio));
  const halfW = width / 2;
  const halfH = height / 2;
  const r = Math.max(0, Math.min(radius, halfW, halfH));

  // Cap bevel at 85% of the shorter half-dimension so the exact centerline
  // stays neutral and the convex quadratic profile never folds across the centre.
  const refractionHeight = Math.max(1, Math.min(LENS_BAND, halfW * 0.85, halfH * 0.85));
  const gradRadius = Math.min(r * 1.5, Math.min(halfW, halfH));
  const minHalf = Math.max(1, Math.min(halfW, halfH));
  const scaleX = Math.min(halfW / minHalf, MAX_ASPECT);
  const scaleY = Math.min(halfH / minHalf, MAX_ASPECT);
  const shortLimit = Math.min(refractionHeight * 0.5, minHalf * 0.42);
  const maxShiftX = halfW > halfH ? Math.min(refractionHeight, halfW * 0.42) : shortLimit;
  const maxShiftY = halfH > halfW ? Math.min(refractionHeight, halfH * 0.42) : shortLimit;
  const halfScale = LENS_SCALE / 2;

  const pixels = new Uint8ClampedArray(w * h * 4);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const px = ((x + 0.5) / w) * width - halfW;
      const py = ((y + 0.5) / h) * height - halfH;

      // 1. 2D Rounded rectangle SDF (sdRoundedRect)
      const cornerX = Math.abs(px) - (halfW - r);
      const cornerY = Math.abs(py) - (halfH - r);
      const maxCornerX = Math.max(cornerX, 0);
      const maxCornerY = Math.max(cornerY, 0);
      const outside = Math.hypot(maxCornerX, maxCornerY) - r;
      const inside = Math.min(Math.max(cornerX, cornerY), 0);
      const sd = outside + inside;

      const i = (y * w + x) * 4;

      // Outside the shape or deeper than refractionHeight: no displacement
      if (sd > 0 || -sd >= refractionHeight) {
        pixels[i] = 128;
        pixels[i + 1] = 128;
        pixels[i + 2] = 128;
        pixels[i + 3] = 255;
        continue;
      }

      // 2. Smooth convex lens curvature: quadratic falloff with max shift = height / 2
      //    keeps sampledY strictly monotonic (no folding/mirroring) while giving a deep roundy rim.
      const depth = Math.max(0, -sd);
      const xMap = 1.0 - depth / refractionHeight;
      const circleMap = xMap * xMap;

      // 3. Rounded rectangle SDF gradient (gradSdRoundedRect)
      const [gradSdX, gradSdY] = gradSdRoundedRect(px, py, halfW, halfH, gradRadius);

      // 4. Blend with aspect-clamped center direction so wide pills refract roundly without pinching.
      const ex = halfW > 0 ? (px / halfW) * scaleX : 0;
      const ey = halfH > 0 ? (py / halfH) * scaleY : 0;
      const centerLen = Math.hypot(ex, ey);
      const normCenterX = centerLen > 0 ? ex / centerLen : 0;
      const normCenterY = centerLen > 0 ? ey / centerLen : 0;

      const gx = gradSdX + DEPTH_EFFECT * normCenterX;
      const gy = gradSdY + DEPTH_EFFECT * normCenterY;
      const gLen = Math.hypot(gx, gy);
      const gradX = gLen > 0 ? gx / gLen : 0;
      const gradY = gLen > 0 ? gy / gLen : 0;

      // 5. Normal map encoding for feDisplacementMap.
      // Lens.kt negates refractionAmount (refractedCoord = coord - d * grad),
      // sampling inward so the glass acts as a convex lens and stays within bounds.
      const dx = -gradX * circleMap * maxShiftX;
      const dy = -gradY * circleMap * maxShiftY;
      pixels[i] = Math.round(128 + (dx / halfScale) * 127);
      pixels[i + 1] = Math.round(128 + (dy / halfScale) * 127);
      pixels[i + 2] = 128;
      pixels[i + 3] = 255;
    }
  }

  return { width: w, height: h, pixels };
}

/** Directional 45deg specular rim matching Kyant0 DefaultHighlightShaderString:
 *  intensity = |dot(gradSdRoundedRect, (cos 45deg, sin 45deg))|
 *  Brightest on top-left & bottom-right curves, crisp hairline along straight
 *  edges, fading down to the base 10% hairline on top-right & bottom-left.
 */
export function glassHighlight(width: number, height: number, radius: number) {
  const ratio = Math.min(1, 384 / Math.max(width, height));
  const w = Math.max(1, Math.round(width * ratio));
  const h = Math.max(1, Math.round(height * ratio));
  const halfW = width / 2;
  const halfH = height / 2;
  const r = Math.max(0, Math.min(radius, halfW, halfH));
  const gradRadius = Math.min(r * 1.5, Math.min(halfW, halfH));

  const pixels = new Uint8ClampedArray(w * h * 4);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const px = ((x + 0.5) / w) * width - halfW;
      const py = ((y + 0.5) / h) * height - halfH;
      const [gradSdX, gradSdY] = gradSdRoundedRect(px, py, halfW, halfH, gradRadius);

      const d = gradSdX * Math.SQRT1_2 + gradSdY * Math.SQRT1_2;
      const intensity = Math.abs(d);
      const alpha = Math.round((0.04 + 0.56 * Math.pow(intensity, 1.25)) * 255);
      const i = (y * w + x) * 4;
      pixels[i] = 255;
      pixels[i + 1] = 255;
      pixels[i + 2] = 255;
      pixels[i + 3] = alpha;
    }
  }

  return { width: w, height: h, pixels };
}

let nextId = 0;
const ns = 'http://www.w3.org/2000/svg';

function pixelsToDataUrl(data: { width: number; height: number; pixels: Uint8ClampedArray }) {
  const canvas = document.createElement('canvas');
  canvas.width = data.width;
  canvas.height = data.height;
  const context = canvas.getContext('2d');
  if (!context) return '';
  const image = context.createImageData(data.width, data.height);
  image.data.set(data.pixels);
  context.putImageData(image, 0, 0);
  return canvas.toDataURL();
}

/** Static refraction map rebuilt on resize only. Text and controls are never filtered.
 *  The specular highlight follows the pointer, like touching iOS Liquid Glass. */
export function liquidGlass(node: HTMLElement, lens = true) {
  const id = `bitchord-glass-${++nextId}`;
  let definitions: SVGSVGElement | undefined;
  let map: SVGFEImageElement | undefined;
  let resize: ResizeObserver | undefined;
  let frame = 0;
  let resizeTimer = 0;
  let lastSize = '';
  let tracking = false;
  let pointer: { x: number; y: number } | undefined;
  node.dataset.glassSurface = '';

  const paintLight = () => {
    frame = 0;
    if (!pointer) return;
    const box = node.getBoundingClientRect();
    node.style.setProperty('--glass-light-x', `${Math.round(pointer.x - box.left)}px`);
    node.style.setProperty('--glass-light-y', `${Math.round(pointer.y - box.top)}px`);
    node.dataset.glassLit = '';
  };
  const onMove = (event: PointerEvent) => {
    pointer = { x: event.clientX, y: event.clientY };
    if (!frame) frame = requestAnimationFrame(paintLight);
  };
  const onLeave = () => {
    pointer = undefined;
    cancelAnimationFrame(frame);
    frame = 0;
    delete node.dataset.glassLit;
    node.style.removeProperty('--glass-light-x');
    node.style.removeProperty('--glass-light-y');
  };
  const track = (enabled: boolean) => {
    if (enabled === tracking) return;
    tracking = enabled;
    if (enabled) {
      node.addEventListener('pointermove', onMove);
      node.addEventListener('pointerleave', onLeave);
      return;
    }
    node.removeEventListener('pointermove', onMove);
    node.removeEventListener('pointerleave', onLeave);
    onLeave();
  };

  const clear = () => {
    track(false);
    resize?.disconnect();
    resize = undefined;
    definitions?.remove();
    definitions = undefined;
    map = undefined;
    lastSize = '';
    node.style.removeProperty('--liquid-refraction');
    node.style.removeProperty('--glass-rim-map');
    node.style.removeProperty('--glass-light-x');
    node.style.removeProperty('--glass-light-y');
    cancelAnimationFrame(frame);
    frame = 0;
    clearTimeout(resizeTimer);
    resizeTimer = 0;
  };
  const render = () => {
    const width = node.offsetWidth || node.getBoundingClientRect().width;
    const height = node.offsetHeight || node.getBoundingClientRect().height;
    if (!width || !height || !map) return;
    const cssRadius = getComputedStyle(node).borderTopLeftRadius;
    const radius = cssRadius.endsWith('%')
      ? (Math.min(width, height) * parseFloat(cssRadius)) / 100
      : parseFloat(cssRadius) || 0;
    const key = `${Math.round(width)}:${Math.round(height)}:${radius}`;
    if (lastSize === key) return;
    const lensUrl = pixelsToDataUrl(glassDisplacement(width, height, radius));
    const rimUrl = pixelsToDataUrl(glassHighlight(width, height, radius));
    if (!lensUrl) return;
    map.setAttribute('href', lensUrl);
    node.style.setProperty('--liquid-refraction', `url("#${id}")`);
    if (rimUrl) node.style.setProperty('--glass-rim-map', `url("${rimUrl}")`);
    lastSize = key;
  };
  const apply = () => {
    const { mode, motion } = glassAppearance.getState();
    if (mode !== 'liquid') {
      clear();
      return;
    }
    track(motion);
    if (!lens || definitions || !CSS.supports('backdrop-filter', 'url("#glass")')) return;
    definitions = document.createElementNS(ns, 'svg');
    definitions.setAttribute('aria-hidden', 'true');
    definitions.setAttribute('width', '0');
    definitions.setAttribute('height', '0');
    definitions.style.cssText = 'position:fixed;pointer-events:none;overflow:hidden';
    const filter = document.createElementNS(ns, 'filter');
    filter.id = id;
    filter.setAttribute('x', '0%');
    filter.setAttribute('y', '0%');
    filter.setAttribute('width', '100%');
    filter.setAttribute('height', '100%');
    filter.setAttribute('color-interpolation-filters', 'sRGB');
    map = document.createElementNS(ns, 'feImage');
    map.setAttribute('result', 'lens');
    map.setAttribute('width', '100%');
    map.setAttribute('height', '100%');
    map.setAttribute('preserveAspectRatio', 'none');
    // Byte 128 must represent exactly 0.5, otherwise even the flat centre drifts.
    const normalize = document.createElementNS(ns, 'feComponentTransfer');
    normalize.setAttribute('in', 'lens');
    normalize.setAttribute('result', 'normalized-lens');
    for (const channel of ['feFuncR', 'feFuncG']) {
      const transfer = document.createElementNS(ns, channel);
      transfer.setAttribute('type', 'linear');
      transfer.setAttribute('slope', String(255 / 254));
      transfer.setAttribute('intercept', String(-1 / 254));
      normalize.append(transfer);
    }
    filter.append(map, normalize);
    // SVG samples the backdrop at output + scale * (channel - 0.5). The map
    // encodes inward normals (matching Lens.kt's -refractionAmount) so the rim
    // refracts like a convex lens while staying inside the element bounds.
    // Each colour channel bends by a slightly different amount for dispersion.
    DISPERSION.forEach((strength, channel) => {
      const displacement = document.createElementNS(ns, 'feDisplacementMap');
      displacement.setAttribute('in', 'SourceGraphic');
      displacement.setAttribute('in2', 'normalized-lens');
      displacement.setAttribute('scale', String(Math.round(LENS_SCALE * strength)));
      displacement.setAttribute('xChannelSelector', 'R');
      displacement.setAttribute('yChannelSelector', 'G');
      displacement.setAttribute('result', `bent-${channel}`);
      const isolate = document.createElementNS(ns, 'feColorMatrix');
      isolate.setAttribute('in', `bent-${channel}`);
      isolate.setAttribute('type', 'matrix');
      const rows = [0, 1, 2].map((row) =>
        row === channel
          ? `${row === 0 ? 1 : 0} ${row === 1 ? 1 : 0} ${row === 2 ? 1 : 0} 0 0`
          : '0 0 0 0 0',
      );
      isolate.setAttribute('values', `${rows.join(' ')} 0 0 0 1 0`);
      isolate.setAttribute('result', `channel-${channel}`);
      filter.append(displacement, isolate);
    });
    const merge = (a: string, b: string, result: string) => {
      const add = document.createElementNS(ns, 'feComposite');
      add.setAttribute('in', a);
      add.setAttribute('in2', b);
      add.setAttribute('operator', 'arithmetic');
      add.setAttribute('k2', '1');
      add.setAttribute('k3', '1');
      add.setAttribute('result', result);
      filter.append(add);
    };
    merge('channel-0', 'channel-1', 'channel-rg');
    merge('channel-rg', 'channel-2', 'refracted');
    definitions.append(filter);
    document.body.append(definitions);
    const scheduleRender = () => {
      if (!lastSize) {
        render();
        return;
      }
      clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        resizeTimer = 0;
        render();
      }, 120);
    };
    resize = new ResizeObserver(scheduleRender);
    resize.observe(node);
    render();
  };
  const unsubscribe = glassAppearance.subscribe(apply);
  apply();
  return {
    destroy() {
      unsubscribe();
      clear();
      delete node.dataset.glassSurface;
      delete node.dataset.glassLit;
    },
  };
}
