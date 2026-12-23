/** Marks a page load that must reach the server, so a login proxy can answer it. */
export const SIGN_IN_PARAM = 'sign-in';

/**
 * Path + query of page loads the service worker must not answer with the cached
 * app. Cloudflare Access finishes a sign-in under `/cdn-cgi/` on this host.
 */
export const SERVER_ONLY_PAGES = [
  /^\/api\//,
  /^\/cdn-cgi\//,
  new RegExp(`[?&]${SIGN_IN_PARAM}=`),
];
