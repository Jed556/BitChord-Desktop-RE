import { computed, effect, state } from './reactivity.svelte';

/** A component-owned subscription; hiding the UI must not pause its audio player. */
export function useDocumentVisible() {
  const visible = state(!document.hidden);
  effect(() => {
    const update = () => (visible.current = !document.hidden);
    document.addEventListener('visibilitychange', update);
    update();
    return () => document.removeEventListener('visibilitychange', update);
  });
  return computed(() => visible.current);
}
