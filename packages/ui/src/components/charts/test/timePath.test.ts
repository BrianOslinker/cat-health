import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { createTimeArea, createTimePath } from '../timePath.ts';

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
    assert.match(path, /^M 0 0 C .* 10 5 C .* 40 10$/);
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
    assert.equal(path, 'M 0 5 L 0 5 M 90 5 L 90 5');
  });

  it('keeps a value off the scale at its edge', () => {
    assert.equal(
      createTimePath([{ at: 50, value: 12 }], FRAME, 50),
      'M 50 0 L 50 0',
    );
  });
});

describe('createTimeArea', () => {
  it('fills no stretch without readings', () => {
    const area = createTimeArea(
      [
        { at: 0, value: 5 },
        { at: 10, value: 5 },
        { at: 80, value: 5 },
        { at: 90, value: 5 },
      ],
      FRAME,
      50,
    );
    assert.match(area, /L 10 10 L 0 10 Z M 80 5 .* L 90 10 L 80 10 Z$/);
  });

  it('fills nothing under a lone reading', () => {
    assert.equal(createTimeArea([{ at: 50, value: 5 }], FRAME, 50), '');
  });
});
