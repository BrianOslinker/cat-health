import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { addDays, format, parseISO } from 'date-fns';

import { dailyAmount, type MeasuredDay } from '../dailyAmount.ts';

const TODAY = '2026-06-30';

/** One full day per amount, the last of them `daysAgo` before today. */
function fullDays(amounts: number[], daysAgo = 1): MeasuredDay[] {
  return amounts.map((ml, index) => ({
    date: format(
      addDays(parseISO(TODAY), index - amounts.length + 1 - daysAgo),
      'yyyy-MM-dd',
    ),
    ml,
    isPartial: false,
  }));
}

const days = (count: number, ml: number) => Array<number>(count).fill(ml);

const amountOf = (measured: MeasuredDay[], isTodayFull = true) =>
  dailyAmount(measured, {
    today: TODAY,
    windowDays: 14,
    isTodayFull,
  });

describe('daily amount', () => {
  it('waits for seven full days and says when that is', () => {
    const {
      recent,
      fullDays: count,
      readyOn,
    } = amountOf(fullDays(days(2, 40)));
    assert.equal(recent, null);
    assert.equal(count, 2);
    assert.equal(readyOn, '2026-07-05');
  });

  it('is ready a day later when today is missing visits', () => {
    assert.equal(amountOf(fullDays(days(2, 40)), false).readyOn, '2026-07-06');
  });

  it('averages the last seven full days, days without a pee included', () => {
    const { recent, readyOn } = amountOf(
      fullDays([900, 70, 0, 70, 0, 70, 70, 0]),
    );
    assert.equal(recent?.mlPerDay, 40);
    assert.equal(recent?.isAtLeast, false);
    assert.equal(readyOn, null);
  });

  it('skips over a missed day', () => {
    const measured = fullDays(days(8, 40)).filter((_, index) => index !== 3);
    assert.equal(amountOf(measured).recent?.mlPerDay, 40);
  });

  it('does not reach back to full days from long ago', () => {
    const { recent, fullDays: count } = amountOf(fullDays(days(30, 40), 10));
    assert.equal(recent, null);
    assert.equal(count, 4);
  });

  it('does not count on full days that will be too old by then', () => {
    /* 17 to 19 June: all three have left the fourteen days by 4 July. */
    const { fullDays: count, readyOn } = amountOf(fullDays(days(3, 40), 11));
    assert.equal(count, 3);
    assert.equal(readyOn, '2026-07-07');
  });

  it('leaves days with a pee missing out of her usual', () => {
    const earlier = fullDays([...days(22, 60), ...days(7, 40)]).map(
      (day, index) => (index === 0 ? { ...day, ml: 0, isPartial: true } : day),
    );
    assert.equal(amountOf(earlier).usualMlPerDay, 60);
    assert.equal(
      amountOf(earlier.slice(0, 1).concat(earlier.slice(2))).usualMlPerDay,
      null,
    );
  });

  it('is a least amount when a pee in those days has none', () => {
    const measured = fullDays(days(8, 40));
    const withPartial = (at: number) =>
      measured.map((day, index) => ({ ...day, isPartial: index === at }));
    assert.equal(amountOf(withPartial(7)).recent?.isAtLeast, true);
    assert.equal(amountOf(withPartial(0)).recent?.isAtLeast, false);
  });

  it('knows her usual after three weeks before those seven days', () => {
    assert.equal(
      amountOf(fullDays([...days(20, 60), ...days(7, 40)])).usualMlPerDay,
      null,
    );
    assert.equal(
      amountOf(fullDays([...days(21, 60), ...days(7, 40)])).usualMlPerDay,
      60,
    );
  });
});
