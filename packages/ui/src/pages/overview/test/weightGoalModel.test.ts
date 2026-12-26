import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  barPosition,
  dailyMedians,
  goalDistance,
  isFastLoss,
  trendTone,
  weightTicks,
  weightTrend,
} from '../weightGoalModel.ts';
import { boxesOf } from '../components/weighInModel.ts';

describe('goalDistance', () => {
  it('is the difference between the two weights as they are shown', () => {
    assert.deepEqual(goalDistance(7184, 6496, false), {
      atGoal: false,
      side: 'above',
      grams: 680,
    });
    assert.deepEqual(goalDistance(6300, 6500, false), {
      atGoal: false,
      side: 'below',
      grams: 200,
    });
  });

  it('keeps the difference of a weight that counts as at the goal', () => {
    assert.deepEqual(goalDistance(6640, 6500, true), {
      atGoal: true,
      side: 'above',
      grams: 140,
    });
  });

  it('is on neither side when both show the same', () => {
    assert.equal(goalDistance(6503, 6500, true).side, null);
  });
});

describe('barPosition', () => {
  it('puts the goal in the middle and 15 % either way at the ends', () => {
    assert.deepEqual(barPosition(6000, 6000), { position: 50, past: false });
    assert.deepEqual(barPosition(6900, 6000), { position: 100, past: false });
    assert.deepEqual(barPosition(5100, 6000), { position: 0, past: false });
  });

  it('stops at the end for a weight further away, and says so', () => {
    assert.deepEqual(barPosition(9000, 6000), { position: 100, past: true });
    assert.deepEqual(barPosition(100, 6000), { position: 0, past: true });
  });
});

describe('the colour of a trend', () => {
  const above = goalDistance(6600, 6000, false);
  const below = goalDistance(5400, 6000, false);
  const atGoal = goalDistance(6050, 6000, true);

  it('follows the goal', () => {
    assert.equal(trendTone('gaining', above, false), 'bad');
    assert.equal(trendTone('losing', above, false), 'good');
    assert.equal(trendTone('gaining', below, false), 'good');
    assert.equal(trendTone('losing', below, false), 'bad');
  });

  it('is plain when steady, at the goal, or without one', () => {
    assert.equal(trendTone('stable', above, false), 'neutral');
    assert.equal(trendTone('gaining', atGoal, false), 'neutral');
    assert.equal(trendTone('gaining', null, false), 'neutral');
    assert.equal(trendTone('losing', null, false), 'neutral');
  });

  it('never welcomes a fast loss', () => {
    assert.equal(trendTone('losing', above, true), 'bad');
    assert.equal(trendTone('losing', null, true), 'bad');
    assert.equal(isFastLoss(7, 14), true);
    assert.equal(isFastLoss(3, 14), false);
    assert.equal(isFastLoss(1.5, 0), false);
  });
});

describe('the weights ruling the chart', () => {
  it('are round and hold every value', () => {
    assert.deepEqual(weightTicks([7180, 7240, 6500]), [6000, 6500, 7000, 7500]);
    assert.deepEqual(weightTicks([5200]), [5100, 5200, 5300]);
  });
});

describe('the boxes of some weigh-ins', () => {
  it('keep their colour when another box is not in view', () => {
    const weighIn = {
      date: '2026-05-04',
      timestamp: '2026-05-04T08:00:00.000Z',
      weight_g: 5000,
      device_id: 7,
      device_name: 'Hall box',
    };
    assert.equal(boxesOf([weighIn], [3, 7])[0].tone, 1);
  });
});

describe('dailyMedians', () => {
  it('gives each day its middle weight and its last time', () => {
    const at = (date: string, hour: string, weight: number) => ({
      date,
      weight,
      timestamp: `${date}T${hour}:00:00.000Z`,
      tracked: true,
    });
    assert.deepEqual(
      dailyMedians([
        at('2026-06-01', '06', 5000),
        at('2026-06-01', '12', 5600),
        at('2026-06-01', '18', 5100),
        at('2026-06-02', '06', 5000),
        at('2026-06-02', '12', 5200),
      ]),
      [
        {
          date: '2026-06-01',
          grams: 5100,
          timestamp: '2026-06-01T18:00:00.000Z',
        },
        {
          date: '2026-06-02',
          grams: 5100,
          timestamp: '2026-06-02T12:00:00.000Z',
        },
      ],
    );
  });
});

describe('weightTrend', () => {
  /** One weighed day per entry, `null` for a day without a weigh-in. */
  const daysOf = (...grams: (number | null)[]) =>
    grams.flatMap((weight, index) => {
      const date = `2026-06-${String(index + 1).padStart(2, '0')}`;
      return weight === null
        ? []
        : [{ date, grams: weight, timestamp: `${date}T12:00:00.000Z` }];
    });

  it('is not moved by one odd day at either end', () => {
    const days = daysOf(
      5300,
      5000,
      5000,
      5000,
      5000,
      5000,
      5000,
      5000,
      5000,
      5200,
    );
    assert.equal(weightTrend(days)?.direction, 'stable');
  });

  it('is steady when two scales that differ by 0.5 % take turns', () => {
    const days = daysOf(
      5000,
      5000,
      5000,
      5000,
      5025,
      5025,
      5025,
      5025,
      5025,
      5025,
    );
    assert.equal(weightTrend(days)?.direction, 'stable');
  });

  it('calls it a change from 1 %', () => {
    const of = (last: number) =>
      daysOf(5000, 5000, 5000, 5000, 5000, 5000, 5000, last, last, last);
    assert.equal(weightTrend(of(5050))?.direction, 'gaining');
    assert.equal(weightTrend(of(4950))?.direction, 'losing');
    assert.equal(weightTrend(of(5045))?.direction, 'stable');
  });

  it('follows a change that lasts several days', () => {
    const rising = daysOf(
      5000,
      5000,
      5000,
      5000,
      5050,
      5050,
      5050,
      5100,
      5100,
      5100,
    );
    assert.deepEqual(weightTrend(rising), {
      direction: 'gaining',
      changePercent: 2,
      spanDays: 7,
    });
    const falling = daysOf(
      5000,
      5000,
      5000,
      5000,
      4950,
      4950,
      4950,
      4900,
      4900,
      4900,
    );
    assert.equal(weightTrend(falling)?.direction, 'losing');
  });

  it('says nothing from fewer than six weighed days', () => {
    const days = daysOf(
      5000,
      5000,
      null,
      null,
      5000,
      null,
      null,
      null,
      5500,
      5500,
    );
    assert.equal(weightTrend(days), null);
  });

  it('says nothing when the two ends are less than a week apart', () => {
    const days = daysOf(5000, 5000, 5000, 5500, 5500, 5500);
    assert.equal(weightTrend(days), null);
  });
});
