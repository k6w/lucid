/** Typed lookups for elements that index.html guarantees. Throws early if the markup drifts. */
export function byId<T extends HTMLElement = HTMLElement>(id: string, type?: new () => T): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing #${id} in index.html`);
  if (type && !(el instanceof type)) throw new Error(`#${id} is not a ${type.name}`);
  return el as T;
}

export const all = <T extends Element = HTMLElement>(selector: string, root: ParentNode = document): T[] =>
  [...root.querySelectorAll<T>(selector)];
