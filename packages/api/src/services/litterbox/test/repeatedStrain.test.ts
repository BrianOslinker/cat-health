import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { repeatedStrain } from '../repeatedStrain.ts';

const START = Date.parse('2026-12-01T00:00:00Z');

/** A squat of 20 s that left 3 g, unless told otherwise. */
const visit = (
  hours: number,
  overrides: { still_s?: number; elimination_weight?: number } = {},
) => ({
  timestamp: new Date(START + hours * 3_600_000).toISOString(),
  still_s: 20,
  elimination_weight: 3,
  ...overrides,
});

describe('repeatedStrain', () => {
  it('names nothing after one', () => {
    assert.deepEqual(repeatedStrain([visit(0)]), []);
  });

  it('names the later one of two within 48 hours', () => {
    const later = visit(48);
    assert.deepEqual(repeatedStrain([visit(0), later]), [later.timestamp]);
  });

  it('leaves two further apart alone', () => {
    assert.deepEqual(repeatedStrain([visit(0), visit(48.1)]), []);
  });

  it('counts a squat that left nothing', () => {
    const later = visit(5, { elimination_weight: 0 });
    assert.deepEqual(repeatedStrain([visit(0), later]), [later.timestamp]);
  });

  it('looks past an ordinary visit between the two', () => {
    const later = visit(9);
    assert.deepEqual(
      repeatedStrain([visit(0), visit(4, { elimination_weight: 60 }), later]),
      [later.timestamp],
    );
  });

  for (const [what, overrides] of [
    ['a squat of 10 s', { still_s: 10 }],
    ['15 g left', { elimination_weight: 15 }],
    ['no squat', { still_s: undefined }],
    ['an unknown weight', { elimination_weight: undefined }],
  ] as const) {
    it(`does not count ${what}`, () => {
      assert.deepEqual(repeatedStrain([visit(0), visit(5, overrides)]), []);
    });
  }
});
