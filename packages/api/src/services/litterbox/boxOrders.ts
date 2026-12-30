import { randomBytes } from 'node:crypto';

import type { Kysely } from 'kysely';
import {
  BOX_CAT_SLOTS,
  BoxSettingValuesSchema,
  catNameKey,
  catWeightKey,
  parseWithSchema,
  type BoxCheckIn,
  type BoxClean,
  type BoxOrdersDTO,
  type BoxOrderState,
  type BoxSettingValues,
  type PatchBoxSettingsBodyDTO,
} from 'shared';

import type { Database } from '../../database/index.ts';
import type {
  BoxCleanPayload,
  BoxOrderKind,
  BoxOrderTable,
} from '../../database/types/BoxOrderTable.ts';

export const BOX_ORDER_KINDS: readonly BoxOrderKind[] = ['settings', 'clean'];

const DAY_MS = 24 * 60 * 60_000;
/** How long an answer stays worth telling: one that went well, and any other. */
const DONE_SHOWN_MS = DAY_MS;
const NOT_DONE_SHOWN_MS = 7 * DAY_MS;
/** A check-in this soon after an order may have left before it arrived. */
const ORDER_GRACE_MS = 60_000;

/** What each result word makes of an order; any other changes nothing. */
const RESULT_STATES: ReadonlyMap<string, BoxOrderTable['state']> = new Map([
  ['applied', 'applied'],
  ['refused', 'refused'],
  ['changed', 'changed'],
]);

export class BoxOrderRefused extends Error {
  readonly statusCode = 400;
}

/** What firmware that takes orders says when it checks in. */
export type OrderableCheckIn = BoxCheckIn & { set_id: string | null };

/** Only firmware that takes orders names the last one. */
export function takesOrders(
  checkIn: BoxCheckIn | null,
): checkIn is OrderableCheckIn {
  return checkIn?.set_id !== undefined;
}

function orderRow(db: Kysely<Database>, deviceId: number, kind: BoxOrderKind) {
  return db
    .selectFrom('box_order')
    .selectAll()
    .where('device_id', '=', deviceId)
    .where('kind', '=', kind)
    .executeTakeFirst();
}

const settingsIn = (payload: unknown): BoxSettingValues =>
  parseWithSchema(BoxSettingValuesSchema, payload) ?? {};

async function saveOrder(
  db: Kysely<Database>,
  deviceId: number,
  kind: BoxOrderKind,
  payload: BoxSettingValues | BoxCleanPayload,
): Promise<void> {
  const order = {
    order_id: randomBytes(4).toString('hex'),
    payload,
    state: 'waiting' as const,
    asked_at: Date.now(),
    answered_at: null,
  };
  await db
    .insertInto('box_order')
    .values({ device_id: deviceId, kind, ...order })
    .onConflict((conflict) =>
      conflict.columns(['device_id', 'kind']).doUpdateSet(order),
    )
    .execute();
}

async function dropOrder(
  db: Kysely<Database>,
  deviceId: number,
  kind: BoxOrderKind,
): Promise<void> {
  await db
    .deleteFrom('box_order')
    .where('device_id', '=', deviceId)
    .where('kind', '=', kind)
    .execute();
}

/** Forgets every order of a device, answered or not. */
export async function dropBoxOrders(
  db: Kysely<Database>,
  deviceId: number,
): Promise<void> {
  await db.deleteFrom('box_order').where('device_id', '=', deviceId).execute();
}

/** The cats a box names, each by its place in it. */
export const catsOf = (checkIn: BoxCheckIn) =>
  BOX_CAT_SLOTS.flatMap((slot) => {
    const name = checkIn[catNameKey(slot)];
    const key = catWeightKey(slot);
    return name ? [{ slot, key, name, kg: checkIn[key] ?? null }] : [];
  });

/**
 * Adds to what waits, takes back what is null, and gives the whole a new id:
 * the box may be reading the old one right now, and answers for that alone.
 */
export async function changeBoxSettings(
  db: Kysely<Database>,
  deviceId: number,
  checkIn: BoxCheckIn,
  changes: PatchBoxSettingsBodyDTO,
): Promise<void> {
  const known = new Set(catsOf(checkIn).map(({ key }) => key));
  const unknown = BOX_CAT_SLOTS.map(catWeightKey).filter(
    (key) => !known.has(key),
  );
  if (unknown.some((key) => changes[key] != null)) {
    throw new BoxOrderRefused('The box does not know that cat');
  }
  const autoKeys = ['auto_box_weight', 'auto_full_litter'] as const;
  const unsupportedAuto = autoKeys.filter((key) => checkIn[key] == null);
  if (unsupportedAuto.some((key) => changes[key] != null)) {
    throw new BoxOrderRefused(
      'The box does not support automatic weight updates yet',
    );
  }
  await db.transaction().execute(async (trx) => {
    const order = await orderRow(trx, deviceId, 'settings');
    const waiting = order?.state === 'waiting' ? settingsIn(order.payload) : {};
    // A box refuses all of an order that names a cat or setting it has no place for.
    for (const key of unknown) delete waiting[key];
    for (const key of unsupportedAuto) delete waiting[key];
    const merged = Object.entries({ ...waiting, ...changes });
    const values = settingsIn(
      Object.fromEntries(merged.filter(([, value]) => value !== null)),
    );
    if (Object.keys(values).length === 0) {
      await dropOrder(trx, deviceId, 'settings');
      return;
    }
    await saveOrder(trx, deviceId, 'settings', values);
  });
}

