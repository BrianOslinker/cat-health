import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';

import {
  down,
  up,
} from '../../src/database/migrations/202612241900_battery_rate.ts';
import { insertDevice, insertProviderAccount } from '../helpers/fixtures.ts';
import {
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

describe('the charge rate kept with a battery reading', () => {
  let ctx: TestDbContext;

  beforeEach(async () => {
    ctx = await createTestDb();
    const account = await insertProviderAccount(ctx.db, { provider: 'mqtt' });
    const device = await insertDevice(ctx.db, {
      provider_account_id: account.id,
    });
    await ctx.db
      .insertInto('battery_reading')
      .values({
        device_id: device.id,
        at: 1_000,
        volts: 3.9,
        percent: 78.43,
        heartbeat_s: 3600,
        rate: 1.2,
      })
      .execute();
  });

  afterEach(() => destroyTestDb(ctx));

  const reading = () =>
    ctx.db.selectFrom('battery_reading').selectAll().executeTakeFirstOrThrow();

  it('goes away and comes back empty, with the reading left as it was', async () => {
    await down(ctx.db);
    assert.equal('rate' in (await reading()), false);
    await up(ctx.db);

    const { rate, percent } = await reading();
    assert.deepEqual([rate, percent], [null, 78.43]);
  });

  it('can be added again after stopping halfway', async () => {
    await up(ctx.db);

    assert.equal((await reading()).rate, 1.2);
  });
});
