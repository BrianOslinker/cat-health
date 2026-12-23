import { SIGN_IN_PARAM } from './serverOnlyPages';

const LAST_ATTEMPT_KEY = 'signInAttemptAt';
const RETRY_AFTER_MS = 30_000;

export type SignInEnvironment = {
  fetch: typeof fetch;
  currentUrl: () => string;
  baseUrl: () => string;
  goTo: (url: string) => void;
  now: () => number;
  storage: Pick<Storage, 'getItem' | 'setItem'>;
};

function withSignInParam(url: string): string {
  const target = new URL(url);
  target.searchParams.set(SIGN_IN_PARAM, '1');
  return target.href;
}

export function withoutSignInParam(url: string): string {
  const target = new URL(url);
  target.searchParams.delete(SIGN_IN_PARAM);
  return target.href;
}

/**
 * A login proxy (Cloudflare Access) answers API calls with a redirect to another
 * host, which looks like a network failure, while the service worker keeps
 * serving the page. Only a page load that reaches the server can show the login.
 */
export function createExpiredSignInRecovery(env: SignInEnvironment) {
  let running: Promise<void> | undefined;

  async function isRedirectedToLogin(): Promise<boolean> {
    try {
      const response = await env.fetch(
        new URL('api/healthcheck', env.baseUrl()).href,
        { redirect: 'manual', cache: 'no-store' },
      );
      return response.type === 'opaqueredirect';
    } catch {
      return false;
    }
  }

  async function recover(): Promise<void> {
    const lastAttempt = Number(env.storage.getItem(LAST_ATTEMPT_KEY) ?? 0);
    if (env.now() - lastAttempt < RETRY_AFTER_MS) return;
    if (!(await isRedirectedToLogin())) return;

    env.storage.setItem(LAST_ATTEMPT_KEY, String(env.now()));
    env.goTo(withSignInParam(env.currentUrl()));
  }

  return (): Promise<void> => {
    running ??= recover().finally(() => {
      running = undefined;
    });
    return running;
  };
}

export const recoverExpiredSignIn = createExpiredSignInRecovery({
  fetch: (input, init) => window.fetch(input, init),
  currentUrl: () => window.location.href,
  baseUrl: () => document.baseURI,
  goTo: (url) => window.location.assign(url),
  now: () => Date.now(),
  storage: {
    getItem: (key) => window.sessionStorage.getItem(key),
    setItem: (key, value) => window.sessionStorage.setItem(key, value),
  },
});

export function removeSignInParamFromAddress(): void {
  const { href } = window.location;
  const cleaned = withoutSignInParam(href);
  if (cleaned !== href) window.history.replaceState(null, '', cleaned);
}
