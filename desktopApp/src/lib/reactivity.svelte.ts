import { fromStore, writable, type Readable } from 'svelte/store';
import type { StoreApi } from 'zustand/vanilla';

export type Value<T> = T | (() => T);
export const read = <T>(value: Value<T>): T =>
  typeof value === 'function' ? (value as () => T)() : value;
export const computed = <T>(value: () => T) => ({
  get current() {
    return value();
  },
});

/** Zustand keeps its imperative API; Svelte subscriptions also receive the initial value. */
export function readableStore<T>(store: Pick<StoreApi<T>, 'getState' | 'subscribe'>): Readable<T> {
  return {
    subscribe(run) {
      run(store.getState());
      return store.subscribe(run);
    },
  };
}

export function observe<T>(store: Pick<StoreApi<T>, 'getState' | 'subscribe'>) {
  return fromStore(readableStore(store));
}

/** Local state for reusable hooks that do not need a component file. */
export function state<T>(initial: T) {
  const store = writable(initial);
  const value = fromStore(store);
  return {
    get current() {
      return value.current;
    },
    set current(next: T) {
      store.set(next);
    },
  };
}

/** Effects belong to the calling component and release listeners on teardown. */
export function effect(callback: () => void | (() => void)) {
  $effect(callback);
}
