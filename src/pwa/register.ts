import { findGpu } from '../neural/gpu';

/**
 * Registers the offline service worker in production builds only. The worker is emitted next to
 * index.html by the build (see vite.config.ts), so a relative URL keeps it inside the Pages sub-path.
 */
export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  for (const type of ['click', 'keydown', 'change', 'dragover', 'drop', 'paste']) document.addEventListener(type, noteUse, true);
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('./sw.js', { scope: './' })
      .then(isolateForThreads)
      .catch((e) => console.warn('Offline support is unavailable', e));
  });
}

const RELOADED = 'lucid.isolated';

/** Whether the user has begun something a reload would throw away. */
let inUse = false;

/** Anything done in the studio counts, and so do images arriving on the landing page. Reading it does not. */
export function noteUse(e: Event): void {
  const starts = e.target instanceof Element && !!e.target.closest('[data-sample], [data-pick]');
  if (starts || location.hash.startsWith('#/studio') || /^(drag|drop|paste)/.test(e.type)) inUse = true;
}

/** Resolves once the newest worker is in charge. On a return visit the active one may be from an older deploy. */
async function newestActive(registration: ServiceWorkerRegistration): Promise<void> {
  await registration.update();
  const next = registration.installing ?? registration.waiting;
  if (!next) return void (await navigator.serviceWorker.ready);
  await new Promise<void>((resolve, reject) => {
    const check = () => {
      if (next.state === 'activated') resolve();
      else if (next.state === 'redundant') reject(new Error('The service worker was not installed'));
    };
    next.addEventListener('statechange', check);
    check();
  });
}

/**
 * Without a GPU the neural engine needs CPU threads, which need headers that only the service
 * worker can add, and only from the second page load on. So on the first visit, reload once,
 * unless the user has already started.
 */
export async function isolateForThreads(registration: ServiceWorkerRegistration): Promise<void> {
  if (window.crossOriginIsolated || (await findGpu())) return;
  await newestActive(registration);
  try {
    if (inUse || sessionStorage.getItem(RELOADED)) return;
    sessionStorage.setItem(RELOADED, '1');
  } catch {
    return; // Without storage there is no way to stop at one reload.
  }
  location.reload();
}
