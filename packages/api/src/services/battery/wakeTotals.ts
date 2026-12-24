import type { BatteryWakesDTO } from 'shared';

const DAY_MS = 86_400_000;
/** How far back the reading that opens the last day may lie. */
const OPENING_MS = 1.5 * DAY_MS;

export interface WakeReading {
  at: number;
  visit_wakes: number | null;
  false_wakes: number | null;
  awake_s: number | null;
}

type Total = 'visit_wakes' | 'false_wakes' | 'awake_s';

/**
 * How much a running total rose, or null if the box doesn't keep it. A total
 * that fell started again from nothing, so what it has reached since counts.
 */
function rise(readings: readonly WakeReading[], total: Total): number | null {
  const values = readings.flatMap((reading) => reading[total] ?? []);
  if (values.length < 2) return null;
  let sum = 0;
  for (let i = 1; i < values.length; i += 1) {
    const step = values[i] - values[i - 1];
    sum += step >= 0 ? step : values[i];
  }
  return sum;
}

function wakes(
  readings: readonly WakeReading[],
  days: number,
): BatteryWakesDTO {
  const perDay = (total: Total) => {
    const sum = rise(readings, total);
    return sum === null ? null : sum / days;
  };
  return {
    visitWakes: perDay('visit_wakes'),
    falseWakes: perDay('false_wakes'),
    awakeS: perDay('awake_s'),
  };
}

/**
 * What woke the box in the last 24 hours, and on an average day of `readings`,
 * which run oldest first. Each is null until a day has been seen.
 */
export function wakesIn(
  readings: readonly WakeReading[],
  nowMs: number,
): { lastDay: BatteryWakesDTO | null; perDay: BatteryWakesDTO | null } {
  const first = readings.at(0);
  const last = readings.at(-1);
  if (!first || !last) return { lastDay: null, perDay: null };

  const opening = readings.findLastIndex(({ at }) => at <= nowMs - DAY_MS);
  const seen =
    opening >= 0 &&
    opening < readings.length - 1 &&
    readings[opening].at >= nowMs - OPENING_MS;
  const days = (last.at - first.at) / DAY_MS;
  return {
    lastDay: seen ? wakes(readings.slice(opening), 1) : null,
    perDay: days >= 1 ? wakes(readings, days) : null,
  };
}
