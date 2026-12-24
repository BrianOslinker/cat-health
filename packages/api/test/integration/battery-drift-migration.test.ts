import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';

import {
  down,
  up,
} from '../../src/database/migrations/202612241200_battery_drift.ts';
import { insertDevice, insertProviderAccount } from '../helpers/fixtures.ts';
import {
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

describe('the scale levels kept with a battery reading', () => {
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
        percent: 78,
        heartbeat_s: 3600,
        base_g: 5120.4,
      })
      .execute();
  });

  afterEach(() => destroyTestDb(ctx));

  const reading = () =>
    ctx.db.selectFrom('battery_reading').selectAll().executeTakeFirstOrThrow();

  it('go away again with the readings left as they were', async () => {
    await down(ctx.db);
    const row = await reading();

    assert.equal(row.volts, 3.9);
    assert.equal(row.percent, 78);
    assert.equal('base_g' in row, false);
  });

  it('are empty for readings from before', async () => {
    await down(ctx.db);
    await up(ctx.db);

    const { base_g, warm_g, cold_offset_g } = await reading();
    assert.deepEqual([base_g, warm_g, cold_offset_g], [null, null, null]);
  });

  it('can be added again after stopping halfway', async () => {
    await up(ctx.db);

    assert.equal((await reading()).base_g, 5120.4);
  });
});
