import type { Kysely } from 'kysely';
import type { BoxCheckIn, GetBatteryHistoryResponseDTO } from 'shared';
import type { Database } from '../../database/index.ts';
import { offlineAtMs } from '../devices/providers/mqtt/boxContact.ts';
import {
  chargesIn,
  daysLeft,
  drainOf,
  gapFor,
  RESERVE_PERCENT,
  thinned,
  type BatteryReading,
} from './batteryTrend.ts';
import { wakesIn } from './wakeTotals.ts';

const DAY_MS = 86_400_000;
/** Below what a protected cell can show: the gauge has no battery to read. */
const NO_BATTERY_V = 2.5;
/** How far back the pace is looked for, whatever span is drawn. */
const PACE_DAYS = 90;

/**
 * Keeps what a check-in says of the battery, if it says anything, and with it
 * where the scale stood.
 */
export async function saveBatteryReading(
  db: Kysely<Database>,
  deviceId: number,
  checkIn: BoxCheckIn,
  atMs: number,
): Promise<void> {
  const { battery_v: volts, battery_pct: percent } = checkIn;
  if (volts == null || volts <= NO_BATTERY_V) return;
  await db
    .insertInto('battery_reading')
    .values({
      device_id: deviceId,
      at: atMs,
      volts,
      percent: percent == null ? null : Math.min(Math.max(percent, 0), 100),
      heartbeat_s: Math.round(checkIn.heartbeat_s),
      checks: checkIn.checks ?? null,
      visit_wakes: checkIn.visit_wakes ?? null,
      false_wakes: checkIn.false_wakes ?? null,
      awake_s: checkIn.full_awake_s ?? null,
      base_g: checkIn.base_g ?? null,
      warm_g: checkIn.warm_g ?? null,
      cold_offset_g: checkIn.cold_offset_g ?? null,
      rate: checkIn.battery_rate ?? null,
      chip_temp_c: checkIn.chip_temp_c ?? null,
    })
    .onConflict((conflict) => conflict.doNothing())
    .execute();
}

export async function getBatteryHistory(
  db: Kysely<Database>,
  deviceId: number,
  days: number,
  nowMs = Date.now(),
): Promise<GetBatteryHistoryResponseDTO> {
  const readings = await db
    .selectFrom('battery_reading')
    .select([
      'at',
      'volts',
      'percent',
      'heartbeat_s',
      'visit_wakes',
      'false_wakes',
      'awake_s',
      'chip_temp_c',
    ])
    .where('device_id', '=', deviceId)
    .where('at', '>=', nowMs - Math.max(days, PACE_DAYS) * DAY_MS)
    .orderBy('at')
    .execute();

  const spanMs = days * DAY_MS;
  const shown = readings.filter(({ at }) => at >= nowMs - spanMs);
  const from = shown[0]?.at ?? nowMs - spanMs;
  const last = readings.at(-1);
  // Judged as the box itself is: two check-ins missed, and then some.
  const silent =
    last !== undefined &&
    nowMs >=
      offlineAtMs({
        atMs: last.at,
        heartbeatS: last.heartbeat_s,
        awake: false,
      });
  const paced = readings.filter(({ at }) => at >= nowMs - PACE_DAYS * DAY_MS);
  const wakes = wakesIn(shown, nowMs);
  const longestBeat = Math.max(0, ...shown.map((row) => row.heartbeat_s));
  return {
    from: new Date(from).toISOString(),
    to: new Date(nowMs).toISOString(),
    points: thinned(shown, spanMs).map(toPoint),
    gapMs: gapFor(spanMs, longestBeat),
    silentSince: silent ? new Date(last.at).toISOString() : null,
    daysLeft: silent ? null : daysLeft(paced, nowMs),
    drain: silent ? null : drainOf(paced),
    reservePercent: RESERVE_PERCENT,
    latest: last ? toPoint(last) : null,
    charges: chargesIn(readings)
      .filter((at) => at >= from)
      .map((at) => new Date(at).toISOString()),
    wakes: { ...wakes, lastDay: silent ? null : wakes.lastDay },
  };
}

const toPoint = ({ at, volts, percent, chip_temp_c }: BatteryReading) => ({
  at: new Date(at).toISOString(),
  volts,
  percent,
  chipTempC: chip_temp_c,
});
