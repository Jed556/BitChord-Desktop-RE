// The pill owns both animated covers and the music video surface. Expanded view
// and docking animation borrow that live subtree, keeping its decoder and frame.
let artwork: HTMLElement | null = null;
const surfaces: { host: HTMLElement; priority: number }[] = [];

function place(): void {
  if (!artwork) return;
  const top = surfaces.reduce<(typeof surfaces)[number] | null>(
    (current, surface) => (!current || surface.priority >= current.priority ? surface : current),
    null,
  );
  if (top && artwork.parentElement !== top.host) top.host.append(artwork);
}

export function providePlayerArtwork(element: HTMLElement): () => void {
  artwork = element;
  place();
  return () => {
    if (artwork === element) artwork = null;
    element.remove();
  };
}

/** Higher priority surfaces temporarily borrow the same playing artwork. */
export function claimPlayerArtwork(host: HTMLElement, priority: number): () => void {
  const surface = { host, priority };
  surfaces.push(surface);
  place();
  return () => {
    const index = surfaces.indexOf(surface);
    if (index < 0) return;
    surfaces.splice(index, 1);
    place();
  };
}
