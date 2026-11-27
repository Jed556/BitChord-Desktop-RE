import { expect, it } from 'vitest';
import { LruCache } from '@/lib/lruCache';

it('evicts the least recently used entry without invalidating values held by callers', () => {
  const cache = new LruCache<string, object>(2);
  const first = { useful: true };
  cache.set('first', first);
  cache.set('second', {});
  expect(cache.get('first')).toBe(first);
  cache.set('third', {});
  expect(cache.get('second')).toBeUndefined();
  expect(first.useful).toBe(true);
  expect(cache.size).toBe(2);
});

it('reaccounts resolved promises, replacements, deletions and clearing against a byte budget', () => {
  const cache = new LruCache<string, number>(6, 10);
  cache.set('a', 1);
  cache.set('b', 2, 6);
  cache.set('a', 1, 5);
  expect(cache.get('b')).toBeUndefined();
  cache.set('a', 3, 8);
  cache.delete('a');
  cache.set('c', 4, 10);
  expect(cache.get('c')).toBe(4);
  cache.clear();
  cache.set('d', 5, 10);
  expect(cache.get('d')).toBe(5);
});

it('does not retain oversized values or evict unrelated cached entries for them', () => {
  const cache = new LruCache<string, number>(2, 10);
  cache.set('a', 1, 4);
  cache.set('large', 2, 11);
  expect(cache.get('a')).toBe(1);
  expect(cache.get('large')).toBeUndefined();
  expect(cache.size).toBe(1);
});
