import { SHORTCUTS } from '../app/shortcuts';

/** The "?" sheet: a modal <dialog> listing SHORTCUTS. Native dialog handles Esc and focus. */
export function createShortcutSheet(dialog: HTMLDialogElement, list: HTMLElement, closeBtn: HTMLElement) {
  const rows = SHORTCUTS.flatMap(({ keys, label }) => {
    const dt = document.createElement('dt');
    keys.forEach((k, i) => {
      const kbd = document.createElement('kbd');
      kbd.textContent = k;
      if (k.length === 1 && /[←↑→↓]/.test(k)) kbd.setAttribute('aria-label', { '←': 'Left', '↑': 'Up', '→': 'Right', '↓': 'Down' }[k]!);
      dt.append(kbd);
      if (i < keys.length - 1) dt.append(' ');
    });
    const dd = document.createElement('dd');
    dd.textContent = label;
    return [dt, dd];
  });
  list.replaceChildren(...rows);

  let returnTo: HTMLElement | null = null;
  closeBtn.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    returnTo?.focus();
    returnTo = null;
  });
  // Click on the backdrop closes.
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) dialog.close();
  });
  // Keep keys inside the sheet; studio shortcuts must not fire behind it.
  dialog.addEventListener('keydown', (e) => {
    if (e.key === '?') {
      e.preventDefault();
      dialog.close();
    }
    e.stopPropagation();
  });

  return {
    open() {
      if (dialog.open) return;
      returnTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      dialog.showModal();
      closeBtn.focus();
    },
    isOpen: () => dialog.open,
  };
}
