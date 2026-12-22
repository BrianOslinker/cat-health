import { differenceInCalendarDays, parseISO, subDays } from 'date-fns';
import { formatInTimeZone } from 'date-fns-tz';
import type { Kysely } from 'kysely';

import type { Database } from '../../database/index.ts';
import { parseStoredEventData } from '../../database/types/storedEventData.ts';
import { loadTargetEvents } from '../nutrition/dietaryNeeds.ts';
import { targetsAt, type WeighIn } from '../nutrition/intakeTargets.ts';
import { setAppSetting } from '../settings/appSettings.ts';

/** One day she was weighed on: the middle of its readings, and when the last was taken. */
export interface WeighedDay {
  /** `yyyy-MM-dd` in the reader's timezone. */
  date: string;
  grams: number;
  at: Date;
}

/** A fast loss she has not recovered from. */
export interface WeightAlert {
  /** The last day she was still at her weight from before the drop, `yyyy-MM-dd`. */
  since: string;
  lossG: number;
  lossPercent: number;
}

/** Where a pet's weight stands today. */
export interface WeightStatus {
  petId: number;
  /** Null when she was never weighed inside the history window. */
  latest: WeighedDay | null;
  goalG: number | null;
  atGoal: boolean;
  alert: WeightAlert | null;
}

/** How far back weigh-ins are read; a warning older than this ends by itself. */
const HISTORY_DAYS = 180;

/** Weighed days on each side of the comparison; three, so one odd day moves neither. */
const GROUP_DAYS = 3;
const RECENT_SPAN_MAX_DAYS = 7;
/** Days between a baseline day and the middle recent day. */
const BASELINE_GAP = { min: 4, ideal: 7, max: 11 } as const;

/** The top of the 0.5–2 % a week published for planned loss; see `aaha-2014` in `docs/nutrition-sources.md`. */
const FAST_LOSS_PERCENT_A_WEEK = 2;
/** A loss smaller than this counts as recovered. */
const RECOVERED_WITHIN_PERCENT = 1.5;
/** How much further she has to fall for a dismissed loss to be raised again. */
const FURTHER_LOSS_PERCENT = 1;
/** How close to her earlier weight a day still counts as before the drop. */
const BEFORE_DROP_WITHIN_PERCENT = 1;

const AT_GOAL_ENTER_G = 100;
const AT_GOAL_LEAVE_G = 150;

/** `weighIns`, oldest first, as one middle value per calendar day in `timezone`. */
export function dailyMedians(
  weighIns: readonly WeighIn[],
  timezone: string,
): WeighedDay[] {
  const byDate = new Map<string, WeighIn[]>();
  for (const weighIn of weighIns) {
    const date = formatInTimeZone(weighIn.at, timezone, 'yyyy-MM-dd');
    const day = byDate.get(date);
    if (day) day.push(weighIn);
    else byDate.set(date, [weighIn]);
  }
  return [...byDate].map(([date, day]) => ({
    date,
    grams: median(day.map((weighIn) => weighIn.grams)),
    at: day[day.length - 1].at,
  }));
}

/**
 * The warning in effect after the last of `days`, or null. It is raised by a
 * fast loss and ends when the weight comes back or on `dismissedOn`
 * (`yyyy-MM-dd`), not when the loss merely slows. `days` is oldest first.
 */
