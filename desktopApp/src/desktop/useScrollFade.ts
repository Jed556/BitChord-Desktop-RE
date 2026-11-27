interface ScrollFadeOptions {
  enabled?: boolean;
  fadeHeight?: number;
  fadeRampDistance?: number;
  showScrollbar?: boolean;
}

export function scrollFadeState(
  scrollTop: number,
  scrollHeight: number,
  clientHeight: number,
  rampDistance = 32,
) {
  const maximum = Math.max(0, scrollHeight - clientHeight);
  if (maximum <= 1) return { top: 1, bottom: 1, overflowing: false };
  const position = Math.max(0, Math.min(scrollTop, maximum));
  const ramp = Math.max(1, rampDistance);
  return {
    top: 1 - Math.pow(Math.min(position / ramp, 1), 0.55),
    bottom: 1 - Math.pow(Math.min((maximum - position) / ramp, 1), 0.55),
    overflowing: true,
  };
}

/** The same scroll-distance ramp and alpha mask as AutoMidiPlayer's CustomScrollViewer. */
export function scrollFade(
  element: HTMLElement,
  {
    enabled = import.meta.env.VITE_DESKTOP === '1',
    fadeHeight = 36,
    fadeRampDistance = 32,
    showScrollbar = true,
  }: ScrollFadeOptions = {},
) {
  if (!enabled) return;
  let frame = 0;
  let disposed = false;
  let lastMaskKey = '';
  const properties = [
    'mask-image',
    'mask-size',
    'mask-position',
    'mask-repeat',
    'mask-mode',
    'mask-composite',
    '-webkit-mask-image',
    '-webkit-mask-size',
    '-webkit-mask-position',
    '-webkit-mask-repeat',
    '-webkit-mask-composite',
  ];
  const previousMarker = element.getAttribute('data-scroll-mask');
  element.setAttribute('data-scroll-mask', '');
  const previous = properties.map(
    (property) =>
      [
        property,
        element.style.getPropertyValue(property),
        element.style.getPropertyPriority(property),
      ] as const,
  );

  const restore = () => {
    lastMaskKey = '';
    previous.forEach(([property, value, priority]) =>
      value
        ? element.style.setProperty(property, value, priority)
        : element.style.removeProperty(property),
    );
  };
  const update = () => {
    frame = 0;
    const state = scrollFadeState(
      element.scrollTop,
      element.scrollHeight,
      element.clientHeight,
      fadeRampDistance,
    );
    const height = Math.max(0, Math.min(fadeHeight, element.clientHeight / 2));
    if (!state.overflowing || height === 0) {
      restore();
      return;
    }
    const computed = getComputedStyle(element);
    const borderLeft = parseFloat(computed.borderLeftWidth) || 0;
    const borderRight = parseFloat(computed.borderRightWidth) || 0;
    // An overlay or hidden scrollbar occupies no layout width. Do not leave an
    // invented opaque strip along the edge of the content in that case.
    const scrollbar = showScrollbar
      ? Math.max(0, element.offsetWidth - element.clientWidth - borderLeft - borderRight)
      : 0;
    const leftScrollbar = scrollbar > 0 && element.clientLeft > borderLeft + 1;
    const fade = `linear-gradient(to bottom, rgba(0,0,0,${state.top}) 0px, #000 ${height}px, #000 calc(100% - ${height}px), rgba(0,0,0,${state.bottom}) 100%)`;
    const image = scrollbar > 0 ? `${fade}, linear-gradient(#000,#000)` : fade;
    const size =
      scrollbar > 0 ? `calc(100% - ${scrollbar}px) 100%, ${scrollbar}px 100%` : '100% 100%';
    const position =
      scrollbar > 0 ? (leftScrollbar ? 'right top, left top' : 'left top, right top') : 'left top';
    const maskKey = `${image}|${size}|${position}`;
    if (maskKey === lastMaskKey) return;
    lastMaskKey = maskKey;
    // Black here is mask alpha, never painted content. The background stays
    // outside this transparent viewport, including artwork tints and Mica/Acrylic.
    for (const prefix of ['', '-webkit-']) {
      element.style.setProperty(`${prefix}mask-image`, image);
      element.style.setProperty(`${prefix}mask-size`, size);
      element.style.setProperty(`${prefix}mask-position`, position);
      element.style.setProperty(`${prefix}mask-repeat`, 'no-repeat');
    }
    element.style.setProperty('mask-mode', scrollbar > 0 ? 'alpha, alpha' : 'alpha');
    element.style.setProperty('-webkit-mask-composite', 'source-over');
    element.style.setProperty('mask-composite', 'add');
  };
  const schedule = () => {
    if (!disposed && !frame) frame = requestAnimationFrame(update);
  };
  const resize = new ResizeObserver(schedule);
  const observeContent = () => {
    resize.disconnect();
    resize.observe(element);
    Array.from(element.children).forEach((child) => resize.observe(child));
  };
  const mutations = new MutationObserver(() => {
    observeContent();
    schedule();
  });
  observeContent();
  mutations.observe(element, { childList: true });
  element.addEventListener('scroll', schedule, { passive: true });
  element.addEventListener('load', schedule, true);
  void document.fonts?.ready.then(schedule);
  update();
  return {
    destroy() {
      disposed = true;
      if (frame) cancelAnimationFrame(frame);
      resize.disconnect();
      mutations.disconnect();
      element.removeEventListener('scroll', schedule);
      element.removeEventListener('load', schedule, true);
      restore();
      if (previousMarker === null) element.removeAttribute('data-scroll-mask');
      else element.setAttribute('data-scroll-mask', previousMarker);
    },
  };
}
