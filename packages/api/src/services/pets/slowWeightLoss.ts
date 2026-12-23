import { addDays, format, parseISO } from 'date-fns';

import type { WeighIn } from '../nutrition/intakeTargets.ts';
import {
  dailyMedians,
  median,
  percentBelow,
  type WeighedDay,
} from './weighedDays.ts';

/** A weigh-in and the scale it was taken on; null when it was typed in. */
export interface ScaleWeighIn extends WeighIn {
  deviceId: number | null;
}

/** A loss too slow for the fast-loss warning, over weeks to months. */
export interface SlowWeightLoss {
  lossG: number;
  lossPercent: number;
  /** The days her last four weeks are compared with, `yyyy-MM-dd`. */
  before: { from: string; to: string };
}

const WINDOW_DAYS = 28;
/** Days from the end of the earlier window to the end of the recent one. */
const APART_DAYS = 180;
/** Weighed days a window needs before it speaks for the cat. */
const WINDOW_WEIGHED_MIN = 10;
/** Chosen for this app; no published limit for slow loss at home was found. */
const SLOW_LOSS_PERCENT = 4;
/** Days running the loss has to last. */
const LASTS_DAYS = 14;

interface Comparison {
  beforeG: number;
  nowG: number;
  before: { from: string; to: string };
  /** Weighed days in the thinner of the two windows. */
  weighed: number;
}

/**
 * The slow loss to mention on `today`, or null. It is raised once for as long
 * as the loss lasts, so one dismissed on `dismissedOn` stays away until the
 * weight has come back and fallen again. `weighIns` is oldest first.
 */
export function slowWeightLoss(
  weighIns: readonly ScaleWeighIn[],
  options: { timezone: string; today: string; dismissedOn: string | null },
): SlowWeightLoss | null {
  const { timezone, today, dismissedOn } = options;
  const scales = [...new Set(weighIns.map((weighIn) => weighIn.deviceId))].map(
    (deviceId) =>
      dailyMedians(
        weighIns.filter((weighIn) => weighIn.deviceId === deviceId),
        timezone,
      ),
  );
  const first = scales
    .map((days) => days[0].date)
    .sort()
    .at(0);
  if (first === undefined) return null;

  let daysRunning = 0;
  let raisedOn: string | null = null;
  for (let date = first; date <= today; date = shiftDate(date, 1)) {
    const compared = compareOn(scales, date);
    /* A day that cannot tell neither adds to a loss nor ends it. */
    if (!compared) continue;
    if (percentBelow(compared.beforeG, compared.nowG) < SLOW_LOSS_PERCENT) {
      daysRunning = 0;
      raisedOn = null;
      continue;
    }
    daysRunning += 1;
    if (daysRunning === LASTS_DAYS) raisedOn = date;
  }

  const isDismissed =
    raisedOn !== null && dismissedOn !== null && raisedOn <= dismissedOn;
  if (raisedOn === null || isDismissed) return null;
  const compared = compareOn(scales, today);
  if (!compared) return null;
  const { beforeG, nowG, before } = compared;
  return {
    lossG: Math.round(beforeG - nowG),
    lossPercent: Math.round(percentBelow(beforeG, nowG)),
    before,
  };
}

/**
 * The four weeks up to `date` against earlier ones, on the scale that can tell
 * most. Scales are never mixed: two that disagree a little would read as a loss
 * when she moves from one to the other.
 */
function compareOn(
  scales: readonly (readonly WeighedDay[])[],
  date: string,
): Comparison | null {
  return scales
    .flatMap((days) => compareScale(days, date) ?? [])
    .reduce<Comparison | null>(
      (best, next) => (best && best.weighed >= next.weighed ? best : next),
      null,
    );
}

/** The earlier window ends half a year back, or holds the oldest days when there are not that many. */
function compareScale(
  days: readonly WeighedDay[],
  date: string,
): Comparison | null {
  const recentFrom = shiftDate(date, 1 - WINDOW_DAYS);
  const halfYearBack = shiftDate(recentFrom, -APART_DAYS);
  const from = halfYearBack > days[0].date ? halfYearBack : days[0].date;
  const to = shiftDate(from, WINDOW_DAYS - 1);
  if (to >= recentFrom) return null;

  const earlier = gramsBetween(days, from, to);
  const recent = gramsBetween(days, recentFrom, date);
  const weighed = Math.min(earlier.length, recent.length);
  if (weighed < WINDOW_WEIGHED_MIN) return null;
  return {
    beforeG: median(earlier),
    nowG: median(recent),
    before: { from, to },
    weighed,
  };
}

function gramsBetween(
  days: readonly WeighedDay[],
  from: string,
  to: string,
): number[] {
  return days
    .filter((day) => day.date >= from && day.date <= to)
    .map((day) => day.grams);
}

function shiftDate(date: string, days: number): string {
  return format(addDays(parseISO(date), days), 'yyyy-MM-dd');
}
