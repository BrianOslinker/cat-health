import { addDays, format, parseISO, subDays } from 'date-fns';
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';
import type { Kysely } from 'kysely';
import { boxKind } from 'shared';

import type { Database } from '../../database/index.ts';
import { parseStoredEventData } from '../../database/types/storedEventData.ts';
import {
  buildPetAwayIntervals,
  type TimeInterval,
} from '../analytics/analyticsCoverage.ts';
import { loadAppOffIntervals } from '../analytics/appUptime.ts';
import { isDeviceReachable } from '../devices/deviceEnablement.ts';
import { loadWeighIns } from '../nutrition/dietaryNeeds.ts';
import { dailyMedians, median } from '../pets/weighedDays.ts';
import { dailyAmount } from './dailyAmount.ts';
import {
  countsAsPee,
  hasDefecation,
  hasUrination,
  loadLitterboxTrends,
  type LitterboxTrendDay,
} from './litterboxAnalytics.ts';
import { COMPARE_AFTER_DAYS, comparePees } from './peeComparison.ts';
import { repeatedStrain } from './repeatedStrain.ts';
import { loadUnsteadyScales } from './scaleMovement.ts';

const SHOWN_DAYS = 14;
/** How far back a last visit is looked for, when the boxes changed since. */
const HISTORY_MIN_DAYS = 90;
const URINE_G_PER_ML = 1.05;
const HOUR_MS = 3_600_000;
/** No gap this short is long; past the most, none is ordinary, whatever her own were. */
const LONG_GAP_HOURS = { least: 48, most: 72 } as const;
/** Time the app was off in a day, added up, that may have cost it a visit. */
const APP_OFF_MAX_HOURS = 1;
/** How far back her own gaps say what is ordinary. */
const GAP_HISTORY_DAYS = 28;
/** Good days without one pee before that is worth saying of a cat with no record. */
const NEVER_SEEN_AFTER_DAYS = 3;

/**
 * Hours since the last of `pees` when that is longer than is ordinary for her,
 * or null. `pees` is oldest first; time `away` does not count.
 */
export function longPeeGapHours(
  pees: readonly Date[],
  now: Date,
  away: readonly TimeInterval[],
): number | null {
  const last = pees.at(-1);
  if (!last) return null;
  const from = subDays(now, GAP_HISTORY_DAYS);
  const ownGaps = pees
    .slice(1)
    .map((pee, index) => ({ pee, hours: hoursAtHome(pees[index], pee, away) }))
    .filter(({ pee }) => pee >= from)
    .map(({ hours }) => hours);
  const ordinary = Math.min(
    LONG_GAP_HOURS.most,
    Math.max(LONG_GAP_HOURS.least, ...ownGaps),
  );
  const current = hoursAtHome(last, now, away);
  return current >= ordinary ? current : null;
}

function hoursAtHome(
  start: Date,
  end: Date,
  away: readonly TimeInterval[],
): number {
  return (
    (end.getTime() - start.getTime()) / HOUR_MS - hoursWithin(start, end, away)
  );
}

/** How much of `start` to `end` the intervals cover; they do not overlap. */
function hoursWithin(
  start: Date,
  end: Date,
  intervals: readonly TimeInterval[],
): number {
  const ms = sum(
    intervals.map((interval) =>
      Math.max(
        0,
        Math.min(interval.end.getTime(), end.getTime()) -
          Math.max(interval.start.getTime(), start.getTime()),
      ),
    ),
  );
  return ms / HOUR_MS;
}

