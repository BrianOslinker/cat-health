import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { wakesIn, type WakeReading } from '../wakeTotals.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** One reading an hour: a visit every 6 hours, a minute awake each time. */
const hourly = (hours: number): WakeReading[] =>
  Array.from({ length: hours + 1 }, (_, hour) => ({
    at: hour * HOUR,
    visit_wakes: Math.floor(hour / 6),
    false_wakes: 0,
    awake_s: 60 * Math.floor(hour / 6),
  }));

describe('wakesIn', () => {
  it('counts the last day, and an average day', () => {
    // Four a day for two days, then four more on the last.
    const readings = hourly(72).map((reading) => ({
      ...reading,
      visit_wakes:
        reading.visit_wakes! + Math.max(0, Math.floor(reading.at / HOUR) - 68),
    }));
    const { lastDay, perDay } = wakesIn(readings, 72 * HOUR);

    assert.deepEqual(lastDay, { visitWakes: 8, falseWakes: 0, awakeS: 240 });
    assert.equal(perDay?.visitWakes?.toFixed(2), '5.33');
    assert.equal(perDay?.awakeS, 240);
  });

  it('carries on when the totals start again', () => {
    const readings = hourly(48).map((reading) =>
      reading.at < 30 * HOUR
        ? reading
        : { ...reading, visit_wakes: reading.visit_wakes! - 5 },
    );
    // The visit at hour 30 is the one the restart hides.
    assert.equal(wakesIn(readings, 48 * HOUR).lastDay?.visitWakes, 3);
  });

  it('says nothing of a day it has not seen', () => {
    const none = { lastDay: null, perDay: null };
    assert.deepEqual(wakesIn([], DAY), none);
    assert.deepEqual(wakesIn(hourly(20), 20 * HOUR), none);
    // Silent since: the last day was not seen, an average one was.
    const silent = wakesIn(hourly(72), 5 * DAY);
    assert.equal(silent.lastDay, null);
    assert.equal(silent.perDay?.visitWakes, 4);
  });

  it('leaves out what a box does not count', () => {
    const readings = hourly(48).map((reading) => ({
      ...reading,
      false_wakes: null,
    }));
    assert.equal(wakesIn(readings, 48 * HOUR).lastDay?.falseWakes, null);
    assert.equal(wakesIn(readings, 48 * HOUR).lastDay?.visitWakes, 4);
  });
});
