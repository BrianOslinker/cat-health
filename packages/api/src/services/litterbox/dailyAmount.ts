import { addDays, format, parseISO } from 'date-fns';

/** Full days the amount is averaged over. */
export const AMOUNT_DAYS = 7;
/** Full days before those that say what is usual for her. */
const USUAL_MIN_DAYS = 21;

export interface MeasuredDay {
  /** `yyyy-MM-dd`. */
  date: string;
  /** What her pees that day came to. */
  ml: number;
  /** A pee that day has no amount, or no cat, so she may have made more. */
  isPartial: boolean;
}

export interface DailyAmount {
  /** Full days recorded so far towards the first average, at most `AMOUNT_DAYS`. */
  fullDays: number;
  /** The day a first average is due if none is missed; null once there is one. */
  readyOn: string | null;
  recent: { from: string; mlPerDay: number; isAtLeast: boolean } | null;
  /** Over the full days before those with no pee missing; null while they are few. */
  usualMlPerDay: number | null;
}

/**
 * How much she pees a day over her newest full days. `days` holds only fully
 * recorded days before `today` since the boxes last changed, oldest first. Only
 * the `windowDays` that end today can say how she is now.
 */
export function dailyAmount(
  days: readonly MeasuredDay[],
  {
    today,
    windowDays,
    isTodayFull,
  }: { today: string; windowDays: number; isTodayFull: boolean },
): DailyAmount {
  /** Full days so far that still count `wait` days from now. */
  const inWindow = (wait: number) => {
    const from = shiftDate(today, wait + 1 - windowDays);
    return days.filter((day) => day.date >= from);
  };
  const recent = inWindow(0).slice(-AMOUNT_DAYS);
  if (recent.length < AMOUNT_DAYS) {
    const missed = isTodayFull ? 0 : 1;
    let wait = 1;
    while (inWindow(wait).length + wait - missed < AMOUNT_DAYS) wait += 1;
    return {
      fullDays: recent.length,
      readyOn: shiftDate(today, wait),
      recent: null,
      usualMlPerDay: null,
    };
  }
  const before = days.slice(0, -AMOUNT_DAYS).filter((day) => !day.isPartial);
  return {
    fullDays: AMOUNT_DAYS,
    readyOn: null,
    recent: {
      from: recent[0].date,
      mlPerDay: meanMl(recent),
      isAtLeast: recent.some((day) => day.isPartial),
    },
    usualMlPerDay: before.length < USUAL_MIN_DAYS ? null : meanMl(before),
  };
}

function shiftDate(date: string, days: number): string {
  return format(addDays(parseISO(date), days), 'yyyy-MM-dd');
}

function meanMl(days: readonly MeasuredDay[]): number {
  return days.reduce((total, day) => total + day.ml, 0) / days.length;
}
