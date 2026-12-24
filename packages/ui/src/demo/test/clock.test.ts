import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';

import { liveIn, startClockAt } from '../clock.ts';

const RealDate = Date;
const realOptions = Intl.DateTimeFormat.prototype.resolvedOptions;

describe('the demo clock', () => {
  after(() => {
    globalThis.Date = RealDate;
    Intl.DateTimeFormat.prototype.resolvedOptions = realOptions;
  });

  it('starts at the recording, and leaves a stated time alone', () => {
    const now = new Date('2026-12-23T19:40:00.000Z');
    startClockAt(now);
    assert.ok(Math.abs(Date.now() - now.getTime()) < 1000);
    assert.ok(Math.abs(new Date().getTime() - now.getTime()) < 1000);
    assert.equal(new Date(0).getTime(), 0);
    assert.ok(new Date() instanceof Date);
  });

  it("gives the recording's time zone as the reader's own", () => {
    liveIn('Pacific/Apia');
    const zoneOf = (timeZone?: string) =>
      new Intl.DateTimeFormat('en', { timeZone }).resolvedOptions().timeZone;
    assert.equal(zoneOf(), 'Pacific/Apia');
    assert.equal(zoneOf('Asia/Tokyo'), 'Asia/Tokyo');
  });
});
