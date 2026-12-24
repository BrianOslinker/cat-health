import type { Kysely } from 'kysely';

import type { Database } from '../../database/index.ts';
import {
  deleteAppSetting,
  getAppSetting,
  setAppSetting,
} from '../settings/appSettings.ts';

function mainFoodKey(petId: number): string {
  return `main_food:${petId}`;
}

/** The food chosen as a pet's main one, or null; it may have been deleted since. */
export async function loadMainFoodId(
  db: Kysely<Database>,
  petId: number,
): Promise<number | null> {
  const stored = await getAppSetting(db, mainFoodKey(petId));
  return stored === null ? null : Number(stored);
}

/** Null forgets the choice. */
export async function saveMainFoodId(
  db: Kysely<Database>,
  petId: number,
  foodId: number | null,
): Promise<void> {
  if (foodId === null) {
    await deleteAppSetting(db, mainFoodKey(petId));
    return;
  }
  await setAppSetting(db, mainFoodKey(petId), String(foodId));
}