/** A pet's litter box summary: her counts, the comparison and the boxes. */
export async function loadLitterSummary(
  db: Kysely<Database>,
  options: {
    petId: number;
    now: Date;
    timezone: string;
    /** Whether a box that is in contact says its scale is failing. */
    hasScaleFault: (deviceId: number) => Promise<boolean>;
    onInvalidRow: (eventId: number) => void;
  },
) {
  const { petId, now, timezone, hasScaleFault, onInvalidRow } = options;
  const today = formatInTimeZone(now, timezone, 'yyyy-MM-dd');
  const firstShown = shiftDate(today, 1 - SHOWN_DAYS);
  const startOf = (date: string) => fromZonedTime(`${date}T00:00:00`, timezone);

  const { boxes: devices, changes } = await loadBoxHistory(db);
  const lastChange = changes.at(-1);
  const countedAfter =
    devices.length === 0 || lastChange === undefined
      ? null
      : formatInTimeZone(lastChange, timezone, 'yyyy-MM-dd');
  /* The first box is where the counting starts, not a change to it. */
  const boxesChangedOn = changes.length > 1 ? countedAfter : null;

  const lookBackTo = shiftDate(today, -HISTORY_MIN_DAYS);
  const historyStart = startOf(
    countedAfter !== null && countedAfter < lookBackTo
      ? countedAfter
      : lookBackTo,
  );

  const [trends, unmatched, firstVisit, away, appOff] = await Promise.all([
    loadLitterboxTrends(db, {
      petId,
      startTime: historyStart,
      endTime: now,
      timezone,
      includeDetails: true,
      onInvalidRow,
    }),
    db
      .selectFrom('event')
      .leftJoin('device', 'device.id', 'event.device_id')
      .select(['event.id', 'event.timestamp', 'event.data', 'device.name'])
      .where('event.type', '=', 'litterbox_use')
      .where('event.caused_by', '=', 'unknown')
      .where('event.timestamp', '>=', historyStart)
      .where('event.timestamp', '<=', now)
      .orderBy('event.timestamp', 'desc')
      .execute(),
    db
      .selectFrom('event')
      .select('timestamp')
      .where('pet_id', '=', petId)
      .where('type', '=', 'litterbox_use')
      .orderBy('timestamp', 'asc')
      .limit(1)
      .executeTakeFirst(),
    buildPetAwayIntervals(db, petId, { start: historyStart, end: now }),
    loadAppOffIntervals(db, { start: historyStart, end: now }),
  ]);

  const appOffHours = (date: string) =>
    hoursWithin(startOf(date), startOf(shiftDate(date, 1)), appOff);
  const days = trends.days.map((day) => ({
    ...countDay(day),
    tracked:
      day.tracked &&
      appOffHours(day.date) < APP_OFF_MAX_HOURS &&
      day.date !== boxesChangedOn,
    events: day.events,
  }));
  const goodDays = days.filter(
    (day) =>
      day.tracked &&
      day.date < today &&
      countedAfter !== null &&
      day.date > countedAfter,
  );
  const comparison = comparePees(goodDays, today);

  const allPees = days.flatMap((day) =>
    day.events.filter(countsAsPee).map((event) => new Date(event.timestamp)),
  );
  const lastPee = allPees.at(-1) ?? null;
  /* Gaps from before the boxes changed also hold visits nothing saw. */
  const ownPees = allPees.filter(
    (pee) =>
      pee === lastPee ||
      (countedAfter !== null && pee >= startOf(shiftDate(countedAfter, 1))),
  );
  const isUnseen = lastPee === null && goodDays.length >= NEVER_SEEN_AFTER_DAYS;
  const longGapHours = longPeeGapHours(ownPees, now, away);

  const unsteady = await loadUnsteadyScales(
    db,
    devices.map(({ id }) => id),
    now,
  );
  const boxes = await Promise.all(
    devices.map(async (device) => {
      const online = device.status === 'online';
      const scaleFault = online && (await hasScaleFault(device.id));
      return {
        deviceId: device.id,
        name: device.name,
        working: online && !scaleFault,
        scaleFault,
        scaleUnsteady: online && unsteady.has(device.id),
        lastSeen: device.last_seen === null ? null : new Date(device.last_seen),
        sleeps: boxKind(device) === 'sleeping',
      };
    }),
  );
  const shown = days.filter((day) => day.date >= firstShown);
  const todayTracked =
    shown.find((day) => day.date === today)?.tracked ?? false;

  const unmatchedPeeDates = new Set(
    unmatched
      .filter((visit) => leftPee(visit.data))
      .map((visit) =>
        formatInTimeZone(visit.timestamp, timezone, 'yyyy-MM-dd'),
      ),
  );
  /* Before her first visit, no pee only says that nothing knew her. */
  const firstSeenOn =
    firstVisit &&
    formatInTimeZone(firstVisit.timestamp, timezone, 'yyyy-MM-dd');
  const isCounted = (date: string) =>
    countedAfter !== null &&
    date > countedAfter &&
    firstSeenOn !== undefined &&
    date > firstSeenOn;
  const knownDays = goodDays.filter((day) => isCounted(day.date));
  const amount = dailyAmount(
    knownDays.map((day) => {
      const pees = peesOf(day).filter((pee) => pee.counted);
      return {
        date: day.date,
        ml: sum(pees.map((pee) => pee.ml ?? 0)),
        isPartial:
          pees.some((pee) => pee.ml === null) ||
          unmatchedPeeDates.has(day.date),
      };
    }),
    {
      today,
      windowDays: SHOWN_DAYS,
      isTodayFull: todayTracked && isCounted(today),
    },
  );
  const weightG =
    amount.recent &&
    (await loadWeightSince(db, petId, {
      from: startOf(amount.recent.from),
      until: now,
      timezone,
    }));

  return {
    comparison,
    firstEstimateOn:
      comparison.verdict === 'learning' && devices.length > 0
        ? shiftDate(
            todayTracked ? today : shiftDate(today, 1),
            COMPARE_AFTER_DAYS - comparison.goodDays,
          )
        : null,
    todayIncomplete: !todayTracked || boxes.some((box) => !box.working),
    lastPee,
    longPeeGap:
      devices.length > 0 && (isUnseen || longGapHours !== null)
        ? { hours: longGapHours }
        : null,
    lastPoop: trends.lastPoop,
    boxes,
    boxesChangedOn,
    days: shown,
    amount:
      devices.length > 0 && firstSeenOn !== undefined
        ? {
            ...amount,
            mlPerKg:
              amount.recent && weightG
                ? amount.recent.mlPerDay / (weightG / 1000)
                : null,
          }
        : null,
    pees: shown.flatMap(peesOf),
    smallPees: shown
      .flatMap(({ events }) => events)
      .filter((event) => hasUrination(event.type) && event.straining)
      .map((event) => event.timestamp),
    smallPoops: shown
      .flatMap(({ events }) => events)
      .filter((event) => event.type === 'defecation' && event.straining)
      .map((event) => event.timestamp),
    repeatedStrain: repeatedStrain(shown.flatMap(({ events }) => events)),
    unassigned: unmatched.filter(
      (visit) =>
        visit.timestamp >= startOf(firstShown) && leftSomething(visit.data),
    ),
  };
}

