const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** More than this adds nothing on a screen. */
const MAX_POINTS = 400;
/** Wide enough for a middle value among a box's usual readings. */
const STEP_MS = 6 * HOUR_MS;
/** A rise bigger than the gauge's own wobble: somebody charged the battery. */
const CHARGED_PERCENT = 3;
/** The level sinks quickly just after a charge, which says nothing of the pace. */
const SETTLE_MS = DAY_MS;
/** The least that has to be seen before a pace means anything. */
const MIN_PACE_DAYS = 3;
const MIN_PACE_PERCENT = 5;
/** Enough for a figure that is called rough. */
const MIN_ROUGH_DAYS = 1;
const MIN_ROUGH_PERCENT = 0.5;
/** Looked at on their own, so a drain that speeds up is not averaged away. */
const RECENT_DAYS = [3, 7];
/**
 * Where the box is taken to stop. Its firmware has no cutoff of its own and
 * where it dies has not been measured, so this is a guess on the safe side.
 */
export const RESERVE_PERCENT = 10;

export interface BatteryReading {
  at: number;
  volts: number;
  percent: number | null;
  chip_temp_c: number | null;
}

/** The width each point of a chart over `spanMs` stands for. */
const stepOf = (spanMs: number) => spanMs / MAX_POINTS;

/** Points further apart than this are not joined up. */
export const gapFor = (spanMs: number, heartbeatS: number) =>
  Math.max(3 * HOUR_MS, 2.5 * heartbeatS * 1000, 3 * stepOf(spanMs));

