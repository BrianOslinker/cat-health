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
      entities: [
        { type: 'sensor', key: 1, name: 'Miso Weight' },
        { type: 'sensor', key: 2, name: 'Osi Weight' },
        { type: 'sensor', key: 3, name: 'Miso Daily Visits' },
        { type: 'sensor', key: 4, name: 'Osi Daily Visits' },
        { type: 'sensor', key: 5, name: 'Waste Weight' },
        { type: 'binary_sensor', key: 6, name: 'Activity' },
      ],
      states: new Map([
        [1, 4.5],
        [2, null],
        [5, 80],
      ]),
    });
  });

  after(async () => {
    await bench.close();
    await destroyTestDb(ctx);
  });

  it('offers them to the box’s page, also without a list of its cats', async () => {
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
    assert.equal(surface.roster, undefined);
  });

  it('offers no list of its cats as an action', async () => {
    const controller = new LitterboxController(bench.row, bench.deps);
    await bench.connect(controller);
    const client = Reflect.get(controller, 'client') as EspHomeClient;
    mock.method(client.services, 'list', () => [
      { key: 2, name: 'get_cats', args: [], supportsResponse: 2 },
      { ...setCatWeight, supportsResponse: 1 },
    ]);
    Reflect.set(controller, 'controlSurface', undefined);

    const surface = controller.controls();

    assert.ok(surface?.roster);
    assert.deepEqual(
      surface.manifest().actions.map(({ key }) => key),
      ['dev:action.set_cat_weight'],
    );
  });

  it('says what it takes each cat to weigh, by the cat’s number', async () => {
    const controller = new LitterboxController(bench.row, bench.deps);
    await bench.connect(controller);

    for (let i = 0; i < 200; i += 1) {
      const held = controller.heldCatWeights();
      if (held !== 'busy' && held[0]?.grams != null) break;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }

    assert.deepEqual(controller.heldCatWeights(), [
      { slot: 1, name: 'Miso', grams: 4500 },
      { slot: 2, name: 'Osi', grams: null },
    ]);
  });

  it('says nothing of them while a cat is inside', async () => {
    const controller = new LitterboxController(bench.row, bench.deps);
    await bench.connect(controller);
    const values = Reflect.get(controller, 'sensorValues') as Map<
      number,
      unknown
    >;

    values.set(6, true);
    assert.equal(controller.heldCatWeights(), 'busy');
    values.set(6, false);
    assert.notEqual(controller.heldCatWeights(), 'busy');
  });
});
