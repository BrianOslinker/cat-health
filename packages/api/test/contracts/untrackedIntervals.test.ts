import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { bucketsToUntrackedIntervals } from '../../src/services/analytics/trendCoverage.ts';

const TZ = 'Europe/Bucharest';

describe('untracked day intervals', () => {
  it('merges consecutive days, from local midnight to local midnight', () => {
    assert.deepEqual(
      bucketsToUntrackedIntervals(
        new Set(['2026-06-01', '2026-06-02', '2026-06-05', '2026-06-06']),
        'day',
        TZ,
      ),
      [
        { start: '2026-05-31T21:00:00.000Z', end: '2026-06-02T21:00:00.000Z' },
        { start: '2026-06-04T21:00:00.000Z', end: '2026-06-06T21:00:00.000Z' },
      ],
    );
  });

  it('returns an empty list when every day is tracked', () => {
    assert.deepEqual(bucketsToUntrackedIntervals(new Set(), 'day', TZ), []);
  });
});
