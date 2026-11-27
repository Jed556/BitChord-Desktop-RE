import { writable } from 'svelte/store';

export interface Route {
  path: string;
  kind: string;
  id: string;
  query: URLSearchParams;
}
export function parseRoute(hash: string): Route {
  const [pathname, search = ''] = hash.replace(/^#/, '').split('?');
  const path = pathname?.startsWith('/') ? pathname : '/home';
  const [, kind = 'home', ...parts] = path.split('/');
  let id = parts.join('/');
  try {
    id = decodeURIComponent(id);
  } catch {
    /* Keep malformed links navigable. */
  }
  return { path, kind: kind || 'home', id, query: new URLSearchParams(search) };
}
export const route = writable(parseRoute(typeof location === 'undefined' ? '' : location.hash));
export function navigate(path: string) {
  location.hash = path;
}
export function startRouter() {
  const update = () => route.set(parseRoute(location.hash));
  window.addEventListener('hashchange', update);
  update();
  return () => window.removeEventListener('hashchange', update);
}