export type LitterSummary = Awaited<ReturnType<typeof loadLitterSummary>>;

/**
 * The litter boxes in use, and every moment the set of them changed, oldest
 * first. A box that replaces another under the same entry is no change: as
 * many visits are seen as before.
 */
async function loadBoxHistory(db: Kysely<Database>) {
  const [all, switches] = await Promise.all([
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
        'device.enabled',
        'device.config',
        'provider_account.enabled as account_enabled',
        'provider_account.provider',
      ])
      .where('device.type', '=', 'litterbox')
      .orderBy('device.id')
      .execute(),
    db
      .selectFrom('event')
      .innerJoin('device', 'device.id', 'event.device_id')
      .select('event.timestamp')
      .where('device.type', '=', 'litterbox')
      .where('event.type', '=', 'device_enablement')
      .execute(),
  ]);
  return {
    boxes: all.filter(isDeviceReachable),
    changes: [
      ...all.map((box) => box.created_at),
      ...switches.map((change) => change.timestamp.getTime()),
    ].sort((a, b) => a - b),
  };
}

/** Whether a visit is a pee or poop some cat's count is short of. */
function leftSomething(stored: unknown): boolean {
  const data = parseStoredEventData(stored);
  if (data?.type !== 'litterbox_use') return false;
  const type = data.elimination_type ?? 'unknown';
  return hasUrination(type) || hasDefecation(type);
}

function leftPee(stored: unknown): boolean {
  const data = parseStoredEventData(stored);
  return (
    data?.type === 'litterbox_use' &&
    hasUrination(data.elimination_type ?? 'unknown')
  );
}

/** Her middle weight between the two moments, or null when nothing weighed her. */
async function loadWeightSince(
  db: Kysely<Database>,
  petId: number,
  { from, until, timezone }: { from: Date; until: Date; timezone: string },
): Promise<number | null> {
  const weighIns = await loadWeighIns(db, [petId], from, until);
  const inRange = (weighIns.get(petId) ?? []).filter(({ at }) => at >= from);
  const days = dailyMedians(inRange, timezone);
  return days.length === 0 ? null : median(days.map((day) => day.grams));
}

function countDay({ date, events }: LitterboxTrendDay) {
  return {
    date,
    pees: events.filter(countsAsPee).length,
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
      counted: countsAsPee(event),
    }));
}

function shiftDate(date: string, days: number): string {
  return format(addDays(parseISO(date), days), 'yyyy-MM-dd');
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}
