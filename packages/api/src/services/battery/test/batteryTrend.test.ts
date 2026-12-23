import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { daysLeft, thinned, type BatteryReading } from '../batteryTrend.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** One reading an hour, the level given by the hour. */
const hourly = (hours: number, percentAt: (hour: number) => number) =>
  Array.from(
    { length: hours + 1 },
    (_, hour): BatteryReading => ({
      at: hour * HOUR,
      volts: 4,
      percent: percentAt(hour),
    }),
  );

describe('daysLeft', () => {
  it('follows a steady drain down to empty', () => {
    // 2 % a day for 10 days leaves 70 %, which lasts 35 days.
    const left = daysLeft(hourly(240, (hour) => 90 - hour / 12));
    assert.equal(Math.round(left ?? 0), 35);
  });

  it('is not thrown by the gauge wobbling', () => {
    const left = daysLeft(
      hourly(240, (hour) => 90 - hour / 12 + (hour % 2 ? 0.5 : -0.5)),
    );
    assert.ok(left !== null && Math.abs(left - 35) < 3, String(left));
  });

  it('counts only from the last charge', () => {
    // 10 % a day before the charge, 2 % a day after it.
    const left = daysLeft(
      hourly(360, (hour) =>
        hour < 120 ? 80 - hour / 2.4 : 100 - (hour - 120) / 12,
      ),
    );
    assert.equal(Math.round(left ?? 0), 40);
  });

  it('says nothing too soon, on a flat line, or while charging', () => {
    assert.equal(daysLeft([]), null);
    assert.equal(daysLeft(hourly(48, (hour) => 90 - hour / 4)), null);
    assert.equal(daysLeft(hourly(240, () => 81)), null);
    assert.equal(daysLeft(hourly(240, (hour) => 40 + hour / 6)), null);
  });
});

describe('thinned', () => {
  it('leaves a short history alone', () => {
    const readings = hourly(48, (hour) => 90 - hour);
    assert.deepEqual(thinned(readings, 7 * DAY), readings);
  });

  it('averages a long one, keeping its order and its gaps', () => {
    const readings = hourly(24 * 90, (hour) => 100 - hour / 30).filter(
      ({ at }) => at < 30 * DAY || at > 40 * DAY,
    );
    const points = thinned(readings, 90 * DAY);

    assert.ok(points.length <= 401);
    assert.ok(points.every(({ at }, i) => i === 0 || at > points[i - 1].at));
    assert.ok(points.every(({ at }) => at < 30 * DAY || at > 40 * DAY));
  });

  it('averages around readings with no percentage', () => {
    const readings = hourly(24 * 90, () => 50).map((reading, i) =>
      i % 2 ? reading : { ...reading, percent: null },
    );
    const levels = thinned(readings, 90 * DAY).map(({ percent }) => percent);

    // Only a group at the very edge can hold nothing but an empty reading.
    assert.ok(levels.filter((level) => level === null).length <= 2);
    assert.ok(levels.every((level) => level === null || level === 50));
  });
});