/** The last order for each cat's weight, by the cat's number in the box. */
export async function lastWeightOrders(
  db: Kysely<Database>,
  deviceId: number,
): Promise<Map<number, { isWaiting: boolean; askedAtMs: number }>> {
  const order = await orderRow(db, deviceId, 'settings');
  if (!order) return new Map();
  const values = settingsIn(order.payload);
  const last = {
    isWaiting: order.state === 'waiting',
    askedAtMs: order.asked_at,
  };
  return new Map(
    BOX_CAT_SLOTS.flatMap((slot) =>
      values[catWeightKey(slot)] == null ? [] : [[slot, last]],
    ),
  );
}

/**
 * A scoop names the totals it is about. The box may read it an hour later, and
 * must not wipe out a visit from in between.
 */
export async function orderBoxClean(
  db: Kysely<Database>,
  deviceId: number,
  checkIn: BoxCheckIn,
  what: BoxClean | null,
): Promise<void> {
  if (what === null) return dropOrder(db, deviceId, 'clean');
  if (what === 'deep_clean') {
    const at = Math.floor(Date.now() / 1000);
    return saveOrder(db, deviceId, 'clean', { do: what, at });
  }
  const { visits_since_clean: visits, waste_g } = checkIn;
  if (visits == null || waste_g == null) {
    throw new BoxOrderRefused("The box hasn't said what is in it yet");
  }
  return saveOrder(db, deviceId, 'clean', { do: what, visits, waste_g });
}

/** What the broker has to hold for the box: the waiting order, or nothing. */
export async function boxOrderMessage(
  db: Kysely<Database>,
  deviceId: number,
  kind: BoxOrderKind,
): Promise<string> {
  const order = await orderRow(db, deviceId, kind);
  if (order?.state !== 'waiting' || !(order.payload instanceof Object)) {
    return '';
  }
  return JSON.stringify({ id: order.order_id, ...order.payload });
}

export interface AnsweredBoxOrder {
  kind: BoxOrderKind;
  /** Set when the box took a scoop: when that was asked of it. */
  scoopedAt?: Date;
}

/**
 * Takes in what a check-in says of the orders, and returns those it
 * answered. An id is random, so naming it proves the box has read that order,
 * however old the check-in is.
 */
export async function recordBoxAnswers(
  db: Kysely<Database>,
  deviceId: number,
  checkIn: BoxCheckIn,
): Promise<AnsweredBoxOrder[]> {
  const answers = {
    settings: { id: checkIn.set_id, result: checkIn.set_result },
    clean: { id: checkIn.clean_id, result: checkIn.clean_result },
  };
  const answered: AnsweredBoxOrder[] = [];
  for (const kind of BOX_ORDER_KINDS) {
    const { id, result } = answers[kind];
    const state = RESULT_STATES.get(result ?? '');
    if (!id || !state) continue;
    const order = await db
      .updateTable('box_order')
      .set({ state, answered_at: Date.now() })
      .where('device_id', '=', deviceId)
      .where('kind', '=', kind)
      .where('order_id', '=', id)
      .where('state', '=', 'waiting')
      .returning(['payload', 'asked_at'])
      .executeTakeFirst();
    if (!order) continue;
    const isScoop =
      kind === 'clean' &&
      state === 'applied' &&
      cleanIn(order.payload) === 'scoop';
    answered.push({
      kind,
      ...(isScoop ? { scoopedAt: new Date(order.asked_at) } : {}),
    });
  }
  return answered;
}

/** `readAtMs`: the last check-in by which the box had read what waited. */
export async function getBoxOrders(
  db: Kysely<Database>,
  deviceId: number,
  checkIn: BoxCheckIn,
  readAtMs: number | null,
): Promise<
  Pick<BoxOrdersDTO, 'current' | 'isAtZero' | 'cats' | 'settings' | 'clean'>
> {
  const [settings, clean] = await Promise.all([
    orderRow(db, deviceId, 'settings'),
    orderRow(db, deviceId, 'clean'),
  ]);

  const standing = (order: NonNullable<typeof settings>) => {
    const isSkipped =
      order.state === 'waiting' &&
      readAtMs !== null &&
      readAtMs > order.asked_at + ORDER_GRACE_MS;
    const state: BoxOrderState = isSkipped ? 'not_taken' : order.state;
    const atMs = order.answered_at ?? order.asked_at;
    return { state, at: new Date(atMs).toISOString() };
  };
  const isTold = ({ state, answered_at }: NonNullable<typeof settings>) => {
    if (answered_at === null) return true;
    const shownMs = state === 'applied' ? DONE_SHOWN_MS : NOT_DONE_SHOWN_MS;
    return Date.now() - answered_at < shownMs;
  };

  return {
    current: {
      litter_full_kg: checkIn.litter_full_kg || null,
      deep_clean_days: checkIn.deep_clean_days ?? null,
      box_g: checkIn.box_g ?? null,
      lid_g: checkIn.lid_g ?? null,
      measured_box_g: checkIn.measured_box_g ?? null,
      auto_box_weight: checkIn.auto_box_weight ?? null,
      auto_full_litter: checkIn.auto_full_litter ?? null,
      scale_kg: checkIn.scale_kg ?? null,
    },
    isAtZero:
      Math.round(checkIn.waste_g ?? NaN) === 0 &&
      checkIn.visits_since_clean === 0,
    cats: catsOf(checkIn).map(({ key, name, kg }) => ({ key, name, kg })),
    settings:
      settings && isTold(settings)
        ? { ...standing(settings), values: settingsIn(settings.payload) }
        : null,
    clean:
      clean && isTold(clean)
        ? { ...standing(clean), what: cleanIn(clean.payload) }
        : null,
  };
}

function cleanIn(payload: unknown): BoxClean {
  const isDeepClean =
    payload instanceof Object && 'do' in payload && payload.do === 'deep_clean';
  return isDeepClean ? 'deep_clean' : 'scoop';
}
