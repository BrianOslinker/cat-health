import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { closeSquatLimits, isCloseSquat, longestSquat } from '../src/index.ts';

/** One squat after `beforeS` in the box, following three seconds of getting in. */
const periods = (beforeS: number, stillS: number, hz: number) => {
  const start = (3 + beforeS) * hz;
  return [
    { state: 'entering', start: 0, end: 3 * hz },
    { state: 'occupied', start: 3 * hz, end: start },
    { state: 'eliminating', start, end: start + stillS * hz },
  ];
};

describe('isCloseSquat', () => {
  it('counts both ends of the range', () => {
    const limits = closeSquatLimits({ longest_pee_s: 10 });
    assert.deepEqual(limits, { from: 7.5, to: 12.5, longBeforeS: 27 });
    assert.deepEqual(
      [7.4, 7.5, 12.5, 12.6].map((stillS) => isCloseSquat(stillS, limits)),
      [false, true, true, false],
    );
  });
});

describe('closeSquatLimits', () => {
  const own = { longest_pee_s: 12, close_call_s: 3, long_before_s: 40 };

  it("takes a cat's own values only with the time before", () => {
    assert.deepEqual(closeSquatLimits({ ...own, with_time_before: true }), {
      from: 9,
      to: 15,
      longBeforeS: 40,
    });
    assert.deepEqual(closeSquatLimits(own), {
      from: 9.5,
      to: 14.5,
      longBeforeS: 27,
    });
  });

  it('never starts below zero', () => {
    assert.equal(closeSquatLimits({ longest_pee_s: 2 }).from, 0);
  });
});

describe('longestSquat', () => {
  it('gives the time before in seconds, at any sample rate', () => {
    for (const hz of [10, 20]) {
      assert.deepEqual(longestSquat(periods(27.5, 9, hz), hz), {
        stillS: 9,
        beforeS: 27.5,
      });
    }
  });

  it('is null when the cat never held still', () => {
    assert.equal(longestSquat(periods(5, 9, 10).slice(0, 2), 10), null);
  });
});
