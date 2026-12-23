import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { dailyMedians, type WeighedDay } from '../weighedDays.ts';
import { isAtGoal, weightAlert } from '../weightStatus.ts';

/** One weighed day per value, a day apart from 1 June; null is a day nobody weighed her. */
function daily(...grams: (number | null)[]): WeighedDay[] {
  return grams.flatMap((value, index) => {
    if (value === null) return [];
    const date = `2026-06-${String(index + 1).padStart(2, '0')}`;
    return [{ date, grams: value, at: new Date(`${date}T10:00:00Z`) }];
  });
}

/** Ten steady days at 5 kg, then the values given. */
function afterSteady(...grams: (number | null)[]): WeighedDay[] {
  return daily(...new Array<number>(10).fill(5000), ...grams);
}

describe('dailyMedians', () => {
  it('takes the middle reading of each day, in the zone the day is read in', () => {
    const days = dailyMedians(
      [
        { at: new Date('2026-06-01T13:00:00Z'), grams: 4000 },
        { at: new Date('2026-06-01T15:00:00Z'), grams: 5000 },
        { at: new Date('2026-06-01T16:00:00Z'), grams: 5300 },
        { at: new Date('2026-06-01T20:00:00Z'), grams: 5100 },
      ],
      'Australia/Sydney',
    );

    assert.deepEqual(
      days.map(({ date, grams }) => ({ date, grams })),
      [
        { date: '2026-06-01', grams: 4000 },
        { date: '2026-06-02', grams: 5100 },
      ],
    );
    assert.equal(days[1].at.toISOString(), '2026-06-01T20:00:00.000Z');
  });
});

describe('weightAlert', () => {
  it('stays quiet while weight only wobbles', () => {
    const days = daily(
      5000,
      5040,
      4960,
      5010,
      4970,
      5030,
      4980,
      5020,
      4965,
      5035,
      4970,
      5000,
    );
    assert.equal(weightAlert(days, null), null);
  });

  it('warns once the last three days sit well below the week before', () => {
    assert.equal(weightAlert(afterSteady(4700), null), null);
    assert.deepEqual(weightAlert(afterSteady(4700, 4650, 4650), null), {
      since: '2026-06-10',
      lossG: 350,
      lossPercent: 7,
    });
  });

  it('does not let one odd reading raise a warning', () => {
    assert.equal(weightAlert(afterSteady(3500, 5000, 5000), null), null);
  });

  it('stays quiet when there are too few weighed days to compare', () => {
    assert.equal(weightAlert(daily(5000, 5000, 4500, 4500, 4500), null), null);
  });

  it('does not compare days that are too far apart to be one stretch', () => {
    const week = new Array<null>(7).fill(null);
    const days = afterSteady(
      null,
      null,
      null,
      4600,
      ...week,
      4600,
      ...week,
      4600,
    );
    assert.equal(weightAlert(days, null), null);
  });

  it('keeps the warning after the weight levels off', () => {
    const days = afterSteady(...new Array<number>(18).fill(4650));
    assert.equal(weightAlert(days, null)?.lossG, 350);
  });

  it('ends the warning once the weight has come back', () => {
    const days = afterSteady(4650, 4650, 4650, 4980, 4990, 4990);
    assert.equal(weightAlert(days, null), null);
  });

  describe('after it was dismissed', () => {
    it('does not bring the same drop back', () => {
      const days = afterSteady(4700, 4650, 4650, 4650, 4640, 4650);
      assert.equal(weightAlert(days, '2026-06-13'), null);
    });

    it('warns again when the weight falls further', () => {
      const days = afterSteady(4700, 4650, 4650, 4500, 4400, 4400);
      assert.notEqual(weightAlert(days, '2026-06-13'), null);
    });

    it('warns about a later drop from a regained weight', () => {
      const regained = new Array<number>(12).fill(5000);
      const days = afterSteady(4650, 4650, 4650, ...regained, 4660, 4660, 4660);
      assert.equal(weightAlert(days, '2026-06-13')?.since, '2026-06-25');
    });
  });
});

describe('isAtGoal', () => {
  it('holds within 100 g either side', () => {
    assert.equal(isAtGoal(daily(5100), 5000, '2026-06-01'), true);
    assert.equal(isAtGoal(daily(4900), 5000, '2026-06-01'), true);
    assert.equal(isAtGoal(daily(5110), 5000, '2026-06-01'), false);
  });

  it('once reached, holds until the weight is more than 150 g away', () => {
    assert.equal(isAtGoal(daily(5090, 5140), 5000, '2026-06-01'), true);
    assert.equal(isAtGoal(daily(5090, 5160), 5000, '2026-06-01'), false);
  });

  it('ignores days before the goal was set', () => {
    assert.equal(isAtGoal(daily(5000, 5140), 5000, '2026-06-02'), false);
  });

  it('judges a goal set after the last weigh-in by that weigh-in', () => {
    assert.equal(isAtGoal(daily(5000, 5050), 5000, '2026-06-05'), true);
  });
});
