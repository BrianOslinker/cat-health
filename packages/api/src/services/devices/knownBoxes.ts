import { Type } from '@fastify/type-provider-typebox';
import type { Kysely } from 'kysely';
import { parseWithSchema } from 'shared';

import type { Database } from '../../database/index.ts';
import type { DiscoveredDevice } from './types.ts';

/** `node` for a box on a broker, `nodeName` for one connected directly. */
const NamedBoxSchema = Type.Object({
  node: Type.Optional(Type.String()),
  nodeName: Type.Optional(Type.String()),
});

/**
 * Leaves out a litter box already added over its other connection. The mains
 * box is on the network and on the broker at once, under the same node name.
 */
export async function withoutKnownBoxes(
  db: Kysely<Database>,
  accountId: number,
  found: DiscoveredDevice[],
): Promise<DiscoveredDevice[]> {
  const elsewhere = await db
    .selectFrom('device')
    .innerJoin(
      'provider_account',
      'provider_account.id',
      'device.provider_account_id',
    )
    .select('device.config')
    .where('device.type', '=', 'litterbox')
    .where('provider_account.provider', '!=', (eb) =>
      eb
        .selectFrom('provider_account as asking')
        .select('asking.provider')
        .where('asking.id', '=', accountId),
    )
    .execute();
  const known = new Set(
    elsewhere.flatMap(({ config }) => {
      const { node, nodeName } = parseWithSchema(NamedBoxSchema, config) ?? {};
      return [node, nodeName].filter((name) => name !== undefined);
    }),
  );
  return found.filter(
    ({ type, name }) => type !== 'litterbox' || !known.has(name),
  );
}
