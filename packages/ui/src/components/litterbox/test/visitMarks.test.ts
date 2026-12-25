import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { visitMarks } from '../visitMarks.ts';

const kindsOf = (visit: Parameters<typeof visitMarks>[0]) =>
  visitMarks(visit).map(({ kind }) => kind);

describe('visitMarks', () => {
  it('tells a very small pee from a visit that left nothing', () => {
    assert.deepEqual(kindsOf({ type: 'urination', straining: true }), [
      'small',
    ]);
    assert.deepEqual(kindsOf({ type: 'no_elimination' }), ['nothing']);
  });

  it('rings a poop that left next to nothing', () => {
    assert.deepEqual(visitMarks({ type: 'defecation', straining: true }), [
      { kind: 'poop', isRinged: true },
    ]);
  });

  it('draws a visit for both as two marks', () => {
    assert.deepEqual(kindsOf({ type: 'both' }), ['pee', 'poop']);
  });
});
