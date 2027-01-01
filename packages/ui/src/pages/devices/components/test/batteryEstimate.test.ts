import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { batteryEstimate } from '../batteryEstimate.ts';

const DAY = 86_400_000;
const FROM = Date.parse('2026-12-01T00:00:00.000Z');
const NOW = FROM + 20 * DAY;
const history = {
  from: new Date(FROM).toISOString(),
  to: new Date(NOW).toISOString(),
  latest: {
    at: new Date(NOW).toISOString(),
    volts: 3.9,
    percent: 60,
    chipTempC: null,
  },
  daysLeft: 10,
  reservePercent: 10,
};

describe('batteryEstimate', () => {
  it('runs from the last reading to the day it needs charging', () => {
    assert.deepEqual(batteryEstimate(history), [
      { at: NOW, value: 60 },
      { at: NOW + 10 * DAY, value: 10 },
    ]);
  });

  it('stops part way when that day is far off', () => {
    assert.deepEqual(batteryEstimate({ ...history, daysLeft: 40 }), [
      { at: NOW, value: 60 },
      { at: NOW + 20 * DAY, value: 35 },
    ]);
  });

  it('does not climb when the level is already below the reserve', () => {
    const latest = { ...history.latest, percent: 7 };
    assert.equal(batteryEstimate({ ...history, latest }), null);
  });

  it('promises nothing before there is a pace', () => {
    assert.equal(batteryEstimate({ ...history, daysLeft: null }), null);
  });
});
