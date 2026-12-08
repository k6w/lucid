export type ToastKind = 'info' | 'error';
export type Toast = (message: string, kind?: ToastKind) => void;

/** A single status line at the bottom of the screen; a new message replaces the old one. */
export function createToast(el: HTMLElement, durationMs = 3000): Toast {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return (message, kind = 'info') => {
    el.textContent = message;
    el.className = kind === 'error' ? 'show err' : 'show';
    clearTimeout(timer);
    timer = setTimeout(() => (el.className = ''), durationMs);
  };
}
