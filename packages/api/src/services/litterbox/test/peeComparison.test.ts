import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { addDays, format, parseISO } from 'date-fns';

import { comparePees } from '../peeComparison.ts';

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

/** `pattern` over and over, for this many days. */
function days(count: number, ...pattern: number[]): number[] {
  return Array.from(
    { length: count },
    (_, day) => pattern[day % pattern.length],
  );
}

const verdictOf = (...counts: number[]) =>
  comparePees(goodDays(counts), TODAY).verdict;

describe('comparePees', () => {
  it('compares nothing before fifty-six good days', () => {
    assert.deepEqual(comparePees(goodDays(days(55, 1)), TODAY), {
      verdict: 'learning',
      goodDays: 55,
      recent: null,
      usualPerDay: null,
    });
  });

  it('splits the first fifty-six good days in half', () => {
    const result = comparePees(
      goodDays([...days(28, 1), ...days(28, 1, 2)]),
      TODAY,
    );
    assert.deepEqual(result.recent, { days: 28, perDay: 1.5 });
    assert.equal(result.usualPerDay, 1);
  });

  it('compares the newest fifty-six with every good day before them', () => {
    const result = comparePees(
      goodDays([...days(100, 2, 0), ...days(100, 1), ...days(56, 1, 2)]),
      TODAY,
    );
    assert.deepEqual(result.recent, { days: 56, perDay: 1.5 });
    assert.equal(result.usualPerDay, 1);
  });

  it('finds no change in a steady cat', () => {
    assert.equal(verdictOf(...days(200, 1, 0, 1, 2)), 'usual');
  });

  it('finds a lasting rise and a lasting fall', () => {
    assert.equal(verdictOf(...days(90, 1), ...days(56, 2)), 'more');
    assert.equal(verdictOf(...days(90, 1), ...days(56, 0, 0, 1)), 'fewer');
  });

  it('lets one busy week pass', () => {
    assert.equal(verdictOf(...days(120, 1), ...days(7, 2)), 'usual');
  });

  /* Of the 56 days after 112 at one a day, n at two score n / 9.17. */
  it('starts at 2.75 standard deviations', () => {
    const doubled = (n: number) =>
      verdictOf(...days(112, 1), ...days(56 - n, 1), ...days(n, 2));
    assert.equal(doubled(25), 'usual');
    assert.equal(doubled(26), 'more');
  });

  it('keeps a change up until it has halved', () => {
    const risen = [...days(112, 1), ...days(56, 2)];
    assert.equal(verdictOf(...risen, ...days(20, 1)), 'more');
    assert.equal(verdictOf(...risen, ...days(56, 1)), 'usual');
  });

  it('does not let a cat that never went before divide by nothing', () => {
    assert.equal(verdictOf(...days(56, 0)), 'usual');
    assert.equal(verdictOf(...days(56, 0), ...days(56, 1)), 'more');
  });

  it('compares nothing when the recent days are spread too thin', () => {
    const old = goodDays(days(100, 1), 40);
    assert.equal(comparePees(old, TODAY).verdict, 'gap');
    assert.equal(comparePees(old, TODAY).recent, null);
  });

  it('allows for some days missed', () => {
    assert.equal(
      comparePees(goodDays(days(100, 1), 10), TODAY).verdict,
      'usual',
    );
  });
});
