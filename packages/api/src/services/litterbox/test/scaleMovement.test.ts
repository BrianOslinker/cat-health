import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { heldNoCat, unsteadySince } from '../scaleMovement.ts';

const CATS = [4000, 6000];
const at10Hz = (weightsG: number[], catWeightsG = CATS) =>
  heldNoCat({ weightsG, sampleRateHz: 10, catWeightsG });
const hold = (grams: number, samples: number) =>
  Array<number>(samples).fill(grams);

describe('heldNoCat', () => {
  it('is true of a level that shifted by less than a cat', () => {
    assert.equal(at10Hz([0, ...hold(1300, 80), 0]), true);
  });

  it('is true of a level that fell', () => {
    assert.equal(at10Hz([0, ...hold(-1300, 80), 0]), true);
  });

  it('is true of a knock that no second of readings holds', () => {
    assert.equal(at10Hz([0, ...hold(5000, 5), ...hold(0, 40)]), true);
  });

  it('is false once a cat could have stood there for a second', () => {
    assert.equal(at10Hz([0, ...hold(4000, 10), 0]), false);
  });

  it('is false of a short trace that weighs like a cat throughout', () => {
    assert.equal(at10Hz(hold(4000, 4)), false);
  });

  it('cannot be said while no cat has a weight', () => {
    assert.equal(at10Hz(hold(1300, 80), []), false);
  });
});

describe('unsteadySince', () => {
  const MINUTE = 60_000;
  const START = Date.parse('2026-03-01T01:00:00.000Z');
  const every = (minutes: number, count: number) =>
    Array.from(
      { length: count },
      (_, i) => new Date(START + i * minutes * MINUTE),
    );

  it('is the start of ten movements within an hour', () => {
    assert.deepEqual(unsteadySince(every(5, 10)), new Date(START));
  });

  it('is null for nine', () => {
    assert.equal(unsteadySince(every(5, 9)), null);
  });

  it('is null for ten spread over more than an hour', () => {
    assert.equal(unsteadySince(every(10, 10)), null);
  });

  it('finds a burst that follows a stray movement', () => {
    const stray = new Date(START - 180 * MINUTE);
    assert.deepEqual(unsteadySince([stray, ...every(1, 12)]), new Date(START));
  });
});
