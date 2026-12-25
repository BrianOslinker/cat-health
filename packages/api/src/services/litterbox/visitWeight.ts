import type { Kysely, Transaction } from 'kysely';

import type { Database } from '../../database/index.ts';
import type { EventAttributionColumns } from '../../domain/eventAttribution.ts';

/**
 * Puts the weight measured during a visit down to whoever the visit is put down
 * to: left behind, it would count as the other cat's latest weight.
 */
export async function moveVisitWeight(
  db: Kysely<Database>,
  visitId: number,
  attribution: EventAttributionColumns,
): Promise<boolean> {
  const { numUpdatedRows } = await db
    .updateTable('event')
    .set(attribution)
    .where('parent_event_id', '=', visitId)
    .where('type', '=', 'weight_measurement')
    .where((eb) =>
      eb.or([
        eb('pet_id', 'is distinct from', attribution.pet_id),
        eb('caused_by', '!=', attribution.caused_by),
      ]),
    )
    .executeTakeFirst();
  return numUpdatedRows > 0n;
}

/** Marks that a person deleted the visit's weight, so no re-score takes it again. */
export async function markVisitWeightRemoved(
  trx: Transaction<Database>,
  visitId: number,
): Promise<void> {
  const visit = await trx
    .selectFrom('event')
    .select('data')
    .where('id', '=', visitId)
    .executeTakeFirst();
  if (visit?.data.type !== 'litterbox_use') return;
  await trx
    .updateTable('event')
    .set({ data: { ...visit.data, cat_weight_removed: true } })
    .where('id', '=', visitId)
    .execute();
}
