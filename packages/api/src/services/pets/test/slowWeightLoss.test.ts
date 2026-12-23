import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { addDays, format, parseISO } from 'date-fns';

import { slowWeightLoss, type ScaleWeighIn } from '../slowWeightLoss.ts';

const FIRST = '2025-01-01';

function dateOf(day: number): string {
  return format(addDays(parseISO(FIRST), day), 'yyyy-MM-dd');
}

/** One weigh-in a day on one scale, from day `from`; null is a day without one. */
function weighed(
  grams: (number | null)[],
  { from = 0, deviceId = 1 }: { from?: number; deviceId?: number | null } = {},
): ScaleWeighIn[] {
  return grams.flatMap((value, index) =>
    value === null
      ? []
      : [
          {
            at: new Date(`${dateOf(from + index)}T10:00:00Z`),
            grams: value,
            deviceId,
          },
        ],
  );
}

function steady(grams: number, days: number): number[] {
  return new Array<number>(days).fill(grams);
}

/** The note on day `today`, counted from the first weigh-in's. */
function noteOn(
  today: number,
  weighIns: ScaleWeighIn[],
  dismissedOn: number | null = null,
) {
  return slowWeightLoss(weighIns, {
    timezone: 'UTC',
    today: dateOf(today),
    dismissedOn: dismissedOn === null ? null : dateOf(dismissedOn),
  });
}

describe('slowWeightLoss', () => {
  it('waits for fifty-six days, then for fourteen running', () => {
    const days = weighed([...steady(5000, 28), ...steady(4750, 60)]);
    assert.equal(noteOn(67, days), null);
    assert.deepEqual(noteOn(68, days), {
      lossG: 250,
      lossPercent: 5,
      before: { from: dateOf(0), to: dateOf(27) },
    });
  });

  it('says nothing under four percent', () => {
    const days = (grams: number) =>
      weighed([...steady(5000, 28), ...steady(grams, 60)]);
    assert.equal(noteOn(80, days(4810)), null);
    assert.notEqual(noteOn(80, days(4800)), null);
  });

  it('compares with half a year earlier once there is that much', () => {
    const days = weighed([
      ...steady(6000, 40),
      ...steady(5000, 60),
      ...steady(4700, 150),
    ]);
    assert.deepEqual(noteOn(249, days), {
      lossG: 300,
      lossPercent: 6,
      before: { from: dateOf(249 - 180 - 27), to: dateOf(249 - 180) },
    });
  });

  it('starts the fourteen days again after a day above the line', () => {
    const light = steady(4750, 28);
    const days = weighed([
      ...steady(5000, 28),
      ...light,
      ...steady(4990, 16),
      ...steady(4750, 12),
      ...light,
    ]);
    assert.equal(noteOn(69, days), null);
    assert.equal(noteOn(80, days), null);
    assert.notEqual(noteOn(100, days), null);
  });

  it('ends when the weight comes back', () => {
    const days = weighed([
      ...steady(5000, 28),
      ...steady(4750, 60),
      ...steady(5000, 30),
    ]);
    assert.notEqual(noteOn(87, days), null);
    assert.equal(noteOn(117, days), null);
  });

  it('says nothing without ten weighed days on both sides', () => {
    const sparse = [5000, null, null, null];
    const days = weighed([
      ...Array.from({ length: 28 }, (_, day) => sparse[day % 4]),
      ...steady(4750, 60),
    ]);
    assert.equal(noteOn(80, days), null);
  });

  it('is not moved by one odd day', () => {
    const days = weighed([...steady(5000, 60), 3000, ...steady(5000, 27)]);
    assert.equal(noteOn(87, days), null);
  });

  it('never compares one scale with another', () => {
    const days = [
      ...weighed(steady(5000, 60)),
      ...weighed(steady(4700, 60), { from: 60, deviceId: 2 }),
    ];
    assert.equal(noteOn(119, days), null);
  });

  it('is not swayed by a second scale that reads lower', () => {
    const days = [
      ...weighed(steady(5000, 120)),
      ...weighed(steady(4700, 60), { from: 60, deviceId: 2 }),
    ];
    assert.equal(noteOn(119, days), null);
  });

  it('goes by the scale she uses most when several can tell', () => {
    const everyOther = Array.from({ length: 90 }, (_, day) =>
      day % 2 === 0 ? 5000 : null,
    );
    const days = [
      ...weighed(everyOther, { deviceId: 2 }),
      ...weighed([...steady(5000, 28), ...steady(4750, 62)]),
    ];
    assert.equal(noteOn(89, days)?.lossG, 250);
  });

  describe('after it was dismissed', () => {
    const lost = [...steady(5000, 28), ...steady(4750, 80)];

    it('stays away while the loss lasts', () => {
      assert.equal(noteOn(100, weighed(lost), 70), null);
    });

    it('comes back for a later loss', () => {
      const days = weighed([
        ...lost,
        ...steady(5000, 200),
        ...steady(4700, 60),
      ]);
      assert.equal(noteOn(200, days, 70), null);
      assert.equal(noteOn(367, days, 70)?.lossG, 300);
    });
  });

  it('has nothing to say of a cat nobody weighed', () => {
    assert.equal(noteOn(0, []), null);
  });
});
