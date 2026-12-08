/**
 * Registers the offline service worker in production builds only. The worker is emitted next to
 * index.html by the build (see vite.config.ts), so a relative URL keeps it inside the Pages sub-path.
 */
export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch((e) => {
      console.warn('Offline support is unavailable', e);
    });
  });
}
