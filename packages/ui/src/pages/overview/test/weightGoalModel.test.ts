import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  barPosition,
  goalDistance,
  isFastLoss,
  trendTone,
  weightTicks,
} from '../weightGoalModel.ts';
import { boxesOf } from '../components/weighInModel.ts';

describe('goalDistance', () => {
  it('is the difference between the two weights as they are shown', () => {
    assert.deepEqual(goalDistance(7184, 6496, false), {
      kind: 'above',
      grams: 680,
    });
    assert.deepEqual(goalDistance(6300, 6500, false), {
      kind: 'below',
      grams: 200,
    });
  });

  it('sets apart a weight more than 5 % below the goal', () => {
    assert.equal(goalDistance(6170, 6500, false).kind, 'well_below');
    assert.equal(goalDistance(6180, 6500, false).kind, 'below');
  });

  it('is at the goal when the server says so', () => {
    assert.deepEqual(goalDistance(6640, 6500, true), { kind: 'at_goal' });
  });
});

describe('barPosition', () => {
  it('puts the goal in the middle and 15 % either way at the ends', () => {
    assert.equal(barPosition(6000, 6000), 50);
    assert.equal(barPosition(6900, 6000), 100);
    assert.equal(barPosition(5100, 6000), 0);
  });

  it('stops at the end for a weight further away', () => {
    assert.equal(barPosition(9000, 6000), 100);
    assert.equal(barPosition(100, 6000), 0);
  });
});

describe('the colour of a trend', () => {
  it('follows the goal', () => {
    const above = { kind: 'above', grams: 100 } as const;
    const below = { kind: 'below', grams: 100 } as const;
    assert.equal(trendTone('gaining', above, false), 'bad');
    assert.equal(trendTone('losing', above, false), 'good');
    assert.equal(trendTone('gaining', below, false), 'good');
    assert.equal(trendTone('losing', below, false), 'bad');
    assert.equal(trendTone('gaining', { kind: 'at_goal' }, false), 'neutral');
    assert.equal(trendTone('stable', above, false), 'neutral');
  });

  it('never welcomes a fast loss', () => {
    const above = { kind: 'above', grams: 100 } as const;
    assert.equal(trendTone('losing', above, true), 'bad');
    assert.equal(trendTone('losing', { kind: 'at_goal' }, true), 'bad');
    assert.equal(isFastLoss(7, 14), true);
    assert.equal(isFastLoss(3, 14), false);
    assert.equal(isFastLoss(1.5, 0), false);
  });

  it('keeps a loss worth watching when there is no goal', () => {
    assert.equal(trendTone('losing', null, false), 'bad');
    assert.equal(trendTone('gaining', null, false), 'good');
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
