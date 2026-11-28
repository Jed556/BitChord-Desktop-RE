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

/** Whether the app window is both visible and focused. Starts active in non-interactive hosts. */
export function useWindowFocused() {
  const visible = useDocumentVisible();
  const focused = state(true);
  effect(() => {
    if (typeof window === 'undefined') return;
    const onFocus = () => {
      focused.current = true;
    };
    const onBlur = () => {
      focused.current = false;
    };
    const onNativeFocus = (event: Event) => {
      const detail = (event as CustomEvent<{ focused?: boolean }>).detail;
      if (typeof detail?.focused === 'boolean') focused.current = detail.focused;
    };
    window.addEventListener('focus', onFocus);
    window.addEventListener('blur', onBlur);
    window.addEventListener('bitchord:window-focus', onNativeFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('bitchord:window-focus', onNativeFocus);
    };
  });
  return computed(() => focused.current && visible.current);
}
