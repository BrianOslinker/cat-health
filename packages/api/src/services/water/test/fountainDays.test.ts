import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { summarizeFountain } from '../fountainDays.ts';

const WEEK = {
  '2026-06-01': 70,
  '2026-06-02': 71,
  '2026-06-03': 72,
  '2026-06-04': 80,
  '2026-06-05': 90,
  '2026-06-06': 91,
  '2026-06-07': 92,
};

describe('summarizeFountain', () => {
  it('gives yesterday beside the middle of the days before it', () => {
    assert.deepEqual(
      summarizeFountain({ ...WEEK, '2026-06-08': 300 }, '2026-06-09'),
      { hasReadings: true, yesterdayMl: 300, usualMl: 80 },
    );
  });

  it('has no usual day until a week has been seen', () => {
    const summary = summarizeFountain({ '2026-06-08': 75 }, '2026-06-09');
    assert.equal(summary.yesterdayMl, 75);
    assert.equal(summary.usualMl, null);
  });

  it('does not stand another day in for a missing yesterday', () => {
    assert.equal(summarizeFountain(WEEK, '2026-06-09').yesterdayMl, null);
  });

  it('knows when no figure ever arrived', () => {
    assert.equal(summarizeFountain({}, '2026-06-09').hasReadings, false);
  });
});
