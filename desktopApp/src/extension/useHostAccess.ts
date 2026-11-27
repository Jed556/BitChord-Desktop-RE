import { effect, read, state, type Value } from '@/lib/reactivity.svelte';
import { getBridge } from './bridge';
import { useExtension } from './useExtension';
export type HostAccess = 'checking' | 'unavailable' | 'granted' | 'needed';
export function requestHostAccess(origins: readonly string[]) {
  void getBridge()?.call('lyrics.requestPermissions', { origins: [...origins] });
}
export function useHostAccess(origins: Value<readonly string[]>) {
  const extension = useExtension();
  const granted = state<string[] | null | 'unavailable'>(null);
  effect(() => {
    const status = extension.current;
    const list = [...read(origins)];
    granted.current = null;
    let active = true;
    const check = () => {
      const bridge = getBridge();
      if (!bridge) {
        if (active) granted.current = status.state === 'checking' ? null : 'unavailable';
        return;
      }
      void bridge
        .call('lyrics.permissions', { origins: list })
        .then((result) => {
          if (active) granted.current = result.granted;
        })
        .catch(() => {
          if (active) granted.current = 'unavailable';
        });
    };
    check();
    const visible = () => {
      if (document.visibilityState === 'visible') check();
    };
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', visible);
    return () => {
      active = false;
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', visible);
    };
  });
  const missing = () =>
    read(origins).filter(
      (origin) => !Array.isArray(granted.current) || !granted.current.includes(origin),
    );
  return {
    get access(): HostAccess {
      return granted.current === null
        ? 'checking'
        : granted.current === 'unavailable'
          ? 'unavailable'
          : missing().length
            ? 'needed'
            : 'granted';
    },
    request: () => requestHostAccess(missing()),
  };
}
