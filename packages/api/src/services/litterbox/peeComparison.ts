import { differenceInCalendarDays, parseISO } from 'date-fns';
import type { LitterVerdictDTO } from 'shared';

/** Good days before a first comparison. */
export const COMPARE_AFTER_DAYS = 56;
const RECENT_DAYS = 56;
/** Standard deviations from her usual at which a change is raised, and below which it ends. */
const RAISED_AT = 2.75;
const ENDS_BELOW = RAISED_AT / 2;
/** Calendar days the recent good days may be spread over, for each of them. */
const RECENT_SPREAD_MAX = 1.5;

export interface CountedDay {
  /** `yyyy-MM-dd`. */
  date: string;
  pees: number;
}

export interface PeeComparison {
  verdict: LitterVerdictDTO;
  goodDays: number;
  /** The newest good days, and her pees a day over them; null without a comparison. */
  recent: { days: number; perDay: number } | null;
  /** Her pees a day over every good day before those. */
  usualPerDay: number | null;
}

/**
 * The newest eight weeks of `goodDays` against all the days before them.
 * `goodDays` holds only fully recorded days before `today` since the boxes last
 * changed, oldest first.
 */
export function comparePees(
  goodDays: readonly CountedDay[],
  today: string,
): PeeComparison {
  const count = goodDays.length;
  const nothing = { goodDays: count, recent: null, usualPerDay: null };
  if (count < COMPARE_AFTER_DAYS) return { ...nothing, verdict: 'learning' };

  const days = recentDaysOf(count);
  const spread = differenceInCalendarDays(
    parseISO(today),
    parseISO(goodDays[count - days].date),
  );
  if (spread > days * RECENT_SPREAD_MAX) return { ...nothing, verdict: 'gap' };

  const pees = goodDays.map((day) => day.pees);
  return {
    goodDays: count,
    recent: { days, perDay: mean(pees.slice(-days)) },
    usualPerDay: mean(pees.slice(0, -days)),
    verdict: verdictAfter(pees),
  };
}

function recentDaysOf(goodDays: number): number {
  return Math.min(RECENT_DAYS, Math.floor(goodDays / 2));
}

/**
 * What a look at the end of each day comes to. The looks are taken again from
 * the first, so a corrected record counts as if it had always been right.
 */
function verdictAfter(pees: readonly number[]): 'usual' | 'fewer' | 'more' {
  let verdict: 'usual' | 'fewer' | 'more' = 'usual';
  for (let count = COMPARE_AFTER_DAYS; count <= pees.length; count += 1) {
    const score = scoreOf(pees.slice(0, count));
    if (score >= RAISED_AT) verdict = 'more';
    else if (score <= -RAISED_AT) verdict = 'fewer';
    else if (verdict === 'more' && score < ENDS_BELOW) verdict = 'usual';
    else if (verdict === 'fewer' && score > -ENDS_BELOW) verdict = 'usual';
  }
  return verdict;
}

/** How far the recent days are from the ones before, in standard deviations. */
function scoreOf(pees: readonly number[]): number {
  const recentDays = recentDaysOf(pees.length);
  const before = pees.slice(0, -recentDays);
  const usual = mean(before);
  const variance =
    before.reduce((total, count) => total + (count - usual) ** 2, 0) /
    (before.length - 1);
  /* Counts scatter by at least their own mean, and never by nothing. */
  const noise = Math.max(variance, usual, 1 / before.length);
  return (
    (mean(pees.slice(-recentDays)) - usual) /
    Math.sqrt(noise * (1 / recentDays + 1 / before.length))
  );
}

function mean(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0) / values.length;
}
