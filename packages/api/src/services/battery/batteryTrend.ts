const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** More than this adds nothing on a screen. */
const MAX_POINTS = 400;
/** A rise bigger than the gauge's own wobble: somebody charged the battery. */
const CHARGED_PERCENT = 3;
/** The least that has to be seen before a pace means anything. */
const MIN_PACE_DAYS = 3;
const MIN_PACE_PERCENT = 5;

export interface BatteryReading {
  at: number;
  volts: number;
  percent: number | null;
}

/** The width each point of a chart over `spanMs` stands for. */
const stepOf = (spanMs: number) => spanMs / MAX_POINTS;

/** Points further apart than this are not joined up. */
export const gapFor = (spanMs: number) =>
  Math.max(3 * HOUR_MS, 3 * stepOf(spanMs));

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
    return {
      at: Math.round(average(group.map(({ at }) => at))),
      volts: average(group.map(({ volts }) => volts)),
      percent: percents.length > 0 ? average(percents) : null,
    };
  });
}

/**
 * Days until the battery is empty at its pace since it was last charged. Null
 * until there are enough days and a big enough drop to tell a pace from the
 * gauge's wobble. `readings` run oldest first.
 */
export function daysLeft(readings: readonly BatteryReading[]): number | null {
  const known = readings.flatMap(({ at, percent }) =>
    percent === null ? [] : { at, percent },
  );
  const now = known.at(-1);
  if (!now) return null;

  // Back to the top of this discharge: before it the level was lower.
  let top = now;
  for (const reading of known.toReversed()) {
    if (reading.percent < top.percent - CHARGED_PERCENT) break;
    if (reading.percent > top.percent) top = reading;
  }
  const days = (now.at - top.at) / DAY_MS;
  const used = top.percent - now.percent;
  if (days < MIN_PACE_DAYS || used < MIN_PACE_PERCENT) return null;
  return now.percent / (used / days);
}
