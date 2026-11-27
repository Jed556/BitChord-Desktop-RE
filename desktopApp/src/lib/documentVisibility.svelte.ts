import { computed, effect, state } from './reactivity.svelte';

/** A component-owned subscription; hiding the UI must not pause its audio player. */
export function useDocumentVisible() {
  const docHidden = state(typeof document !== 'undefined' ? document.hidden : false);
  const nativeHidden = state(false);
  effect(() => {
    const updateDoc = () => {
      docHidden.current = document.hidden;
    };
    const updateNative = (event: Event) => {
      const detail = (event as CustomEvent<{ hidden?: boolean }>).detail;
      if (typeof detail?.hidden === 'boolean') nativeHidden.current = detail.hidden;
    };
    document.addEventListener('visibilitychange', updateDoc);
    window.addEventListener('bitchord:window-visibility', updateNative);
    updateDoc();
    return () => {
      document.removeEventListener('visibilitychange', updateDoc);
      window.removeEventListener('bitchord:window-visibility', updateNative);
    };
  });
  return computed(() => !docHidden.current && !nativeHidden.current);
}
