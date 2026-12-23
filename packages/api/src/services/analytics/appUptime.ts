import type { Kysely } from 'kysely';

import type { Database } from '../../database/index.ts';
import { getAppSetting, setAppSetting } from '../settings/appSettings.ts';
import type { TimeInterval, TimeRange } from './analyticsCoverage.ts';

/* Times are epoch milliseconds: the database layer reads ISO text back as a `Date`. */
const ALIVE_KEY = 'app_alive_at';
/** One setting an absence: when it began in the key, when it ended in the value. */
const OFF_PREFIX = 'app_off:';
const BEAT_MS = 5 * 60_000;
/** Longer than a missed beat and a restart take together. */
const OFF_AFTER_MS = 15 * 60_000;
const KEPT_MS = 120 * 24 * 60 * 60_000;

/**
 * Notes that the app runs at `now`, and the time since it last did when that
 * is long enough for it to have been off. An app that is off records nothing,
 * so without this its silence reads as a quiet day.
 */
export async function recordAppAlive(
  db: Kysely<Database>,
  now: Date,
): Promise<void> {
  const last = await getAppSetting(db, ALIVE_KEY);
  if (last !== null && now.getTime() - Number(last) > OFF_AFTER_MS) {
    await setAppSetting(db, `${OFF_PREFIX}${last}`, String(now.getTime()));
    await db
      .deleteFrom('app_setting')
      .where('key', 'like', `${OFF_PREFIX}%`)
      .where('value', '<', String(now.getTime() - KEPT_MS))
      .execute();
  }
  await setAppSetting(db, ALIVE_KEY, String(now.getTime()));
}

/** Keeps noting that the app runs, for as long as it does. */
export async function startAppHeartbeat(
  db: Kysely<Database>,
  logger: Pick<Console, 'error'>,
): Promise<void> {
  const beat = () =>
    recordAppAlive(db, new Date()).catch((error: unknown) =>
      logger.error('Could not note that the app is running', error),
    );
  await beat();
  setInterval(() => void beat(), BEAT_MS).unref();
}

/** When the app was off, for the part of it inside `range`. */
export async function loadAppOffIntervals(
  db: Kysely<Database>,
  range: TimeRange,
): Promise<TimeInterval[]> {
  const rows = await db
    .selectFrom('app_setting')
    .selectAll()
    .where('key', 'like', `${OFF_PREFIX}%`)
    .orderBy('key')
    .execute();
  return rows
    .map((row) => ({
      start: new Date(Number(row.key.slice(OFF_PREFIX.length))),
      end: new Date(Number(row.value)),
    }))
    .filter(({ start, end }) => start < range.end && end > range.start);
}
