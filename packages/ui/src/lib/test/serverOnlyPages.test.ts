import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { SERVER_ONLY_PAGES } from '../serverOnlyPages.ts';

const isServerOnly = (page: string) =>
  SERVER_ONLY_PAGES.some((pattern) => pattern.test(page));

describe('SERVER_ONLY_PAGES', () => {
  it('lets a sign-in load reach the login proxy', () => {
    assert.equal(isServerOnly('/devices/2?tab=battery&sign-in=1'), true);
  });

  it('lets Cloudflare finish a sign-in', () => {
    assert.equal(isServerOnly('/cdn-cgi/access/authorized?nonce=a'), true);
  });

  it('keeps ordinary pages available from the cache', () => {
    assert.equal(isServerOnly('/devices/2?tab=battery'), false);
  });
});
