import type { Kysely } from 'kysely';

import type { Database } from '../../database/index.ts';
import { getAppSetting, setAppSetting } from '../settings/appSettings.ts';

/** The action by which a connected box takes one cat's weight. */
export const SET_CAT_WEIGHT_ACTION = 'dev:action.set_cat_weight';

/* Kept apart from the box's orders, where the next change replaces the last. */
const keyOf = (deviceId: number, slot: number) =>
  `cat_weight_by_hand:${deviceId}:${slot}`;

/** Notes that a person has just set a cat's weight in a box, or taken it back. */
export function noteWeightSetByHand(
  db: Kysely<Database>,
  deviceId: number,
  slot: number,
): Promise<void> {
  return setAppSetting(db, keyOf(deviceId, slot), String(Date.now()));
}

/** When a person last did, in epoch milliseconds; 0 for never. */
export async function weightSetByHandAt(
  db: Kysely<Database>,
  deviceId: number,
  slot: number,
): Promise<number> {
  return Number((await getAppSetting(db, keyOf(deviceId, slot))) ?? 0);
}
