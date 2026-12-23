import { addDays, format, parseISO } from 'date-fns';
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';
import type { Kysely } from 'kysely';
import type { LitterVerdictDTO } from 'shared';

import type { Database } from '../../database/index.ts';
import { parseStoredEventData } from '../../database/types/storedEventData.ts';
import {
  hasDefecation,
  hasUrination,
  loadLitterboxTrends,
  type LitterboxTrendDay,
} from './litterboxAnalytics.ts';

export const EARLY_AFTER_DAYS = 14;
export const FIRM_AFTER_DAYS = 28;
const RECENT_DAYS = 7;
/** How old the oldest of the recent days may be before they stop being recent. */
const RECENT_SPAN_MAX_DAYS = 10;
/** Good days before the recent ones that say what is usual. */
const BASELINE_MAX_DAYS = 28;
/** Standard deviations either side of the average that still count as usual. */
const USUAL_SPREAD = 2;
const SHOWN_DAYS = 14;
/** Far enough back for a full baseline with some days missed. */
const HISTORY_DAYS = 90;
const URINE_G_PER_ML = 1.05;

export interface PeeComparison {
  verdict: LitterVerdictDTO;
  goodDays: number;
  recentPees: number | null;
  usualPees: { min: number; max: number } | null;
}

interface CountedDay {
  /** `yyyy-MM-dd`. */
  date: string;
  pees: number;
}

/**
 * The last seven of `goodDays` against the ones before them. `goodDays` holds
 * only fully recorded days before `today`, oldest first.
 */
export function comparePees(
  goodDays: readonly CountedDay[],
  today: string,
): PeeComparison {
  const nothing = {
    goodDays: goodDays.length,
    recentPees: null,
    usualPees: null,
  };
  if (goodDays.length < EARLY_AFTER_DAYS) {
    return { ...nothing, verdict: 'learning' };
  }

  const recent = goodDays.slice(-RECENT_DAYS);
  if (recent[0].date < shiftDate(today, -RECENT_SPAN_MAX_DAYS)) {
    return { ...nothing, verdict: 'gap' };
  }

  const recentPees = sum(recent.map((day) => day.pees));
  const usualPees = usualRange(
    goodDays
      .slice(0, -RECENT_DAYS)
      .slice(-BASELINE_MAX_DAYS)
      .map((day) => day.pees),
  );
  return {
    goodDays: goodDays.length,
    recentPees,
    usualPees,
    verdict: verdictOf(recentPees, usualPees),
  };
}

function verdictOf(
  recentPees: number,
  usual: { min: number; max: number },
): LitterVerdictDTO {
  if (recentPees < usual.min) return 'fewer';
  if (recentPees > usual.max) return 'more';
  return 'usual';
}

/**
 * The seven-day counts to expect from a cat with these daily counts. Counts
 * scatter by at least their own square root, and a short baseline widens the
 * range. It starts at one, so a week with no pee is never usual.
 */
function usualRange(daily: readonly number[]): { min: number; max: number } {
  const average = sum(daily) / daily.length;
  const variance =
    sum(daily.map((count) => (count - average) ** 2)) / (daily.length - 1);
  const expected = average * RECENT_DAYS;
  const spread =
    USUAL_SPREAD *
    Math.sqrt(
      RECENT_DAYS *
        Math.max(variance, average) *
        (1 + RECENT_DAYS / daily.length),
    );
  const min = Math.max(1, Math.ceil(expected - spread));
  return { min, max: Math.max(min, Math.floor(expected + spread)) };
}

