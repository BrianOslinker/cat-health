import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { formatDuration } from '../formatDuration';

describe('formatDuration', () => {
  it('shows minutes and seconds', () => {
    assert.equal(formatDuration(167, 'en'), '2m 47s');
  });

  it('shows seconds alone under a minute', () => {
    assert.equal(formatDuration(55, 'en'), '55s');
  });

  it('rounds up into the next minute rather than showing 60s', () => {
    assert.match(formatDuration(119.7, 'en'), /^2m( 0s)?$/);
  });
});
