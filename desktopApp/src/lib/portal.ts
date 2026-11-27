/** Menus and modals must sit outside the sidebar's scroll masks and glass layers. */
export function portal(element: HTMLElement) {
  document.body.append(element);
  return {
    destroy() {
      element.remove();
    },
  };
}
