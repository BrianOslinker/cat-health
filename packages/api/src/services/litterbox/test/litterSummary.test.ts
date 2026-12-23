import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { subHours } from 'date-fns';

import { longPeeGapHours } from '../litterSummary.ts';

const NOW = new Date('2026-06-30T12:00:00Z');

/** Pees this many hours before now. */
function peesAgo(...hours: number[]): Date[] {
  return hours.map((ago) => subHours(NOW, ago));
}

describe('longPeeGapHours', () => {
  it('says nothing of a gap under two days', () => {
    assert.equal(longPeeGapHours(peesAgo(60, 50, 47), NOW, []), null);
  });

  it('gives a gap of two days in a cat that goes daily', () => {
    assert.equal(longPeeGapHours(peesAgo(96, 72, 48), NOW, []), 48);
  });

  it('waits for the longest gap a cat had lately', () => {
    assert.equal(longPeeGapHours(peesAgo(130, 70, 59), NOW, []), null);
    assert.equal(longPeeGapHours(peesAgo(130, 70, 61), NOW, []), 61);
  });

  it('never waits past three days, whatever the gaps before', () => {
    assert.equal(longPeeGapHours(peesAgo(300, 73), NOW, []), 73);
  });

  it('forgets a long gap after four weeks', () => {
    const daily = Array.from({ length: 27 }, (_, day) => 24 * (28 - day) + 26);
    const pees = peesAgo(24 * 29 + 26 + 65, 24 * 29 + 26, ...daily, 50);
    assert.equal(longPeeGapHours(pees, NOW, []), 50);
  });

  it('does not count time she was away', () => {
    const away = [{ start: subHours(NOW, 60), end: subHours(NOW, 20) }];
    assert.equal(longPeeGapHours(peesAgo(80), NOW, away), null);
  });

  it('has no gap to give without a pee to count from', () => {
    assert.equal(longPeeGapHours([], NOW, []), null);
  });
});
