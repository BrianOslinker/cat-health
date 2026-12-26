import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';

import {
  benchMockEspHomeDevice,
  type MockDeviceBench,
} from '../../../../../../test/helpers/mockEspHomeDevice.ts';
import {
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../../../../../../test/helpers/testDb.ts';
import { getDepositsSinceScoop } from '../../../../litterbox/depositsSinceScoop.ts';
import { insertLitterboxEvent } from '../../../../../../test/helpers/fixtures.ts';
import { LitterboxController } from '../LitterboxController.ts';

const WASTE = 1;
const VISITS = 2;
const WEIGHT = 3;

describe('a scoop the box did not notice, told with its button', () => {
  let ctx: TestDbContext;
  let bench: MockDeviceBench;
  let controller: LitterboxController;

  beforeEach(async () => {
    ctx = await createTestDb();
    bench = await benchMockEspHomeDevice(ctx, {
      type: 'litterbox',
      config: {},
      entities: [
        { type: 'sensor', key: WASTE, name: 'Waste Weight' },
        { type: 'sensor', key: VISITS, name: 'Visits since clean' },
        { type: 'sensor', key: WEIGHT, name: 'Unfiltered Weight' },
        { type: 'button', key: 4, name: 'Reset Clean' },
        { type: 'button', key: 5, name: 'Measure Scale Noise' },
      ],
      states: new Map([
        [WASTE, 17],
        [VISITS, 2],
      ]),
    });
    controller = new LitterboxController(bench.row, bench.deps);
    await bench.connect(controller);
  });

  afterEach(async () => {
    mock.timers.reset();
    await bench.close();
    await destroyTestDb(ctx);
  });

  const press = async (button: string) => {
    const surface = controller.controls();
    assert.ok(surface);
    const { status } = await surface.submit({
      kind: 'action',
      key: `dev:button.${button}`,
      args: {},
    });
    assert.equal(status, 'applied');
  };
  const reachZero = async () => {
    await bench.device.publish(WASTE, 0);
    await bench.device.publish(VISITS, 0);
    // The write is queued behind the reading.
    await new Promise((resolve) => setTimeout(resolve, 50));
  };
  const scoops = () =>
    ctx.db
      .selectFrom('event')
      .select(['data', 'caused_by'])
      .where('type', '=', 'litterbox_maintenance')
      .execute();

  it('is recorded once the box is at zero, and clears the deposits', async () => {
    await insertLitterboxEvent(ctx.db, {
      pet_id: null,
      device_id: bench.row.id,
      timestamp: new Date(Date.now() - 60_000),
      elimination_type: 'defecation',
    });
    await press('reset_clean');
    await reachZero();

    assert.deepEqual(await scoops(), [
      {
        data: { type: 'litterbox_maintenance', maintenance_type: 'scoop' },
        caused_by: 'human',
      },
    ]);
    assert.equal((await getDepositsSinceScoop(ctx.db, [bench.row.id])).size, 0);
  });

  it('is not recorded when the box ignores the button', async () => {
    await press('reset_clean');
    await bench.device.publish(WEIGHT, 5.4);
    await bench.device.publish(WASTE, 17);
    await new Promise((resolve) => setTimeout(resolve, 50));

    assert.deepEqual(await scoops(), []);
  });

  it('is not recorded for a zero long after the button', async () => {
    await press('reset_clean');
    mock.timers.enable({ apis: ['Date'], now: Date.now() + 60_000 });
    await reachZero();

    assert.deepEqual(await scoops(), []);
  });

  it('is not recorded when the box gets to zero without the button', async () => {
    await press('measure_scale_noise');
    await reachZero();

    assert.deepEqual(await scoops(), []);
  });
});
