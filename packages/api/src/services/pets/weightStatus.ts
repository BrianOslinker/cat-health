import { differenceInCalendarDays, parseISO, subDays } from 'date-fns';
import { formatInTimeZone } from 'date-fns-tz';
import type { Kysely } from 'kysely';

import type { Database } from '../../database/index.ts';
import { parseStoredEventData } from '../../database/types/storedEventData.ts';
import { loadTargetEvents } from '../nutrition/dietaryNeeds.ts';
import { targetsAt } from '../nutrition/intakeTargets.ts';
import { setAppSetting } from '../settings/appSettings.ts';
import {
  slowWeightLoss,
  type ScaleWeighIn,
  type SlowWeightLoss,
} from './slowWeightLoss.ts';
import {
  dailyMedians,
  median,
  percentBelow,
  type WeighedDay,
} from './weighedDays.ts';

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
  /** Null while there is an `alert`, which comes first. */
  slowLoss: SlowWeightLoss | null;
}

/** How far back all but a slow loss looks; a warning older than this ends by itself. */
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

  const [weighIns, targetEvents, alertDismissals, slowLossDismissals] =
    await Promise.all([
      loadWeighIns(db, petIds, now),
      loadTargetEvents(db, petIds, now),
      loadDismissals(db, petIds, 'weight_alert'),
      loadDismissals(db, petIds, 'slow_weight_loss'),
    ]);
  const historyStart = subDays(now, HISTORY_DAYS);
  const dayOf = (at: Date) => formatInTimeZone(at, timezone, 'yyyy-MM-dd');

  return petIds.map((petId) => {
    const allWeighIns = weighIns.get(petId) ?? [];
    const days = dailyMedians(
      allWeighIns.filter((weighIn) => weighIn.at >= historyStart),
      timezone,
    );
    const events = targetEvents.get(petId) ?? [];
    const goalG = targetsAt(events, now).targetWeightG;
    const goalSetAt = events.findLast(
      (event) => event.data.type === 'weight_target',
    )?.at;
    const dismissedOn = (dismissals: ReadonlyMap<number, Date>) => {
      const at = dismissals.get(petId);
      return at ? dayOf(at) : null;
    };
    const alert = weightAlert(days, dismissedOn(alertDismissals));
    return {
      petId,
      latest: days.at(-1) ?? null,
      goalG,
      atGoal:
        goalG !== null &&
        goalSetAt !== undefined &&
        isAtGoal(days, goalG, dayOf(goalSetAt)),
      alert,
      slowLoss: alert
        ? null
        : slowWeightLoss(allWeighIns, {
            timezone,
            today: dayOf(now),
            dismissedOn: dismissedOn(slowLossDismissals),
          }),
    };
  });
}

/** What a reader can dismiss about a weight, as its setting is named. */
type WeightNotice = 'weight_alert' | 'slow_weight_loss';

/** Ends a pet's notice as of `now`; what may raise it again is for `weightAlert` and `slowWeightLoss` to decide. */
export async function dismissWeightNotice(
  db: Kysely<Database>,
  petId: number,
  notice: WeightNotice,
  now: Date,
): Promise<void> {
  await setAppSetting(db, dismissalKey(petId, notice), String(now.getTime()));
}

/** Holds epoch milliseconds: the database layer reads ISO text back as a `Date`. */
function dismissalKey(petId: number, notice: WeightNotice): string {
  return `${notice}_dismissed_at:${petId}`;
}

async function loadDismissals(
  db: Kysely<Database>,
  petIds: readonly number[],
  notice: WeightNotice,
): Promise<Map<number, Date>> {
  const petIdOf = new Map(
    petIds.map((petId) => [dismissalKey(petId, notice), petId]),
  );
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

/** Each pet's weigh-ins up to `now`, oldest first: an episode of slow loss is told from the start. */
async function loadWeighIns(
  db: Kysely<Database>,
  petIds: readonly number[],
  now: Date,
): Promise<Map<number, ScaleWeighIn[]>> {
  const rows = await db
    .selectFrom('event')
    .select(['pet_id', 'device_id', 'timestamp', 'data'])
    .where('pet_id', 'in', [...petIds])
    .where('type', '=', 'weight_measurement')
    .where('timestamp', '<=', now)
    .orderBy('timestamp', 'asc')
    .execute();

  const byPet = new Map<number, ScaleWeighIn[]>(petIds.map((id) => [id, []]));
  for (const row of rows) {
    if (row.pet_id == null) continue;
    const data = parseStoredEventData(row.data);
    if (data?.type !== 'weight_measurement') continue;
    byPet.get(row.pet_id)?.push({
      at: row.timestamp,
      grams: data.weight,
      deviceId: row.device_id,
    });
  }
  return byPet;
}

/** The middle of the last weighed days, which is what "her weight now" means to the warning. */
function recentMedian(days: readonly WeighedDay[]): number {
  return median(days.slice(-GROUP_DAYS).map((day) => day.grams));
}

function daysBetween(earlier: WeighedDay, later: WeighedDay): number {
  return differenceInCalendarDays(parseISO(later.date), parseISO(earlier.date));
}

function mean(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}
