import { subHours } from 'date-fns';
import { sql, type Kysely } from 'kysely';
import {
  DEVICE_SIGNAL_KEYS,
  UNSTEADY_SCALE_MOVEMENTS,
  type DecodedLitterboxVisitFrame,
  type DeviceSignal,
  type DeviceType,
} from 'shared';

import type { Database } from '../../database/index.ts';
import type { LitterboxUseEventData } from '../../domain/events.ts';
import { flagSignal } from '../devices/signalBuilders.ts';
import { deleteAppSetting, setAppSetting } from '../settings/appSettings.ts';

/** The share of the lightest cat's weight that could still be a cat. */
const CAT_SHARE = 0.5;
/** A cat stands for at least this long; a knock does not. */
const HOLD_S = 1;
const BURST = {
  movements: UNSTEADY_SCALE_MOVEMENTS,
  withinMs: 60 * 60_000,
} as const;
const WARN_FOR_HOURS = 12;

/**
 * Whether a trace never held, for a second, the weight of anything that could
 * be a cat. False while no cat has a weight to compare with.
 */
export function heldNoCat({
  weightsG,
  sampleRateHz,
  catWeightsG,
}: {
  weightsG: readonly number[];
  sampleRateHz: number;
  catWeightsG: readonly number[];
}): boolean {
  if (catWeightsG.length === 0) return false;
  const thresholdG = CAT_SHARE * Math.min(...catWeightsG);
  const needed = Math.min(
    weightsG.length,
    Math.max(1, Math.round(HOLD_S * sampleRateHz)),
  );
  let held = 0;
  for (const weightG of weightsG) {
    held = weightG >= thresholdG ? held + 1 : 0;
    if (held >= needed) return false;
  }
  return true;
}

/**
 * The mark for a record that held no cat. The tail of a longer sit and a record
 * that lost samples do not show all that was on the scale, so neither gets it.
 */
export function belowCatWeight(
  trace: Parameters<typeof heldNoCat>[0],
  trailer?: DecodedLitterboxVisitFrame['trailer'],
): Pick<LitterboxUseEventData, 'below_cat_weight'> {
  const isPartial =
    trailer !== undefined &&
    (trailer.continued || trailer.stored < trailer.samples);
  return !isPartial && heldNoCat(trace) ? { below_cat_weight: true } : {};
}

/** `isScaleMovement`, for a query on the event table. */
export const scaleMovementRow = () =>
  sql<boolean>`(event.caused_by = 'unknown'
    and event.type = 'litterbox_use'
    and coalesce(json_extract(event.data, '$.elimination_type') = 'no_elimination', 0)
    and coalesce(json_extract(event.data, '$.below_cat_weight'), 0))`;

/** When the first burst among `movements`, oldest first, began. */
export function unsteadySince(movements: readonly Date[]): Date | null {
  const start = movements.find((from, index) => {
    const last = movements.at(index + BURST.movements - 1);
    return (
      last !== undefined && last.getTime() - from.getTime() <= BURST.withinMs
    );
  });
  return start ?? null;
}

const repairKey = (boxId: number) => `scale_repaired_at:${boxId}`;

/**
 * Starts the count of movements again from `at`. Holds epoch milliseconds: the
 * database layer reads ISO text back as a `Date`.
 */
export async function recordScaleRepair(
  db: Kysely<Database>,
  boxId: number,
  at: Date,
): Promise<void> {
  await setAppSetting(db, repairKey(boxId), String(at.getTime()));
}

export async function undoScaleRepair(
  db: Kysely<Database>,
  boxId: number,
): Promise<void> {
  await deleteAppSetting(db, repairKey(boxId));
}

/** When each box was last said to be repaired; one that no longer affects the warning is left out. */
export async function loadScaleRepairs(
  db: Kysely<Database>,
  boxIds: readonly number[],
  now: Date = new Date(),
): Promise<Map<number, Date>> {
  const boxIdOf = new Map(boxIds.map((id) => [repairKey(id), id]));
  if (boxIdOf.size === 0) return new Map();
  const rows = await db
    .selectFrom('app_setting')
    .select(['key', 'value'])
    .where('key', 'in', [...boxIdOf.keys()])
    .execute();

  const since = subHours(now, WARN_FOR_HOURS);
  const repairs = new Map<number, Date>();
  for (const { key, value } of rows) {
    const boxId = boxIdOf.get(key);
    const at = new Date(Number(value));
    if (boxId !== undefined && at >= since) repairs.set(boxId, at);
  }
  return repairs;
}

/** Which of these litterboxes have a scale that has lately moved again and again with no cat on it. */
export async function loadUnsteadyScales(
  db: Kysely<Database>,
  boxIds: readonly number[],
  now: Date = new Date(),
): Promise<Set<number>> {
  if (boxIds.length === 0) return new Set();

  const readMovements = db
    .selectFrom('event')
    .select(['device_id', 'timestamp'])
    .where('device_id', 'in', [...boxIds])
    .where('timestamp', '>=', subHours(now, WARN_FOR_HOURS))
    .where('timestamp', '<=', now)
    .where(scaleMovementRow())
    .orderBy('timestamp', 'asc')
    .execute();
  const [movements, repairs] = await Promise.all([
    readMovements,
    loadScaleRepairs(db, boxIds, now),
  ]);

  return new Set(
    boxIds.filter((id) => {
      const repairedAt = repairs.get(id);
      const own = movements
        .filter(({ device_id }) => device_id === id)
        .map(({ timestamp }) => timestamp)
        .filter((at) => repairedAt === undefined || at > repairedAt);
      return unsteadySince(own) !== null;
    }),
  );
}

/** Attach a warning to every litterbox in `devices`, in place, whose scale is unsteady. */
export async function attachUnsteadyScales(
  db: Kysely<Database>,
  devices: readonly {
    id: number;
    type: DeviceType;
    signals?: DeviceSignal[];
  }[],
): Promise<void> {
  const boxes = devices.filter(({ type }) => type === 'litterbox');
  const unsteady = await loadUnsteadyScales(
    db,
    boxes.map(({ id }) => id),
  );
  for (const box of boxes) {
    if (!unsteady.has(box.id)) continue;
    box.signals = [
      ...(box.signals ?? []),
      flagSignal(
        { key: DEVICE_SIGNAL_KEYS.SCALE_UNSTEADY, icon: 'scale' },
        true,
        { key: 'devices.signals.values.check_wiring' },
      ),
    ];
  }
}
