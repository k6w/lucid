/**
 * Registers the offline service worker in production builds only. The worker is emitted next to
 * index.html by the build (see vite.config.ts), so a relative URL keeps it inside the Pages sub-path.
 */
export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('./sw.js', { scope: './' })
      .then(() => navigator.serviceWorker.ready)
      .then(isolateForThreads)
      .catch((e) => console.warn('Offline support is unavailable', e));
  });
}

const RELOADED = 'lucid.isolated';

async function hasGpu(): Promise<boolean> {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
  return !!(await gpu?.requestAdapter().catch(() => null));
}

/**
 * Without a GPU the neural engine needs CPU threads, which need headers that only the service
 * worker can add, and only from the second page load on. So on the first visit, reload once,
 * unless the user has already opened an image.
 */
async function isolateForThreads(): Promise<void> {
  if (window.crossOriginIsolated || (await hasGpu())) return;
  const busy = () => !document.getElementById('empty')?.checkVisibility() && location.hash.startsWith('#/studio');
  try {
    if (busy() || sessionStorage.getItem(RELOADED)) return;
    sessionStorage.setItem(RELOADED, '1');
  } catch {
    return; // Without storage there is no way to stop at one reload.
  }
  location.reload();
}