function average(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/** Readings, oldest first, averaged down to what a chart over `spanMs` can show. */
export function thinned(
  readings: readonly BatteryReading[],
  spanMs: number,
): BatteryReading[] {
  if (readings.length <= MAX_POINTS) return [...readings];
  const groups = new Map<number, BatteryReading[]>();
  for (const reading of readings) {
    const step = Math.floor(reading.at / stepOf(spanMs));
    const group = groups.get(step);
    if (group) group.push(reading);
    else groups.set(step, [reading]);
  }
  return [...groups.values()].map((group) => {
    const percents = group.flatMap(({ percent }) => percent ?? []);
    const temperatures = group.flatMap(({ chip_temp_c }) => chip_temp_c ?? []);
    return {
      at: Math.round(average(group.map(({ at }) => at))),
      volts: average(group.map(({ volts }) => volts)),
      percent: percents.length > 0 ? average(percents) : null,
      chip_temp_c: temperatures.length > 0 ? average(temperatures) : null,
    };
  });
}

interface Level {
  at: number;
  percent: number;
}

function middle<T>(values: readonly T[], of: (value: T) => number): T {
  return values.toSorted((a, b) => of(a) - of(b))[(values.length - 1) >> 1];
}

/**
 * The level at each step, without single wrong readings: the middle reading of
 * each step, then the middle one of each three steps.
 */
function smoothed(
  readings: readonly BatteryReading[],
  stepMs = STEP_MS,
): Level[] {
  const steps = new Map<number, Level[]>();
  for (const { at, percent } of readings) {
    if (percent === null) continue;
    const step = Math.floor(at / stepMs);
    const levels = steps.get(step);
    if (levels) levels.push({ at, percent });
    else steps.set(step, [{ at, percent }]);
  }
  const levels = [...steps.values()].map((step) => ({
    at: average(step.map(({ at }) => at)),
    percent: middle(step, ({ percent }) => percent).percent,
  }));
  return levels.slice(1, -1).map(({ at }, i) => ({
    at,
    percent: middle(levels.slice(i, i + 3), ({ percent }) => percent).percent,
  }));
}

/** Smoothing moves a peak by an hour or two; the readings have its time. */
function fullestNear(readings: readonly BatteryReading[], at: number): number {
  let fullest: Level | null = null;
  for (const { at: readAt, percent } of readings) {
    if (percent === null || Math.abs(readAt - at) > 2 * HOUR_MS) continue;
    if (!fullest || percent > fullest.percent)
      fullest = { at: readAt, percent };
  }
  return fullest?.at ?? at;
}

/**
 * When each charge was at its fullest, oldest first. `readings` run oldest
 * first; the newest charge shows once a reading or two has followed it.
 */
export function chargesIn(readings: readonly BatteryReading[]): number[] {
  const charges: number[] = [];
  let low = Infinity;
  let top: Level | null = null;
  const finish = (level: Level) => {
    const at = fullestNear(readings, level.at);
    const last = charges.at(-1);
    // A charge can pause; what follows within a day is the same one.
    if (last !== undefined && at - last < SETTLE_MS) charges.pop();
    charges.push(at);
  };
  for (const level of smoothed(readings, HOUR_MS)) {
    if (top && level.percent < top.percent) {
      finish(top);
      top = null;
      low = level.percent;
    } else if (top || level.percent > low + CHARGED_PERCENT) {
      top = level;
    } else {
      low = Math.min(low, level.percent);
    }
  }
  if (top) finish(top);
  return charges;
}

/** The levels since the last charge, or all of them if there was none. */
function sinceCharge(levels: readonly Level[]): Level[] {
  let top = levels.length - 1;
  for (let i = top; i >= 0; i -= 1) {
    if (levels[i].percent < levels[top].percent - CHARGED_PERCENT) break;
    if (levels[i].percent > levels[top].percent) top = i;
  }
  return levels.filter(({ at }) => at >= levels[top].at + SETTLE_MS);
}

interface Pace {
  /** The last level it is taken from. */
  last: Level;
  percentPerDay: number;
  rough: boolean;
}

/**
 * The pace since the last charge or of late, whichever is faster. Until there
 * are enough days and a big enough drop to tell a pace from the gauge's wobble,
 * the one since the charge, as a rough figure. A battery just put on charge has
 * no pace yet.
 */
function paceOf(readings: readonly BatteryReading[]): Pace | null {
  const run = sinceCharge(smoothed(readings));
  const last = run.at(-1);
  if (!last) return null;
  const newest = readings.findLast(({ percent }) => percent !== null);
  if ((newest?.percent ?? 0) > last.percent + CHARGED_PERCENT) return null;

  const starts = [
    run[0],
    ...RECENT_DAYS.map((days) =>
      run.findLast(({ at }) => at <= last.at - days * DAY_MS),
    ),
  ];
  const since = (start: Level) => ({
    days: (last.at - start.at) / DAY_MS,
    used: start.percent - last.percent,
  });
  const paces = starts.flatMap((start) => {
    if (!start) return [];
    const { days, used } = since(start);
    return days >= MIN_PACE_DAYS && used >= MIN_PACE_PERCENT ? used / days : [];
  });
  if (paces.length > 0) {
    return { last, percentPerDay: Math.max(...paces), rough: false };
  }
  const { days, used } = since(run[0]);
  return days >= MIN_ROUGH_DAYS && used >= MIN_ROUGH_PERCENT
    ? { last, percentPerDay: used / days, rough: true }
    : null;
}

/** How fast the battery drains. `readings` run oldest first. */
export function drainOf(
  readings: readonly BatteryReading[],
): { percentPerDay: number; rough: boolean } | null {
  const pace = paceOf(readings);
  return pace && { percentPerDay: pace.percentPerDay, rough: pace.rough };
}

/**
 * Days from `nowMs` until the battery needs charging, or null while its pace is
 * unknown or rough. `readings` run oldest first.
 */
export function daysLeft(
  readings: readonly BatteryReading[],
  nowMs: number,
): number | null {
  const pace = paceOf(readings);
  if (!pace || pace.rough) return null;
  const { last, percentPerDay } = pace;
  const left = (last.percent - RESERVE_PERCENT) / percentPerDay;
  return Math.max(left - (nowMs - last.at) / DAY_MS, 0);
}
