import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { addDays, format, parseISO } from 'date-fns';

import { comparePees } from '../litterSummary.ts';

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
