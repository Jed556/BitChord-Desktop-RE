import { scrollFadeState } from '@/desktop/useScrollFade';

/** Alpha masks preserve translucent window backgrounds and artwork page tints. */
export function horizontalFade(element: HTMLElement) {
  let frame = 0;
  let disposed = false;
  const previous = element.style.maskImage;
  function measure() {
    frame = 0;
    const {
      top: left,
      bottom: right,
      overflowing,
    } = scrollFadeState(Math.abs(element.scrollLeft), element.scrollWidth, element.clientWidth);
    const width = Math.min(36, element.clientWidth / 4);
    element.style.maskImage = overflowing
      ? `linear-gradient(to right, rgba(0,0,0,${left}) 0px, #000 ${width}px, #000 calc(100% - ${width}px), rgba(0,0,0,${right}) 100%)`
      : previous;
  }
  const schedule = () => {
    if (!disposed && !frame) frame = requestAnimationFrame(measure);
  };
  const resize = new ResizeObserver(schedule);
  const observe = () => {
    resize.disconnect();
    resize.observe(element);
    for (const child of element.children) resize.observe(child);
  };
  const mutations = new MutationObserver(() => {
    observe();
    schedule();
  });
  observe();
  mutations.observe(element, { childList: true, characterData: true, subtree: true });
  element.addEventListener('scroll', schedule, { passive: true });
  measure();
  return {
    destroy() {
      disposed = true;
      cancelAnimationFrame(frame);
      resize.disconnect();
      mutations.disconnect();
      element.removeEventListener('scroll', schedule);
      element.style.maskImage = previous;
    },
  };
}
