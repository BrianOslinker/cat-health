import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { createTimePath } from '../timePath.ts';

const FRAME = { from: 0, to: 100, min: 0, max: 10, width: 100, height: 10 };

describe('createTimePath', () => {
  it('places points by their time, not their order', () => {
    const path = createTimePath(
      [
        { at: 0, value: 10 },
        { at: 10, value: 5 },
        { at: 40, value: 0 },
      ],
      FRAME,
      50,
    );
    assert.equal(path, 'M 0.00 0.00 L 0.00 0.00 L 10.00 5.00 L 40.00 10.00');
  });

  it('breaks where readings are missing, and keeps a lone one as a dot', () => {
    const path = createTimePath(
      [
        { at: 0, value: 5 },
        { at: 90, value: 5 },
      ],
      FRAME,
      50,
    );
    assert.equal(path, 'M 0.00 5.00 L 0.00 5.00 M 90.00 5.00 L 90.00 5.00');
  });

  it('keeps a value off the scale at its edge', () => {
    assert.equal(
      createTimePath([{ at: 50, value: 12 }], FRAME, 50),
      'M 50.00 0.00 L 50.00 0.00',
    );
  });
});
