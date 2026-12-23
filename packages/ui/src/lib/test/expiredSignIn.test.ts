import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  createExpiredSignInRecovery,
  withoutSignInParam,
} from '../expiredSignIn.ts';

/** What `redirect: 'manual'` yields in a browser; Node cannot construct one. */
const LOGIN_REDIRECT = { type: 'opaqueredirect', status: 0 } as Response;

function setup(answer: () => Promise<Response>, url = 'https://pets.test/') {
  const visited: string[] = [];
  const probes: { url: string; redirect?: string }[] = [];
  const saved = new Map<string, string>();
  const clock = { now: 1_000_000 };
  const env = {
    fetch: (input: RequestInfo | URL, init?: RequestInit) => {
      probes.push({ url: String(input), redirect: init?.redirect });
      return answer();
    },
    currentUrl: () => url,
    baseUrl: () => 'https://pets.test/',
    goTo: (target: string) => void visited.push(target),
    now: () => clock.now,
    storage: {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => void saved.set(key, value),
    },
  };
  return {
    visited,
    probes,
    clock,
    recover: createExpiredSignInRecovery(env),
    reloadPage: () => createExpiredSignInRecovery(env),
  };
}

describe('createExpiredSignInRecovery', () => {
  it('reloads the current page from the server when a login proxy redirects', async () => {
    const page = setup(
      async () => LOGIN_REDIRECT,
      'https://pets.test/devices/2?tab=battery#top',
    );
    await page.recover();
    assert.deepEqual(page.visited, [
      'https://pets.test/devices/2?tab=battery&sign-in=1#top',
    ]);
  });

  it('asks without following the redirect, which the browser would block', async () => {
    const page = setup(async () => LOGIN_REDIRECT);
    await page.recover();
    assert.deepEqual(page.probes, [
      { url: 'https://pets.test/api/healthcheck', redirect: 'manual' },
    ]);
  });

  it('stays put when the server answers', async () => {
    const page = setup(async () => new Response('{}', { status: 200 }));
    await page.recover();
    assert.equal(page.probes.length, 1);
    assert.deepEqual(page.visited, []);
  });

  it('stays put when the network is down', async () => {
    const page = setup(async () => {
      throw new TypeError('Failed to fetch');
    });
    await page.recover();
    assert.equal(page.probes.length, 1);
    assert.deepEqual(page.visited, []);
  });

  it('leaves once when many requests fail together', async () => {
    const page = setup(async () => LOGIN_REDIRECT);
    await Promise.all([page.recover(), page.recover(), page.recover()]);
    assert.equal(page.visited.length, 1);
  });

  it('does not loop when signing in did not help', async () => {
    const page = setup(async () => LOGIN_REDIRECT);
    await page.recover();
    page.clock.now += 5_000;
    await page.reloadPage()();
    assert.equal(page.visited.length, 1);
  });

  it('leaves again when a later sign-in expires', async () => {
    const page = setup(async () => LOGIN_REDIRECT);
    await page.recover();
    page.clock.now += 24 * 60 * 60 * 1000;
    await page.reloadPage()();
    assert.equal(page.visited.length, 2);
  });
});

describe('withoutSignInParam', () => {
  it('drops only the marker', () => {
    assert.equal(
      withoutSignInParam(
        'https://pets.test/devices/2?tab=battery&sign-in=1#top',
      ),
      'https://pets.test/devices/2?tab=battery#top',
    );
  });
});
