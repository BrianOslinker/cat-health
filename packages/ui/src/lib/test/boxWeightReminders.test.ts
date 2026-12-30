import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { emptyBoxChange, litterOverFull } from '../boxWeightReminders.ts';

describe('the empty box against its stored weight', () => {
  it('is worth a word from 50 g, either way', () => {
    assert.equal(emptyBoxChange(1739, 1690, null), null);
    assert.equal(emptyBoxChange(1740, 1690, null), 50);
    assert.equal(emptyBoxChange(1640, 1690, null), -50);
  });

  it('is not mentioned without both weights', () => {
    assert.equal(emptyBoxChange(null, 1690, null), null);
    assert.equal(emptyBoxChange(1750, null, null), null);
    assert.equal(emptyBoxChange(1750, 0, null), null);
  });

  it('stays away once dismissed, until it changes again', () => {
    assert.equal(emptyBoxChange(1750, 1690, 1750), null);
    assert.equal(emptyBoxChange(1755, 1690, 1750), null);
    assert.equal(emptyBoxChange(1810, 1690, 1750), 120);
  });
});

describe('the litter against the full weight', () => {
  it('is worth a word from 300 g over', () => {
    assert.equal(litterOverFull(4290, 4000, null), null);
    assert.equal(litterOverFull(4300, 4000, null), 300);
    assert.equal(litterOverFull(2000, 4000, null), null);
  });

  it('is not mentioned while no full weight is set', () => {
    assert.equal(litterOverFull(4300, 0, null), null);
    assert.equal(litterOverFull(null, 4000, null), null);
  });

  it('stays away once dismissed, until there is clearly more', () => {
    assert.equal(litterOverFull(4320, 4000, 4300), null);
    assert.equal(litterOverFull(4600, 4000, 4300), 600);
  });
});