export function weightAlert(
  days: readonly WeighedDay[],
  dismissedOn: string | null,
): WeightAlert | null {
  const dismissedAtG =
    dismissedOn === null
      ? null
      : recentMedian(days.filter((day) => day.date <= dismissedOn));
  let raised: { beforeG: number; since: string } | null = null;

  for (let count = 1; count <= days.length; count += 1) {
    const upTo = days.slice(Math.max(0, count - HISTORY_DAYS), count);
    const { date } = upTo[upTo.length - 1];
    if (dismissedOn !== null && date <= dismissedOn) continue;

    const nowG = recentMedian(upTo);
    if (
      raised &&
      percentBelow(raised.beforeG, nowG) < RECOVERED_WITHIN_PERCENT
    ) {
      raised = null;
    }
    if (raised) continue;

    const drop = fastLoss(upTo);
    if (!drop) continue;
    const isDismissedDrop =
      dismissedOn !== null &&
      dismissedAtG !== null &&
      drop.baselineStart <= dismissedOn &&
      percentBelow(dismissedAtG, nowG) < FURTHER_LOSS_PERCENT;
    if (!isDismissedDrop) raised = drop;
  }

  if (!raised) return null;
  const nowG = recentMedian(days);
  return {
    since: raised.since,
    lossG: Math.round(raised.beforeG - nowG),
    lossPercent: Math.round(percentBelow(raised.beforeG, nowG)),
  };
}

/** The loss that the last days of `days` show against about a week earlier, or null when it is not fast or cannot be told. */
function fastLoss(
  days: readonly WeighedDay[],
): { beforeG: number; since: string; baselineStart: string } | null {
  const recent = days.slice(-GROUP_DAYS);
  if (recent.length < GROUP_DAYS) return null;
  if (daysBetween(recent[0], recent[GROUP_DAYS - 1]) > RECENT_SPAN_MAX_DAYS) {
    return null;
  }

  const middle = recent[Math.floor(GROUP_DAYS / 2)];
  const offIdeal = (day: WeighedDay) =>
    Math.abs(daysBetween(day, middle) - BASELINE_GAP.ideal);
  const baseline = days
    .slice(0, -GROUP_DAYS)
    .filter((day) => {
      const gap = daysBetween(day, middle);
      return gap >= BASELINE_GAP.min && gap <= BASELINE_GAP.max;
    })
    .sort((a, b) => offIdeal(a) - offIdeal(b))
    .slice(0, GROUP_DAYS);
  if (baseline.length < GROUP_DAYS) return null;

  const beforeG = median(baseline.map((day) => day.grams));
  const gapDays =
    mean(baseline.map((day) => daysBetween(day, middle))) -
    mean(recent.map((day) => daysBetween(day, middle)));
  const percentAWeek =
    (percentBelow(beforeG, recentMedian(days)) * 7) / gapDays;
  if (percentAWeek < FAST_LOSS_PERCENT_A_WEEK) return null;

  const baselineDates = baseline.map((day) => day.date).sort();
  const lastBefore = days.findLast(
    (day) => percentBelow(beforeG, day.grams) <= BEFORE_DROP_WITHIN_PERCENT,
  );
  return {
    beforeG,
    since: lastBefore?.date ?? baselineDates[baselineDates.length - 1],
    baselineStart: baselineDates[0],
  };
}

/**
 * Whether she is at her goal. Reaching it takes `AT_GOAL_ENTER_G`; leaving it
 * takes `AT_GOAL_LEAVE_G`, so scale noise at the edge does not flip it. Only
 * days from `goalSetOn` count, or her last one when there are none.
 */
export function isAtGoal(
  days: readonly WeighedDay[],
  goalG: number,
  goalSetOn: string,
): boolean {
  const sinceSet = days.filter((day) => day.date >= goalSetOn);
  const judged = sinceSet.length > 0 ? sinceSet : days.slice(-1);
  let atGoal = false;
  for (const day of judged) {
    const away = Math.abs(toShownGrams(day.grams) - toShownGrams(goalG));
    atGoal = away <= (atGoal ? AT_GOAL_LEAVE_G : AT_GOAL_ENTER_G);
  }
  return atGoal;
}

/** Grams to the 10 g a weight is shown at, so the label agrees with the numbers beside it. */
function toShownGrams(grams: number): number {
  return Math.round(grams / 10) * 10;
}

