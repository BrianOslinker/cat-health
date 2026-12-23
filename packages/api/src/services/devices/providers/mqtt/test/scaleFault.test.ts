import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { ScaleFaultWatch } from '../scaleFault.ts';

/** What the watch says after check-ins of [checks, timeouts, mask]. */
const after = (...heard: [number | null, number | null, number | null][]) => {
  const watch = new ScaleFaultWatch();
  for (const [checks, timeouts, missing_cells_mask] of heard) {
    watch.hear({ checks, timeouts, missing_cells_mask });
  }
  return watch.fault();
};

describe('ScaleFaultWatch', () => {
  it('names the sensors that keep missing readings', () => {
    assert.deepEqual(after([1000, 0, 0], [2250, 1250, 0b1010]), {
      sensors: [2, 4],
    });
  });

  it('knows no sensor when all answered but the total made no sense', () => {
    assert.deepEqual(after([1000, 0, 0], [2250, 1250, 0]), { sensors: [] });
  });

  it('says nothing of an old miss, whose sensor the box goes on naming', () => {
    assert.equal(after([1000, 400, 0b0010], [2250, 400, 0b0010]), null);
  });

  it('says nothing of a rare miss', () => {
    assert.equal(after([1000, 0, 0], [2250, 1, 0b0001]), null);
  });

  it('says nothing of a few misses over days out of touch', () => {
    assert.equal(after([1000, 0, 0], [91_000, 12, 0b0010]), null);
  });

  it('cannot tell from one check-in', () => {
    assert.equal(after([2250, 1250, 0b0001]), null);
  });

  it('stands through a check-in that follows at once', () => {
    assert.deepEqual(
      after([1000, 0, 0], [2250, 1250, 0b0001], [2251, 1250, 0b0001]),
      { sensors: [1] },
    );
  });

  it('is over once an hour goes by without misses', () => {
    assert.equal(
      after([1000, 0, 0], [2250, 1250, 0b0001], [3500, 1250, 0b0001]),
      null,
    );
  });

  it('counts from zero after the box restarts its totals', () => {
    assert.deepEqual(after([5000, 0, 0], [600, 600, 0b0100]), { sensors: [3] });
  });

  it('is unmoved by a check-in without the totals', () => {
    assert.deepEqual(
      after([1000, 0, 0], [2250, 1250, 0b0001], [null, null, null]),
      { sensors: [1] },
    );
  });
});
