import { sizedArtwork } from '@/lib/artwork';
import { claimPlayerArtwork } from '@/components/music/playerArtwork';

export interface ArtworkFlightOptions {
  artworkUrl?: string | null;
  video?: boolean | null;
  reduced?: boolean | null;
}

interface Flight {
  modal: HTMLElement;
  element: HTMLElement | null;
  expanded: DOMRect | null;
  mini: DOMRect | null;
  height: number;
  progress: number;
  animations: Animation[];
  releaseArtwork?: () => void;
  revision: number;
}

const ease = 'cubic-bezier(0.16, 1, 0.3, 1)';
let active: Flight | null = null;
let revision = 0;

function reducedMotion(options: ArtworkFlightOptions): boolean {
  return Boolean(options.reduced || window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

/** Release the borrowed live artwork and invalidate any pending animation callbacks. */
export function cancelArtworkFlight(): void {
  revision++;
  if (active) {
    active.animations.forEach((animation) => animation.cancel());
    active.releaseArtwork?.();
    active.element?.remove();
    active.modal.style.transform = '';
    active.modal.style.opacity = '';
    active = null;
  }
  document.body.removeAttribute('data-artwork-docking');
}

function createFlight(modal: HTMLElement, options: ArtworkFlightOptions): Flight {
  const miniEl = document.querySelector<HTMLElement>('[data-player-artwork="mini"]');
  const expandedEl = modal.querySelector<HTMLElement>('[data-player-artwork="expanded"]');
  const mini = miniEl?.getBoundingClientRect() ?? null;
  const expanded = expandedEl?.getBoundingClientRect() ?? null;
  const flight: Flight = {
    modal,
    element: null,
    mini,
    expanded,
    height: modal.clientHeight || window.innerHeight,
    progress: 0,
    animations: [],
    revision: ++revision,
  };
  active = flight;

  // The drawer still slides if a responsive layout has no visible mini artwork.
  if (!mini?.width || !mini.height || !expanded?.width || !expanded.height) return flight;

  const element = document.createElement('div');
  element.className = 'desktop-artwork-flight';
  Object.assign(element.style, {
    position: 'fixed',
    width: `${expanded.width}px`,
    height: `${expanded.height}px`,
    top: '0px',
    left: '0px',
    transformOrigin: 'top left',
    overflow: 'hidden',
    borderRadius: '10px',
    zIndex: 'calc(var(--z-contextual-menus, 1000) - 1)',
    pointerEvents: 'none',
    backgroundColor: '#1c1c1e',
    boxShadow: '0 18px 36px #0004',
  });
  element.setAttribute('aria-hidden', 'true');

  const miniImg = miniEl?.querySelector<HTMLImageElement>('img[data-automix-plain], img');
  const expandedImg = expandedEl?.querySelector<HTMLImageElement>(
    'img[data-automix-plain], img:not([data-automix-lowres])',
  );
  const fallback =
    miniImg?.currentSrc ||
    miniImg?.src ||
    (options.artworkUrl ? sizedArtwork(options.artworkUrl, 64, 1, 226) : undefined);
  const source =
    expandedImg?.currentSrc ||
    expandedImg?.src ||
    (options.artworkUrl ? sizedArtwork(options.artworkUrl, 540, 1) : fallback);
  if (fallback) {
    element.style.backgroundImage = `url(${JSON.stringify(fallback)})`;
    element.style.backgroundSize = 'cover';
    element.style.backgroundPosition = 'center';
  }
  if (source && source !== fallback) {
    const img = document.createElement('img');
    img.alt = '';
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    img.draggable = false;
    Object.assign(img.style, {
      position: 'absolute',
      inset: '0',
      width: '100%',
      height: '100%',
      objectFit: 'cover',
      borderRadius: 'inherit',
      opacity: '0',
      transition: reducedMotion(options) ? 'none' : 'opacity 180ms ease-out',
    });
    const reveal = () => {
      img.style.opacity = '1';
    };
    img.addEventListener('load', reveal, { once: true });
    img.src = source;
    if (img.complete && img.naturalWidth > 0) {
      img.style.transition = 'none';
      img.style.opacity = '1';
    }
    element.append(img);
  }

  document.body.append(element);
  flight.element = element;
  flight.releaseArtwork = claimPlayerArtwork(element, 2);
  document.body.setAttribute('data-artwork-docking', 'true');
  return flight;
}

function artworkFrame(flight: Flight, progress: number): Keyframe {
  const { expanded, mini } = flight;
  if (!expanded || !mini) return {};
  const x = expanded.left + (mini.left - expanded.left) * progress;
  const y = expanded.top + (mini.top - expanded.top) * progress;
  const sx = 1 + (mini.width / expanded.width - 1) * progress;
  const sy = 1 + (mini.height / expanded.height - 1) * progress;
  // Keep the visible corner radius consistent as the artwork shrinks.
  const corner = (10 + (7 - 10) * progress) / Math.min(sx, sy);
  return {
    transform: `translate(${x}px, ${y}px) scale(${sx}, ${sy})`,
    borderRadius: `${corner}px`,
    boxShadow: `0 18px 36px rgb(0 0 0 / ${(1 - progress) * (4 / 15)})`,
  };
}

function drawerFrame(flight: Flight, progress: number): Keyframe {
  return {
    transform: `translateY(${flight.height * progress}px)`,
  };
}

function setProgress(flight: Flight, progress: number): void {
  flight.progress = Math.max(0, Math.min(1, progress));
  Object.assign(flight.modal.style, drawerFrame(flight, flight.progress));
  if (flight.element) Object.assign(flight.element.style, artworkFrame(flight, flight.progress));
}

async function animateTo(flight: Flight, progress: number, duration: number): Promise<boolean> {
  // Capture the painted frame before cancelling so an interrupted opening,
  // settling gesture, or close continues from its current position.
  const modalStyle = getComputedStyle(flight.modal);
  const modalStart = { transform: modalStyle.transform };
  const artStyle = flight.element ? getComputedStyle(flight.element) : null;
  const artStart = artStyle
    ? {
        transform: artStyle.transform,
        borderRadius: artStyle.borderRadius,
        boxShadow: artStyle.boxShadow,
      }
    : null;
  flight.animations.forEach((animation) => animation.cancel());
  const currentRevision = (flight.revision = ++revision);
  const timing: KeyframeAnimationOptions = { duration, easing: ease, fill: 'forwards' };
  flight.animations = [flight.modal.animate([modalStart, drawerFrame(flight, progress)], timing)];
  if (flight.element && artStart) {
    flight.animations.push(
      flight.element.animate([artStart, artworkFrame(flight, progress)], timing),
    );
  }
  try {
    await Promise.all(flight.animations.map((animation) => animation.finished));
  } catch {
    return false;
  }
  return active === flight && flight.revision === currentRevision;
}

/** Slide the drawer up while the pill's artwork expands into its sleeve. */
export async function flyArtworkOpen(
  modal: HTMLElement,
  options: ArtworkFlightOptions = {},
): Promise<void> {
  cancelArtworkFlight();
  if (reducedMotion(options)) return;
  document.body.setAttribute('data-artwork-docking', 'true');
  modal.style.transform = `translateY(${modal.clientHeight || window.innerHeight}px)`;
  const pendingRevision = revision;
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  if (pendingRevision !== revision) return;
  // Measure the expanded destination in its resting position. The off-screen
  // translation above also shifts its bounding rect by the drawer's height.
  modal.style.transform = '';
  const flight = createFlight(modal, options);
  setProgress(flight, 1);
  if (await animateTo(flight, 0, 420)) cancelArtworkFlight();
}

/** Follow the pointer in screen coordinates, independently of the moving drawer. */
export function dragArtwork(
  modal: HTMLElement,
  distance: number,
  options: ArtworkFlightOptions = {},
): void {
  if (reducedMotion(options)) {
    cancelArtworkFlight();
    modal.style.transform = `translateY(${Math.max(0, distance)}px)`;
    return;
  }
  const flight = active?.modal === modal ? active : createFlight(modal, options);
  flight.revision = ++revision;
  flight.animations.forEach((animation) => animation.cancel());
  flight.animations = [];
  setProgress(flight, distance / flight.height);
}

/** Return both the artwork and drawer when a short or cancelled drag is released. */
export async function settleArtworkDrag(
  modal: HTMLElement,
  options: ArtworkFlightOptions = {},
): Promise<void> {
  if (reducedMotion(options)) {
    cancelArtworkFlight();
    modal.style.transform = '';
    return;
  }
  const flight = active?.modal === modal ? active : createFlight(modal, options);
  if (await animateTo(flight, 0, 320)) cancelArtworkFlight();
}

/** Finish from the current drag/animation frame, docking into the bottom pill. */
export async function flyArtworkClose(
  modal: HTMLElement,
  options: ArtworkFlightOptions = {},
  onClosed?: () => void,
): Promise<void> {
  if (reducedMotion(options)) {
    cancelArtworkFlight();
    onClosed?.();
    return;
  }
  const flight = active?.modal === modal ? active : createFlight(modal, options);
  if (await animateTo(flight, 1, 380)) {
    onClosed?.();
    if (active === flight) cancelArtworkFlight();
  }
}