/** A pet's litter box summary: her counts, the comparison and the boxes. */
export async function loadLitterSummary(
  db: Kysely<Database>,
  options: {
    petId: number;
    now: Date;
    timezone: string;
    onInvalidRow: (eventId: number) => void;
  },
) {
  const { petId, now, timezone, onInvalidRow } = options;
  const today = formatInTimeZone(now, timezone, 'yyyy-MM-dd');
  const firstShown = shiftDate(today, 1 - SHOWN_DAYS);
  const startOf = (date: string) => fromZonedTime(`${date}T00:00:00`, timezone);

  const [trends, devices, unassigned] = await Promise.all([
    loadLitterboxTrends(db, {
      petId,
      startTime: startOf(shiftDate(today, -HISTORY_DAYS)),
      endTime: now,
      timezone,
      includeDetails: true,
      onInvalidRow,
    }),
    db
      .selectFrom('device')
      .innerJoin(
        'provider_account',
        'provider_account.id',
        'device.provider_account_id',
      )
      .select([
        'device.id',
        'device.name',
        'device.status',
        'device.last_seen',
        'device.created_at',
        'provider_account.provider',
      ])
      .where('device.type', '=', 'litterbox')
      .where('device.enabled', '=', 1)
      .where('provider_account.enabled', '=', 1)
      .orderBy('device.id')
      .execute(),
    db
      .selectFrom('event')
      .leftJoin('device', 'device.id', 'event.device_id')
      .select(['event.id', 'event.timestamp', 'event.data', 'device.name'])
      .where('event.type', '=', 'litterbox_use')
      .where('event.caused_by', '=', 'unknown')
      .where('event.timestamp', '>=', startOf(firstShown))
      .where('event.timestamp', '<=', now)
      .orderBy('event.timestamp', 'desc')
      .execute(),
  ]);

  const newestBoxOn =
    devices.length === 0
      ? null
      : formatInTimeZone(
          Math.max(...devices.map((device) => device.created_at)),
          timezone,
          'yyyy-MM-dd',
        );
  const days = trends.days.map((day) => ({
    ...countDay(day),
    tracked: day.tracked && !(devices.length > 1 && day.date === newestBoxOn),
    events: day.events,
  }));
  const goodDays = days.filter(
    (day) =>
      day.tracked &&
      day.date < today &&
      newestBoxOn !== null &&
      day.date > newestBoxOn,
  );
  const comparison = comparePees(goodDays, today);

  const boxes = devices.map((device) => ({
    deviceId: device.id,
    name: device.name,
    working: device.status === 'online',
    lastSeen: device.last_seen === null ? null : new Date(device.last_seen),
    sleeps: device.provider === 'mqtt',
  }));
  const shown = days.filter((day) => day.date >= firstShown);
  const todayTracked =
    shown.find((day) => day.date === today)?.tracked ?? false;

  return {
    comparison,
    firstEstimateOn:
      comparison.verdict === 'learning' && devices.length > 0
        ? shiftDate(today, EARLY_AFTER_DAYS - comparison.goodDays)
        : null,
    todayIncomplete: !todayTracked || boxes.some((box) => !box.working),
    lastPee: trends.lastPee,
    lastPoop: trends.lastPoop,
    boxes,
    boxAddedOn: devices.length > 1 ? newestBoxOn : null,
    days: shown,
    pees: shown.flatMap(peesOf),
    totals: totalsOf(goodDays.filter((day) => day.date >= firstShown)),
    unassigned: unassigned.filter((visit) => leftSomething(visit.data)),
  };
}

export type LitterSummary = Awaited<ReturnType<typeof loadLitterSummary>>;

/** Whether a visit is a pee or poop some cat's count is short of. */
function leftSomething(stored: unknown): boolean {
  const data = parseStoredEventData(stored);
  if (data?.type !== 'litterbox_use') return false;
  const type = data.elimination_type ?? 'unknown';
  return hasUrination(type) || hasDefecation(type);
}

function countDay({ date, events }: LitterboxTrendDay) {
  return {
    date,
    pees: events.filter((event) => hasUrination(event.type)).length,
    poops: events.filter((event) => hasDefecation(event.type)).length,
  };
}

function peesOf({ events }: Pick<LitterboxTrendDay, 'events'>) {
  return events
    .filter((event) => hasUrination(event.type))
    .map((event) => ({
      timestamp: event.timestamp,
      ml:
        event.type === 'urination' && event.elimination_weight !== undefined
          ? event.elimination_weight / URINE_G_PER_ML
          : null,
      uncertain: event.straining ?? false,
    }));
}

function totalsOf(
  days: readonly (ReturnType<typeof countDay> &
    Pick<LitterboxTrendDay, 'events'>)[],
) {
  const amounts = days
    .flatMap(peesOf)
    .flatMap((pee) => (pee.ml === null ? [] : [pee.ml]))
    .sort((a, b) => a - b);
  const middle = Math.floor(amounts.length / 2);
  const typical =
    amounts.length % 2 === 1
      ? amounts[middle]
      : (amounts[middle - 1] + amounts[middle]) / 2;
  return {
    days: days.length,
    pees: sum(days.map((day) => day.pees)),
    poops: sum(days.map((day) => day.poops)),
    noPoopDays: days.filter((day) => day.poops === 0).length,
    measuredPees: amounts.length,
    ml: amounts.length === 0 ? null : Math.round(sum(amounts)),
    typicalMl: amounts.length === 0 ? null : Math.round(typical),
  };
}

function shiftDate(date: string, days: number): string {
  return format(addDays(parseISO(date), days), 'yyyy-MM-dd');
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}
