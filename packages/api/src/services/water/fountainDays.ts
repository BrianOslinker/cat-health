import { addDays, format, parseISO } from 'date-fns';
import { formatInTimeZone } from 'date-fns-tz';
import type { Kysely } from 'kysely';

import type { Database } from '../../database/index.ts';
import { setAppSetting } from '../settings/appSettings.ts';

/** One setting a day, so two saves cannot undo each other. */
const KEY_PREFIX = 'fountain_ml:';
const KEPT_DAYS = 60;
const USUAL_FROM_DAYS = 28;
const USUAL_NEEDS_DAYS = 7;

/** Millilitres by `yyyy-MM-dd`. */
type FountainDays = Record<string, number>;

export interface FountainSummary {
  hasReadings: boolean;
  yesterdayMl: number | null;
  usualMl: number | null;
}

/** What the fountain gave out the day before `today`, beside its middle day. */
export function summarizeFountain(
  days: Readonly<FountainDays>,
  today: string,
): FountainSummary {
  const yesterday = shiftDate(today, -1);
  const from = shiftDate(yesterday, -USUAL_FROM_DAYS);
  const earlier = Object.entries(days)
    .filter(([date]) => date >= from && date < yesterday)
    .map(([, ml]) => ml)
    .sort((a, b) => a - b);
  const middle = Math.floor(earlier.length / 2);
  const median =
    earlier.length % 2 === 1
      ? earlier[middle]
      : (earlier[middle - 1] + earlier[middle]) / 2;
  const yesterdayMl = days[yesterday];
  return {
    hasReadings: Object.keys(days).length > 0,
    yesterdayMl: yesterdayMl === undefined ? null : Math.round(yesterdayMl),
    usualMl: earlier.length < USUAL_NEEDS_DAYS ? null : Math.round(median),
  };
}

export async function loadFountainSummary(
  db: Kysely<Database>,
  { now, timezone }: { now: Date; timezone: string },
): Promise<FountainSummary> {
  return summarizeFountain(
    await loadFountainDays(db),
    formatInTimeZone(now, timezone, 'yyyy-MM-dd'),
  );
}

/** Sets one day's total, replacing what it held, and drops days long past. */
export async function saveFountainDay(
  db: Kysely<Database>,
  date: string,
  ml: number,
): Promise<void> {
  await setAppSetting(db, `${KEY_PREFIX}${date}`, String(ml));
  await db
    .deleteFrom('app_setting')
    .where('key', '>=', KEY_PREFIX)
    .where('key', '<', `${KEY_PREFIX}${shiftDate(date, -KEPT_DAYS)}`)
    .execute();
}

async function loadFountainDays(db: Kysely<Database>): Promise<FountainDays> {
  const rows = await db
    .selectFrom('app_setting')
    .selectAll()
    .where('key', 'like', `${KEY_PREFIX}%`)
    .execute();
  return Object.fromEntries(
    rows.map((row) => [row.key.slice(KEY_PREFIX.length), Number(row.value)]),
  );
}

function shiftDate(date: string, days: number): string {
  return format(addDays(parseISO(date), days), 'yyyy-MM-dd');
}
