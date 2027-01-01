import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { temperatureTicks } from '../temperatureTicks.ts';

describe('temperatureTicks', () => {
  it('spans the readings in round steps', () => {
    assert.deepEqual(temperatureTicks([16.2, 31.4]), [15, 25, 35]);
  });

  it('keeps a steady temperature from filling the chart', () => {
    assert.deepEqual(temperatureTicks([19, 19.4]), [15, 20, 25]);
  });

  it('has room below for a reading on a line, and for frost', () => {
    assert.deepEqual(temperatureTicks([-3, 20]), [-5, 10, 25]);
    assert.deepEqual(temperatureTicks([20]), [15, 20, 25]);
  });
});
