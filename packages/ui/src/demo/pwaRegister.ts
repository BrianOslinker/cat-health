/** Stands in for the PWA plugin's module: the demo installs no service worker. */
export function registerSW(): () => Promise<void> {
  return async () => {};
}
