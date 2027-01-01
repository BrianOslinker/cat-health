import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  chargesIn,
  daysLeft,
  drainOf,
  gapFor,
  thinned,
  type BatteryReading,
} from '../batteryTrend.ts';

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
      chip_temp_c: null,
    }),
  );

/** The estimate at the last reading. */
const left = (readings: BatteryReading[]) =>
  daysLeft(readings, readings.at(-1)?.at ?? 0);

const near = (actual: number | null, expected: number, within: number) =>
  assert.ok(
    actual !== null && Math.abs(actual - expected) <= within,
    `${actual} is not within ${within} of ${expected}`,
  );

/** Drains at `slow` % a day for `days`, then at `fast` for `fastDays`. */
const speedingUp = (
  slow: number,
  days: number,
  fast: number,
  fastDays: number,
) =>
  hourly((days + fastDays) * 24, (hour) => {
    const day = hour / 24;
    return 90 - slow * Math.min(day, days) - fast * Math.max(day - days, 0);
  });

describe('daysLeft', () => {
  it('follows a steady drain down to the reserve, not to empty', () => {
    // 2 % a day for 10 days leaves 70 %: 30 days down to 10 %.
    near(left(hourly(240, (hour) => 90 - hour / 12)), 30, 0.5);
  });

  it('counts from now, not from the last reading', () => {
    const readings = hourly(240, (hour) => 90 - hour / 12);
    near(daysLeft(readings, 13 * DAY), 27, 0.5);
    assert.equal(daysLeft(readings, 100 * DAY), 0);
  });

  it('notices when the drain speeds up', () => {
    // What is left above the reserve, at the faster pace.
    near(left(speedingUp(0.5, 40, 5, 3)), 9, 1);
    near(left(speedingUp(0.5, 40, 5, 7)), 5, 1);
    near(left(speedingUp(1, 20, 10, 3)), 3, 1);
  });

  it('is not thrown by wobble, or by single wrong readings', () => {
    const steady = (hour: number) => 90 - hour / 12;
    near(
      left(hourly(240, (hour) => steady(hour) + (hour % 2 ? 0.5 : -0.5))),
      30,
      2,
    );
    for (const [wrongAt, wrong] of [
      [240, 30],
      [216, 20],
      [48, 99],
    ]) {
      near(
        left(hourly(240, (hour) => (hour === wrongAt ? wrong : steady(hour)))),
        30,
        1,
      );
    }
  });

  it('counts only from the last charge, once the battery has settled', () => {
    // 10 % a day before the charge; after it 5 % at once, then 1 % a day.
    const readings = hourly(24 * 15, (hour) => {
      if (hour < 120) return 80 - hour / 2.4;
      const since = hour - 120;
      return 100 - Math.min(since, 6) * (5 / 6) - since / 24;
    });
    near(left(readings), 75, 3);
  });

  it('says nothing from the first reading after a charge', () => {
    // 5 % a day down to 30 %, then full within the hour.
    for (let since = 1; since <= 24; since += 1) {
      const readings = hourly(288 + since, (hour) =>
        hour <= 288 ? 90 - (hour * 5) / 24 : 100 - ((hour - 288) * 5) / 24,
      );
      assert.equal(left(readings), null, `${since} h after`);
    }
  });

  it('says nothing too soon, on a flat line, or while charging', () => {
    assert.equal(left([]), null);
    assert.equal(left(hourly(48, (hour) => 90 - hour / 4)), null);
    assert.equal(left(hourly(240, () => 81)), null);
    assert.equal(left(hourly(240, (hour) => 40 + hour / 6)), null);
  });
});

describe('drainOf', () => {
  const drain = (readings: BatteryReading[]) => drainOf(readings);

  it('gives the pace the days left are counted with', () => {
    const found = drain(speedingUp(0.5, 40, 5, 7));
    near(found?.percentPerDay ?? null, 5, 0.5);
    assert.equal(found?.rough, false);
  });

  it('gives a rough pace after a day, long before there are days left', () => {
    const readings = hourly(72, (hour) => 84 - (hour * 1.4) / 24);
    const found = drain(readings);

    assert.equal(left(readings), null);
    near(found?.percentPerDay ?? null, 1.4, 0.1);
    assert.equal(found?.rough, true);
  });

  it('says nothing too soon, on a flat line, or while charging', () => {
    assert.equal(drain([]), null);
    assert.equal(drain(hourly(30, (hour) => 90 - hour / 4)), null);
    assert.equal(drain(hourly(240, () => 81)), null);
    // The gauge's own wobble is no drain.
    assert.equal(drain(hourly(240, (hour) => 81 - hour / 1000)), null);
    assert.equal(drain(hourly(240, (hour) => 40 + hour / 6)), null);
  });
});

describe('gapFor', () => {
  it('joins up a box that checks in twice a day', () => {
    assert.ok(gapFor(7 * DAY, 12 * 3600) > 24 * HOUR);
    assert.ok(gapFor(7 * DAY, 3600) < 4 * HOUR);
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

  it('averages the temperatures there are', () => {
    const readings = hourly(24 * 90, () => 50).map((reading, i) => ({
      ...reading,
      chip_temp_c: i < 24 * 45 ? null : 20 + (i % 2),
    }));
    const temperatures = thinned(readings, 90 * DAY).map(
      ({ chip_temp_c }) => chip_temp_c,
    );

    assert.equal(temperatures[0], null);
    const last = temperatures.at(-2) ?? 0;
    assert.ok(last > 20 && last < 21, `${last} is no average`);
  });
});

describe('chargesIn', () => {
  const drain = (hour: number) => 80 - hour / 24;

  it('marks a charge where the battery was at its fullest', () => {
    const charges = chargesIn(
      hourly(480, (hour) =>
        hour < 200 ? drain(hour) : drain(hour - 200) + 15,
      ),
    );
    assert.equal(charges.length, 1);
    near(charges[0] / HOUR, 200, 2);
  });

  it('gives the time of the fullest reading, though the level drops at once', () => {
    const levels = [80, 80, 80, 97, 93, 87, 86, 86, 86, 85, 85, 85];
    const readings = hourly(levels.length - 1, (hour) => levels[hour]);

    assert.deepEqual(chargesIn(readings), [3 * HOUR]);
  });

  it('marks one that took hours, or paused, once', () => {
    const charges = chargesIn(
      hourly(300, (hour) => {
        if (hour < 100) return 60;
        if (hour < 105) return 60 + (hour - 100) * 5;
        if (hour < 108) return 79;
        return hour < 112 ? 85 : 95 - (hour - 112) / 24;
      }),
    );
    assert.equal(charges.length, 1);
    near(charges[0] / HOUR, 112, 2);
  });

  it('is not fooled by wobble, or by a single wrong reading', () => {
    assert.deepEqual(
      chargesIn(
        hourly(480, (hour) => {
          if (hour === 200) return 100;
          return drain(hour) + (hour % 2 ? 1 : -1);
        }),
      ),
      [],
    );
  });
});
