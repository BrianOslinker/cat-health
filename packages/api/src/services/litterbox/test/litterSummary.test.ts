import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { addDays, format, parseISO, subHours } from 'date-fns';

import { comparePees, longPeeGapHours } from '../litterSummary.ts';

const TODAY = '2026-06-30';

/** One day per count, the last of them `daysAgo` before today. */
function goodDays(counts: number[], daysAgo = 1) {
  return counts.map((pees, index) => ({
    date: format(
      addDays(parseISO(TODAY), index - counts.length + 1 - daysAgo),
      'yyyy-MM-dd',
    ),
    pees,
  }));
}

function repeat(count: number, times: number): number[] {
  return new Array<number>(times).fill(count);
}

const NOW = new Date('2026-06-30T12:00:00Z');

/** Pees this many hours before now. */
function peesAgo(...hours: number[]): Date[] {
  return hours.map((ago) => subHours(NOW, ago));
}

describe('longPeeGapHours', () => {
  it('says nothing of a gap under two days', () => {
    assert.equal(longPeeGapHours(peesAgo(60, 50, 47), NOW, []), null);
  });

  it('gives a gap of two days in a cat that goes daily', () => {
    assert.equal(longPeeGapHours(peesAgo(96, 72, 48), NOW, []), 48);
  });

  it('waits for the longest gap a cat had lately', () => {
    assert.equal(longPeeGapHours(peesAgo(130, 70, 59), NOW, []), null);
    assert.equal(longPeeGapHours(peesAgo(130, 70, 61), NOW, []), 61);
  });

  it('never waits past three days, whatever the gaps before', () => {
    assert.equal(longPeeGapHours(peesAgo(300, 73), NOW, []), 73);
  });

  it('forgets a long gap after four weeks', () => {
    const daily = Array.from({ length: 27 }, (_, day) => 24 * (28 - day) + 26);
    const pees = peesAgo(24 * 29 + 26 + 65, 24 * 29 + 26, ...daily, 50);
    assert.equal(longPeeGapHours(pees, NOW, []), 50);
  });

  it('does not count time she was away', () => {
    const away = [{ start: subHours(NOW, 60), end: subHours(NOW, 20) }];
    assert.equal(longPeeGapHours(peesAgo(80), NOW, away), null);
  });

  it('has no gap to give without a pee to count from', () => {
    assert.equal(longPeeGapHours([], NOW, []), null);
  });
});

describe('comparePees', () => {
  it('compares nothing before fourteen good days', () => {
    assert.deepEqual(comparePees(goodDays(repeat(2, 13)), TODAY), {
      verdict: 'learning',
      goodDays: 13,
      recentPees: null,
      usualPees: null,
    });
  });

  it('compares from the fourteenth good day', () => {
    const result = comparePees(goodDays(repeat(2, 14)), TODAY);
    assert.equal(result.verdict, 'usual');
    assert.equal(result.recentPees, 14);
  });

  it('calls a week far below her own count fewer', () => {
    const days = goodDays([...repeat(2, 28), ...repeat(0, 5), 1, 1]);
    assert.equal(comparePees(days, TODAY).verdict, 'fewer');
  });

  it('calls a week far above her own count more', () => {
    const days = goodDays([...repeat(2, 28), ...repeat(5, 7)]);
    assert.equal(comparePees(days, TODAY).verdict, 'more');
  });

  it('never calls a week with no pee usual, however rarely she goes', () => {
    const rarely = [...repeat(0, 24), 1, 1, 1, 1];
    const days = goodDays([...rarely, ...repeat(0, 7)]);
    assert.equal(comparePees(days, TODAY).verdict, 'fewer');
  });

  it('leaves the recent week out of what is usual', () => {
    const quiet = comparePees(goodDays(repeat(2, 35)), TODAY);
    const busy = comparePees(
      goodDays([...repeat(2, 28), ...repeat(9, 7)]),
      TODAY,
    );
    assert.deepEqual(busy.usualPees, quiet.usualPees);
  });

  it('widens what is usual when there are fewer days to go by', () => {
    const short = comparePees(goodDays(repeat(2, 14)), TODAY).usualPees;
    const long = comparePees(goodDays(repeat(2, 35)), TODAY).usualPees;
    assert.ok(short && long);
    assert.ok(short.max - short.min > long.max - long.min);
  });

  it('compares nothing when the last good days are old', () => {
    const result = comparePees(goodDays(repeat(2, 28), 6), TODAY);
    assert.equal(result.verdict, 'gap');
    assert.equal(result.recentPees, null);
  });
});
