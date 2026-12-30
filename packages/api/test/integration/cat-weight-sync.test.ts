import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { PatchBoxSettingsBodyDTO } from 'shared';

import { composeControlSurface } from '../../src/services/devices/control/composeControlSurface.ts';
import { DeviceControl } from '../../src/services/devices/control/DeviceControl.ts';
import type { Settlement } from '../../src/services/devices/control/types.ts';
import { EventBus } from '../../src/services/devices/EventBus.ts';
import type {
  CatWeightHolder,
  DeviceController,
  HeldCatWeight,
} from '../../src/services/devices/types.ts';
import type { IntegrationManager } from '../../src/services/devices/IntegrationManager.ts';
import {
  noteWeightSetByHand,
  SET_CAT_WEIGHT_ACTION,
} from '../../src/services/litterbox/handSetWeights.ts';
import { setAppSetting } from '../../src/services/settings/appSettings.ts';
import {
  CatWeightSync,
  trustedWeights,
} from '../../src/services/litterbox/catWeightSync.ts';
import {
  createStubAccountManager,
  createStubDeviceController,
} from '../helpers/accountManagerDoubles.ts';
import {
  insertDevice,
  insertLitterboxEvent,
  insertPet,
  insertPetPresenceEvent,
  insertProviderAccount,
  insertWeightMeasurementEvent,
} from '../helpers/fixtures.ts';
import { createTestIntegrationManager } from '../helpers/integrationManager.ts';
import {
  createTestApp,
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

const HOUR_MS = 3_600_000;
const hoursAgo = (hours: number) => new Date(Date.now() - hours * HOUR_MS);
const quiet = { log: () => {}, warn: () => {} };

describe('the cats’ weights in the litter boxes', () => {
  let ctx: TestDbContext;
  let eventBus: EventBus;
  let integrationManager: IntegrationManager;
  let accountId: number;
  let miso: number;
  let sync: CatWeightSync;
  const controllers = new Map<number, DeviceController>();

  /** Visits to some box, newest last, one an hour up to an hour ago. */
  const visits = async (petId: number, ...grams: number[]) => {
    for (const [index, weight] of grams.entries()) {
      const timestamp = hoursAgo(grams.length - index);
      const visit = await insertLitterboxEvent(ctx.db, {
        pet_id: petId,
        timestamp,
      });
      await insertWeightMeasurementEvent(ctx.db, {
        pet_id: petId,
        parent_event_id: visit.id,
        weight,
        timestamp,
      });
    }
  };

  const addBox = async (
    held: () => HeldCatWeight[] | 'busy',
    overrides: Partial<DeviceController> = {},
  ) => {
    const device = await insertDevice(ctx.db, {
      provider_account_id: accountId,
      external_id: `box-${controllers.size}`,
      type: 'litterbox',
    });
    const controller: DeviceController & CatWeightHolder = {
      ...createStubDeviceController(device, overrides),
      heldCatWeights: held,
    };
    controllers.set(device.id, controller);
    return device.id;
  };

  /** A box that stays connected, and keeps what it is sent. */
  const addConnected = async (
    kept: HeldCatWeight[],
    isBusy = () => false,
    answer: Settlement = { status: 'applied' },
  ) => {
    const writes: [number, number][] = [];
    const surface = composeControlSurface<() => void, null>({
      state: () => null,
      actions: [
        {
          key: SET_CAT_WEIGHT_ACTION,
          descriptor: () => ({
            key: SET_CAT_WEIGHT_ACTION,
            label: { text: 'Set cat weight' },
            args: { cat: { kind: 'number' }, weight: { kind: 'number' } },
            confirm: true,
            available: true,
            group: 'config',
          }),
          encode: ({ cat, weight }) => [
            () => void writes.push([Number(cat), Number(weight)]),
          ],
        },
      ],
      channel: {
        submit: async (write) => {
          if (answer.status === 'applied') write();
          return answer;
        },
      },
    });
    const id = await addBox(() => (isBusy() ? 'busy' : kept), {
      controls: () => surface,
    });
    return { id, writes };
  };

  /** A box that sleeps, and picks up what waits for it. */
  const addSleeping = async (held: () => HeldCatWeight[] | 'busy') => {
    const sent: PatchBoxSettingsBodyDTO[] = [];
    const id = await addBox(held, {
      boxOrders: async () => null,
      changeBoxSettings: async (changes: PatchBoxSettingsBodyDTO) =>
        void sent.push(changes),
    } as Partial<DeviceController>);
    return { id, sent };
  };

  const order = (
    deviceId: number,
    state: 'waiting' | 'applied' | 'refused',
    askedAt: Date,
    payload: PatchBoxSettingsBodyDTO = { cat1_kg: 5 },
  ) =>
    ctx.db
      .insertInto('box_order')
      .values({
        device_id: deviceId,
        kind: 'settings',
        order_id: '0a1b2c3d',
        payload: payload as { cat1_kg: number },
        state,
        asked_at: askedAt.getTime(),
        answered_at: state === 'waiting' ? null : askedAt.getTime(),
      })
      .execute();

  const heldAs = (grams: number | null, name = 'Miso'): HeldCatWeight[] => [
    { slot: 1, name, grams },
  ];

  beforeEach(async () => {
    ctx = await createTestDb();
    eventBus = new EventBus();
    controllers.clear();
    accountId = (await insertProviderAccount(ctx.db, { provider: 'esphome' }))
      .id;
    miso = (await insertPet(ctx.db, { name: 'Miso' })).id;
    integrationManager = createTestIntegrationManager(ctx.db, {
      eventBus,
      accountManagers: new Map([
        [
          accountId,
          createStubAccountManager({
            accountId,
            instantiateDeviceController: (device) => {
              const controller = controllers.get(device.id);
              assert.ok(controller);
              return controller;
            },
          }),
        ],
      ]),
    });
    sync = new CatWeightSync({
      db: ctx.db,
      eventBus,
      control: new DeviceControl({ context: integrationManager }),
      context: integrationManager,
      logger: quiet,
    });
  });

  afterEach(async () => {
    sync.stop();
    await destroyTestDb(ctx);
  });

  describe('what a cat weighs by its visits', () => {
    it('is the middle of the last three, whatever one odd visit says', async () => {
      await visits(miso, 9000, 5500, 7200, 5520);

      const weights = await trustedWeights(ctx.db, new Date());

      assert.equal(weights.get('miso')?.grams, 5520);
    });

    it('takes three visits, within a week', async () => {
      await visits(miso, 5500, 5510);
      const none = await trustedWeights(ctx.db, new Date());
      await visits(miso, 5520);
      const later = new Date(Date.now() + 8 * 24 * HOUR_MS);

      assert.equal(none.size, 0);
      assert.equal((await trustedWeights(ctx.db, later)).size, 0);
      assert.equal((await trustedWeights(ctx.db, new Date())).size, 1);
    });

    it('leaves out a weight that was typed in', async () => {
      await visits(miso, 5500, 5510);
      await insertWeightMeasurementEvent(ctx.db, {
        pet_id: miso,
        weight: 5000,
      });

      assert.equal((await trustedWeights(ctx.db, new Date())).size, 0);
    });

    it('is not given for a cat that is away, or shares its name', async () => {
      await visits(miso, 5500, 5510, 5520);
      const twin = await insertPet(ctx.db, { name: ' miso' });

      const shared = await trustedWeights(ctx.db, new Date());
      await insertPetPresenceEvent(ctx.db, {
        pet_id: twin.id,
        state: 'away',
        previous_state: 'home',
        timestamp: hoursAgo(1),
      });
      const alone = await trustedWeights(ctx.db, new Date());
      await insertPetPresenceEvent(ctx.db, {
        pet_id: miso,
        state: 'away',
        previous_state: 'home',
        timestamp: hoursAgo(1),
      });

      assert.equal(shared.size, 0);
      assert.equal(alone.size, 1);
      assert.equal((await trustedWeights(ctx.db, new Date())).size, 0);
    });
  });

  describe('a box that stays connected', () => {
    it('is told a weight more than 3 % off, and only that cat’s', async () => {
      const osi = (await insertPet(ctx.db, { name: 'Osi' })).id;
      await visits(miso, 5300, 5300, 5300);
      await visits(osi, 7000, 7000, 7000);
      const { id, writes } = await addConnected([
        { slot: 1, name: 'Osi', grams: 7200 },
        { slot: 2, name: 'Miso', grams: 5500 },
        { slot: 3, name: 'Nobody', grams: 4000 },
      ]);

      await sync.sync(id);

      assert.deepEqual(writes, [[2, 5.3]]);
    });

    it('is told one it has none for', async () => {
      await visits(miso, 5300, 5300, 5300);
      const { id, writes } = await addConnected(heldAs(null));

      await sync.sync(id);

      assert.deepEqual(writes, [[1, 5.3]]);
    });

    it('is left alone while a cat is inside', async () => {
      await visits(miso, 5300, 5300, 5300);
      const { id, writes } = await addConnected(heldAs(6000), () => true);

      assert.equal(await sync.sync(id), 'later');
      assert.deepEqual(writes, []);
    });
  });

  it('leaves a box linked to pets to the pet sync', async () => {
    await visits(miso, 5300, 5300, 5300);
    const { id, writes } = await addConnected(heldAs(6000));
    await ctx.db
      .insertInto('device_pet_link')
      .values({ device_id: id, external_pet_id: 'Miso', pet_id: miso })
      .execute();

    assert.equal(await sync.sync(id), 'done');
    assert.deepEqual(writes, []);
  });

  it('leaves a weight set by hand until the cat’s next visit', async () => {
    await visits(miso, 5300, 5300, 5300);
    const { id, writes } = await addConnected(heldAs(5000));
    await noteWeightSetByHand(ctx.db, id, 1);

    await sync.sync(id);
    assert.deepEqual(writes, []);

    await setAppSetting(
      ctx.db,
      `cat_weight_by_hand:${id}:1`,
      String(hoursAgo(1.5).getTime()),
    );
    await sync.sync(id);
    assert.deepEqual(writes, [[1, 5.3]]);
  });

  it('remembers a weight set on a connected box’s page', async () => {
    await visits(miso, 5300, 5300, 5300);
    const { id, writes } = await addConnected(heldAs(5000));
    const app = await createTestApp(ctx, {
      integrationManager,
      deviceControl: new DeviceControl({ context: integrationManager }),
    });

    const res = await app.inject({
      method: 'POST',
      url: `/api/devices/${id}/actions/${SET_CAT_WEIGHT_ACTION}`,
      payload: { cat: 1, weight: 5 },
    });
    await app.close();
    await sync.sync(id);

    assert.equal(res.statusCode, 200);
    assert.deepEqual(writes, [[1, 5]]);
  });

  it('tries a box that is out of reach again later', async () => {
    await visits(miso, 5300, 5300, 5300);
    const { id, writes } = await addConnected(heldAs(5000), () => false, {
      status: 'failed',
      reason: 'offline',
    });

    assert.equal(await sync.sync(id), 'later');
    assert.deepEqual(writes, []);
  });

  it('sends no weight a box would refuse', async () => {
    await visits(miso, 800, 800, 800);
    const { id, writes } = await addConnected(heldAs(1200));

    await sync.sync(id);

    assert.deepEqual(writes, []);
  });

  describe('a box that sleeps', () => {
    beforeEach(() => visits(miso, 5304, 5304, 5304));

    it('is left the new weight', async () => {
      const { id, sent } = await addSleeping(() => heldAs(5600));

      await sync.sync(id);

      assert.deepEqual(sent, [{ cat1_kg: 5.3 }]);
    });

    it('is left the weight of its fifth cat', async () => {
      const { id, sent } = await addSleeping(() => [
        { slot: 5, name: 'Miso', grams: 5600 },
      ]);

      await sync.sync(id);

      assert.deepEqual(sent, [{ cat5_kg: 5.3 }]);
    });

    it('is left nothing while it is awake', async () => {
      const { id, sent } = await addSleeping(() => 'busy');

      assert.equal(await sync.sync(id), 'later');
      assert.deepEqual(sent, []);
    });

    for (const [what, state, askedAt, expected] of [
      ['one still waits', 'waiting', hoursAgo(5), 0],
      ['one was set since the last visit', 'applied', hoursAgo(0.5), 0],
      ['one was refused since the last visit', 'refused', hoursAgo(0.5), 0],
      ['one was set before the last visit', 'applied', hoursAgo(5), 1],
    ] as const) {
      it(`is sent ${expected} when ${what}`, async () => {
        const { id, sent } = await addSleeping(() => heldAs(5600));
        await order(id, state, askedAt);

        await sync.sync(id);

        assert.equal(sent.length, expected);
      });
    }

    it('is sent it beside a waiting change of something else', async () => {
      const { id, sent } = await addSleeping(() => heldAs(5600));
      await order(id, 'waiting', hoursAgo(5), { deep_clean_days: 14 });

      await sync.sync(id);

      assert.equal(sent.length, 1);
    });
  });

  it('compares the boxes a minute after a visit, and again if one is busy', async (t) => {
    await visits(miso, 5300, 5300, 5300);
    let isBusy = true;
    let asked = 0;
    const { sent } = await addSleeping(() => {
      asked += 1;
      return isBusy ? 'busy' : heldAs(5600);
    });
    const until = async (condition: () => boolean) => {
      for (let i = 0; i < 500 && !condition(); i += 1) {
        await new Promise((resolve) => setImmediate(resolve));
      }
      assert.ok(condition());
    };
    // Timers start once the boxes have been listed.
    const timers = () =>
      (Reflect.get(sync, 'timers') as Map<number, unknown>).size;
    t.mock.timers.enable({ apis: ['setTimeout'] });
    sync.start();
    eventBus.publish('device.event', { deviceId: 1, type: 'litterbox_use' });
    await until(() => timers() === 1);

    t.mock.timers.tick(59_000);
    assert.equal(asked, 0);
    t.mock.timers.tick(1_000);
    await until(() => asked === 1 && timers() === 1);
    isBusy = false;
    t.mock.timers.tick(5 * 60_000);
    await until(() => sent.length === 1);
  });
});
