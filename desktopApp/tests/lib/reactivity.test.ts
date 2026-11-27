import { describe, expect, it } from 'vitest';
import { createStore } from 'zustand/vanilla';
import { readableStore } from '@/lib/reactivity.svelte';

describe('Svelte subscriptions to vanilla Zustand', () => {
  it('delivers the initial value, updates, and stops on unsubscribe', () => {
    const store = createStore(() => ({ count: 2 }));
    const values: number[] = [];
    const unsubscribe = readableStore(store).subscribe((value) => values.push(value.count));
    store.setState({ count: 3 });
    unsubscribe();
    store.setState({ count: 4 });
    expect(values).toEqual([2, 3]);
    expect(store.getState().count).toBe(4);
  });
  it('keeps Zustand previous-state subscriptions lazy for playback services', () => {
    const store = createStore(() => ({ count: 2 }));
    const changes: number[][] = [];
    const unsubscribe = store.subscribe((value, previous) =>
      changes.push([previous.count, value.count]),
    );
    expect(changes).toEqual([]);
    store.setState({ count: 3 });
    expect(changes).toEqual([[2, 3]]);
    unsubscribe();
  });
});
