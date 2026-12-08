/**
 * The toolbar's "More" disclosure. On wide screens the menu is laid out inline (CSS makes it
 * `display: contents` and hides the button), so this only matters when the toolbar is narrow.
 * It is a disclosure, not an ARIA menu: the items are ordinary buttons in tab order.
 */
export function createMoreMenu(root: HTMLElement, button: HTMLButtonElement, menu: HTMLElement) {
  const isOpen = () => button.getAttribute('aria-expanded') === 'true';
  const set = (open: boolean) => {
    button.setAttribute('aria-expanded', String(open));
    root.classList.toggle('open', open);
  };
  const close = (returnFocus = false) => {
    if (!isOpen()) return;
    set(false);
    if (returnFocus) button.focus();
  };

  button.addEventListener('click', () => {
    set(!isOpen());
    if (isOpen()) menu.querySelector<HTMLElement>('button:not(:disabled)')?.focus();
  });
  // Picking an item closes the menu; dialogs the item opens take focus themselves.
  menu.addEventListener('click', (e) => {
    if ((e.target as Element).closest('button')) close();
  });
  document.addEventListener('pointerdown', (e) => {
    if (isOpen() && !root.contains(e.target as Node)) close();
  });
  root.addEventListener('focusout', (e) => {
    if (isOpen() && e.relatedTarget instanceof Node && !root.contains(e.relatedTarget)) close();
  });

  return { close, isOpen };
}
