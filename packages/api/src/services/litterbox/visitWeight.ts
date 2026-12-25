import type { Transaction } from 'kysely';

import type { Database } from '../../database/index.ts';

/** Marks that a person deleted the visit's weight, which the visit's page then says. */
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
