import { differenceInCalendarDays, parseISO } from 'date-fns';
import type { WeightTrendPointDTO } from 'shared';

/** How far a weight is from the goal, as the card says it. */
export type GoalDistance =
  | { kind: 'at_goal' }
  | { kind: 'above' | 'below' | 'well_below'; grams: number };

/** Below her goal by more than this share of it, the card suggests asking a vet. */
const WELL_BELOW_SHARE = 0.05;

/** The bar spans the goal plus and minus this share of it. */
const BAR_SPAN_SHARE = 0.15;

/** Grams to the 10 g that a weight in kg to two decimals shows, so differences add up on screen. */
export function toShownGrams(grams: number): number {
  return Math.round(grams / 10) * 10;
}

/** `atGoal` is the server's word, since it depends on the days before. */
export function goalDistance(
  weightG: number,
  goalG: number,
  atGoal: boolean,
): GoalDistance {
  if (atGoal) return { kind: 'at_goal' };
  const difference = toShownGrams(weightG) - toShownGrams(goalG);
  const grams = Math.abs(difference);
  if (difference >= 0) return { kind: 'above', grams };
  if (grams > goalG * WELL_BELOW_SHARE) return { kind: 'well_below', grams };
  return { kind: 'below', grams };
}

/** Where a weight sits on the bar, from 0 to 100 with the goal at 50; beyond the span it stops at the end. */
export function barPosition(weightG: number, goalG: number): number {
  const share = (weightG - goalG) / (goalG * BAR_SPAN_SHARE);
  return 50 + 50 * Math.min(1, Math.max(-1, share));
}

/** A day a pet was weighed on. */
export interface WeighedDay {
  /** `yyyy-MM-dd` in the reader's timezone. */
  date: string;
  /** The middle reading of the day: litter debris or a partial stance can put one off by tens of grams. */
  grams: number;
  /** The day's last weigh-in. */
  timestamp: string;
}

/** `points`, oldest first, as one weight a day. */
export function dailyMedians(
  points: readonly WeightTrendPointDTO[],
): WeighedDay[] {
  const byDate = new Map<string, WeightTrendPointDTO[]>();
  for (const point of points) {
    const day = byDate.get(point.date);
    if (day) day.push(point);
    else byDate.set(point.date, [point]);
  }
  return [...byDate].map(([date, day]) => ({
    date,
    grams: median(day.map((point) => point.weight)),
    timestamp: day[day.length - 1].timestamp,
  }));
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = (sorted.length - 1) / 2;
  return (sorted[Math.floor(middle)] + sorted[Math.ceil(middle)]) / 2;
}

export type WeightTrend = 'gaining' | 'stable' | 'losing';

/** Weighed days at each end of the comparison; three, so one odd day moves neither. */
const TREND_GROUP_DAYS = 3;
/** Days between the middles of the two ends, below which there is no trend to tell. */
const TREND_SPAN_MIN_DAYS = 7;
/** Above the 1 % that two litter boxes can disagree by. */
const TREND_CHANGE_PERCENT = 1.5;

/** Where the weight went from the first of `days` to the last, oldest first; null when they are too few to tell. */
export function weightTrend(days: readonly WeighedDay[]): {
  direction: WeightTrend;
  changePercent: number;
  spanDays: number;
} | null {
  if (days.length < 2 * TREND_GROUP_DAYS) return null;
  const first = days.slice(0, TREND_GROUP_DAYS);
  const last = days.slice(-TREND_GROUP_DAYS);
  const middle = Math.floor(TREND_GROUP_DAYS / 2);
  const spanDays = differenceInCalendarDays(
    parseISO(last[middle].date),
    parseISO(first[middle].date),
  );
  if (spanDays < TREND_SPAN_MIN_DAYS) return null;

  const before = median(first.map((day) => day.grams));
  const now = median(last.map((day) => day.grams));
  const changePercent = ((now - before) / before) * 100;
  let direction: WeightTrend = 'stable';
  if (changePercent >= TREND_CHANGE_PERCENT) direction = 'gaining';
  if (changePercent <= -TREND_CHANGE_PERCENT) direction = 'losing';
  return { direction, changePercent, spanDays };
}

/** Whether a trend is welcome: it is judged by where the weight stands against the goal. */
export type TrendTone = 'good' | 'bad' | 'neutral';

export function trendTone(
  trend: WeightTrend,
  distance: GoalDistance | null,
  fastLoss: boolean,
): TrendTone {
  /* Too fast a loss is never welcome, whatever the goal. */
  if (trend === 'losing' && fastLoss) return 'bad';
  if (trend === 'stable' || distance?.kind === 'at_goal') return 'neutral';
  /* Without a goal, gaining reads as well and losing as a thing to watch. */
  const wanted = distance?.kind === 'above' ? 'losing' : 'gaining';
  return trend === wanted ? 'good' : 'bad';
}

/** The API's limit for planned loss, `FAST_LOSS_PERCENT_A_WEEK`. */
const FAST_LOSS_PERCENT_A_WEEK = 2;

/** `lossPercent` over `spanDays`; less than a week counts as a week, so one low reading is not a rate. */
export function isFastLoss(lossPercent: number, spanDays: number): boolean {
  return (lossPercent * 7) / Math.max(spanDays, 7) >= FAST_LOSS_PERCENT_A_WEEK;
}

/** Steps a weight scale may be ruled in, in grams. */
const TICK_STEPS_G = [100, 200, 500, 1000, 2000, 5000];
const TICK_SPANS_MAX = 3;
const TICK_PADDING_G = 50;

/** Round weights ruling a chart that holds every one of `grams`, lowest first. */
export function weightTicks(grams: readonly number[]): number[] {
  const low = Math.min(...grams) - TICK_PADDING_G;
  const high = Math.max(...grams) + TICK_PADDING_G;
  for (const step of TICK_STEPS_G) {
    const first = Math.floor(low / step) * step;
    const spans = Math.ceil((high - first) / step);
    if (spans > TICK_SPANS_MAX && step !== TICK_STEPS_G.at(-1)) continue;
    return Array.from({ length: spans + 1 }, (_, i) => first + i * step);
  }
  return [];
}
