import assert from 'node:assert/strict';
import { after, before, describe, it, mock } from 'node:test';
import {
  type EspHomeClient,
  ServiceArgType,
  type ServiceEntity,
} from 'esphome-client';

import {
  benchMockEspHomeDevice,
  type MockDeviceBench,
} from '../../../../../../test/helpers/mockEspHomeDevice.ts';
import {
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../../../../../../test/helpers/testDb.ts';
import { LitterboxController } from '../LitterboxController.ts';

const setCatWeight: ServiceEntity = {
  key: 1,
  name: 'set_cat_weight',
  args: [
    { name: 'cat', type: ServiceArgType.INT },
    { name: 'weight', type: ServiceArgType.FLOAT },
  ],
  supportsResponse: 0,
};

describe('a box that takes its cats’ weights', () => {
  let ctx: TestDbContext;
  let bench: MockDeviceBench;

  before(async () => {
    ctx = await createTestDb();
    bench = await benchMockEspHomeDevice(ctx, {
      type: 'litterbox',
      config: {},
      entities: [],
      states: new Map(),
    });
  });

  after(async () => {
    await bench.close();
    await destroyTestDb(ctx);
  });

  it('offers them to the box’s page and to the roster', async () => {
    const controller = new LitterboxController(bench.row, bench.deps);
    await bench.connect(controller);
    const client = Reflect.get(controller, 'client') as EspHomeClient;
    mock.method(client.services, 'list', () => [setCatWeight]);
    Reflect.set(controller, 'controlSurface', undefined);

    const surface = controller.controls();

    assert.ok(surface);
    assert.deepEqual(
      surface.manifest().actions.map(({ key }) => key),
      ['dev:action.set_cat_weight'],
    );
    assert.deepEqual(surface.roster?.()?.remotePets, ['1', '2', '3', '4', '5']);
  });
});
