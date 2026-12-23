import { formatInTimeZone } from 'date-fns-tz';

import type { WeighIn } from '../nutrition/intakeTargets.ts';

/** One day she was weighed on: the middle of its readings, and when the last was taken. */
export interface WeighedDay {
  /** `yyyy-MM-dd` in the reader's timezone. */
  date: string;
  grams: number;
  at: Date;
}

/** `weighIns`, oldest first, as one middle value per calendar day in `timezone`. */
export function dailyMedians(
  weighIns: readonly WeighIn[],
  timezone: string,
): WeighedDay[] {
  const byDate = new Map<string, WeighIn[]>();
  for (const weighIn of weighIns) {
    const date = formatInTimeZone(weighIn.at, timezone, 'yyyy-MM-dd');
    const day = byDate.get(date);
    if (day) day.push(weighIn);
    else byDate.set(date, [weighIn]);
  }
  return [...byDate].map(([date, day]) => ({
    date,
    grams: median(day.map((weighIn) => weighIn.grams)),
    at: day[day.length - 1].at,
  }));
}

/** How far `nowG` is under `beforeG`, in percent of `beforeG`. */
export function percentBelow(beforeG: number, nowG: number): number {
  return ((beforeG - nowG) / beforeG) * 100;
}

/** The middle value, or the mean of the two middle values; NaN for none. */
export function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle];
  return (sorted[middle - 1] + sorted[middle]) / 2;
}
