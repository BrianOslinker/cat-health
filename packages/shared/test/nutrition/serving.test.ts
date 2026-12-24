import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  hasCalories,
  isCompleteFood,
  mainFoodOf,
  servingGrams,
} from '../../src/nutrition/serving.ts';

const kibble = { id: 1, food_type: 'complete_dry' } as const;
const pouch = { id: 2, food_type: 'complete_wet' } as const;
const treat = { id: 3, food_type: 'treat' } as const;

describe('servingGrams', () => {
  it('turns a kcal band into whole grams of a food', () => {
    assert.deepEqual(
      servingGrams({ target: 193, lower: 183, upper: 203 }, 374.4),
      { target: 52, lower: 49, upper: 54 },
    );
  });

  it('asks for more of a food with fewer calories', () => {
    assert.equal(
      servingGrams({ target: 193, lower: 183, upper: 203 }, 80).target,
      241,
    );
  });
});

describe('hasCalories', () => {
  it('takes none and zero as not saved', () => {
    const saved = [null, 0, 374].map((calories_per_100g) =>
      hasCalories({ calories_per_100g }),
    );
    assert.deepEqual(saved, [false, false, true]);
  });
});

describe('mainFoodOf', () => {
  it('uses the only complete food without a choice', () => {
    assert.equal(mainFoodOf([treat, kibble], null), kibble);
  });

  it('does not guess between several complete foods', () => {
    assert.equal(mainFoodOf([kibble, pouch], null), null);
  });

  it('uses the chosen food', () => {
    assert.equal(mainFoodOf([kibble, pouch], 2), pouch);
  });

  it('falls back when the chosen food was deleted', () => {
    assert.equal(mainFoodOf([kibble], 9), kibble);
  });

  it('never uses a treat, even a chosen one', () => {
    assert.equal(mainFoodOf([treat], 3), null);
  });
});

describe('isCompleteFood', () => {
  it('leaves out what cannot be a whole diet', () => {
    const types = [
      'complete_wet',
      'complete_dry',
      'complementary_wet',
      'complementary_dry',
      'treat',
      'drink',
    ] as const;
    assert.deepEqual(
      types.filter((food_type) => isCompleteFood({ food_type })),
      ['complete_wet', 'complete_dry'],
    );
  });
});