/** The weight status of each pet asked for, in the same order. */
export async function loadWeightStatuses(
  db: Kysely<Database>,
  petIds: readonly number[],
  { now, timezone }: { now: Date; timezone: string },
): Promise<WeightStatus[]> {
  if (petIds.length === 0) return [];

  const [weighIns, targetEvents, dismissals] = await Promise.all([
    loadRecentWeighIns(db, petIds, now),
    loadTargetEvents(db, petIds, now),
    loadDismissals(db, petIds),
  ]);
  const dayOf = (at: Date) => formatInTimeZone(at, timezone, 'yyyy-MM-dd');

  return petIds.map((petId) => {
    const days = dailyMedians(weighIns.get(petId) ?? [], timezone);
    const events = targetEvents.get(petId) ?? [];
    const goalG = targetsAt(events, now).targetWeightG;
    const goalSetAt = events.findLast(
      (event) => event.data.type === 'weight_target',
    )?.at;
    const dismissedAt = dismissals.get(petId);
    return {
      petId,
      latest: days.at(-1) ?? null,
      goalG,
      atGoal:
        goalG !== null &&
        goalSetAt !== undefined &&
        isAtGoal(days, goalG, dayOf(goalSetAt)),
      alert: weightAlert(days, dismissedAt ? dayOf(dismissedAt) : null),
    };
  });
}

/** Ends a pet's warning as of `now`; what may raise it again is `weightAlert`'s to decide. */
export async function dismissWeightAlert(
  db: Kysely<Database>,
  petId: number,
  now: Date,
): Promise<void> {
  await setAppSetting(db, dismissalKey(petId), String(now.getTime()));
}

/** Holds epoch milliseconds: the database layer reads ISO text back as a `Date`. */
function dismissalKey(petId: number): string {
  return `weight_alert_dismissed_at:${petId}`;
}

async function loadDismissals(
  db: Kysely<Database>,
  petIds: readonly number[],
): Promise<Map<number, Date>> {
  const petIdOf = new Map(petIds.map((petId) => [dismissalKey(petId), petId]));
  const rows = await db
    .selectFrom('app_setting')
    .select(['key', 'value'])
    .where('key', 'in', [...petIdOf.keys()])
    .execute();

  const dismissals = new Map<number, Date>();
  for (const { key, value } of rows) {
    const petId = petIdOf.get(key);
    const at = new Date(Number(value));
    if (petId === undefined || Number.isNaN(at.getTime())) continue;
    dismissals.set(petId, at);
  }
  return dismissals;
}

/** Each pet's weigh-ins inside the history window, oldest first. */
async function loadRecentWeighIns(
  db: Kysely<Database>,
  petIds: readonly number[],
  now: Date,
): Promise<Map<number, WeighIn[]>> {
  const rows = await db
    .selectFrom('event')
    .select(['pet_id', 'timestamp', 'data'])
    .where('pet_id', 'in', [...petIds])
    .where('type', '=', 'weight_measurement')
    .where('timestamp', '>=', subDays(now, HISTORY_DAYS))
    .where('timestamp', '<=', now)
    .orderBy('timestamp', 'asc')
    .execute();

  const byPet = new Map<number, WeighIn[]>(petIds.map((id) => [id, []]));
  for (const row of rows) {
    if (row.pet_id == null) continue;
    const data = parseStoredEventData(row.data);
    if (data?.type !== 'weight_measurement') continue;
    byPet.get(row.pet_id)?.push({ at: row.timestamp, grams: data.weight });
  }
  return byPet;
}

/** The middle of the last weighed days, which is what "her weight now" means to the warning. */
function recentMedian(days: readonly WeighedDay[]): number {
  return median(days.slice(-GROUP_DAYS).map((day) => day.grams));
}

function percentBelow(beforeG: number, nowG: number): number {
  return ((beforeG - nowG) / beforeG) * 100;
}

function daysBetween(earlier: WeighedDay, later: WeighedDay): number {
  return differenceInCalendarDays(parseISO(later.date), parseISO(earlier.date));
}

function mean(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/** The middle value, or the mean of the two middle values; NaN for none. */
function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle];
  return (sorted[middle - 1] + sorted[middle]) / 2;
}
