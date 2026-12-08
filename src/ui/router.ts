/** Hash routes: '#/' (site), '#/studio', and plain '#anchor' links within the site. */

export type Route = { view: 'site'; anchor: string | null } | { view: 'studio' };

export function parseRoute(hash: string): Route {
  if (hash.startsWith('#/studio')) return { view: 'studio' };
  if (hash.length > 1 && !hash.startsWith('#/')) return { view: 'site', anchor: decodeURIComponent(hash.slice(1)) };
  return { view: 'site', anchor: null };
}

export const isStudio = (hash: string = location.hash): boolean => parseRoute(hash).view === 'studio';

/** Calls `onRoute` now and on every hash change. Returns a disposer. */
export function startRouter(onRoute: (route: Route) => void): () => void {
  const handle = () => onRoute(parseRoute(location.hash));
  window.addEventListener('hashchange', handle);
  handle();
  return () => window.removeEventListener('hashchange', handle);
}
