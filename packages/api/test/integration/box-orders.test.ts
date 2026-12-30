import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { isDeepStrictEqual } from 'node:util';

import type { FastifyInstance } from 'fastify';
import type {
  BoxCheckIn,
  BoxOrdersDTO,
  PatchBoxSettingsBodyDTO,
  PutBoxCleanBodyDTO,
} from 'shared';

import {
  down,
  up,
} from '../../src/database/migrations/202612242100_box_order.ts';
import type { IntegrationManager } from '../../src/services/devices/IntegrationManager.ts';
import {
  startMockBroker,
  type MockBroker,
} from '../../src/services/devices/providers/mqtt/test/mockBroker.ts';
import { DeviceControl } from '../../src/services/devices/control/DeviceControl.ts';
import { EventBus } from '../../src/services/devices/EventBus.ts';
import { boxOrderMessage } from '../../src/services/litterbox/boxOrders.ts';
import { CatWeightSync } from '../../src/services/litterbox/catWeightSync.ts';
import { weightSetByHandAt } from '../../src/services/litterbox/handSetWeights.ts';
import {
  insertDevice,
  insertLitterboxEvent,
  insertPet,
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

const NODE = 'cathealth/litterbox2';
const SETTINGS = `${NODE}/cmd/settings`;
const CLEAN = `${NODE}/cmd/clean`;

const now = () => Math.floor(Date.now() / 1000);

/** A check-in of firmware that takes orders. */
const checkIn = (overrides: Partial<BoxCheckIn> = {}) => ({
  kind: 'litterbox',
  at: now(),
  heartbeat_s: 3600,
  pending: 0,
  project: 'litterbox-2',
  chip: 9,
  slot: 2_031_616,
  fw: '0a1b2c3d',
  ota_send: null,
  ota_result: null,
  ota_reason: null,
  mode: 'heartbeat',
  waste_g: 146.2,
  visits_since_clean: 3,
  litter_full_kg: 4.4,
  deep_clean_days: 21,
  cat1: 'Miso',
  cat1_kg: 4.1,
  cat2: null,
  cat2_kg: null,
  box_g: 1500,
  lid_g: 400,
  scale_kg: 4.6,
  set_id: null,
  set_result: null,
  clean_id: null,
  clean_result: null,
  ...overrides,
});

describe('what is asked of a sleeping litter box', () => {
  let ctx: TestDbContext;
  let broker: MockBroker;
  let integrationManager: IntegrationManager;
  let app: FastifyInstance;
  let deviceId: number;

  const waitFor = async (condition: () => boolean | Promise<boolean>) => {
    for (let i = 0; i < 500; i += 1) {
      if (await condition()) return;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.fail('timed out');
  };
  const url = (rest = '') => `/api/devices/${deviceId}/box-orders${rest}`;
  const read = async () =>
    (
      await app.inject({ method: 'GET', url: url() })
    ).json<BoxOrdersDTO | null>();
  const orders = async () => {
    const found = await read();
    assert.ok(found);
    return found;
  };
  /** The broker confirms no order, so one can arrive after the answer. */
  const brokerHasOrders = () =>
    waitFor(async () => {
      const [settings, cleans] = await Promise.all([
        boxOrderMessage(ctx.db, deviceId, 'settings'),
        boxOrderMessage(ctx.db, deviceId, 'clean'),
      ]);
      return held(SETTINGS) === settings && held(CLEAN) === cleans;
    });
  const change = async (payload: PatchBoxSettingsBodyDTO) => {
    const response = await app.inject({
      method: 'PATCH',
      url: url('/settings'),
      payload,
    });
    await brokerHasOrders();
    return response;
  };
  const clean = async (what: PutBoxCleanBodyDTO['what']) => {
    const response = await app.inject({
      method: 'PUT',
      url: url('/clean'),
      payload: { what },
    });
    await brokerHasOrders();
    return response;
  };
  const deviceUrl = () => `/api/devices/${deviceId}`;
  const patchDevice = (payload: object) =>
    app.inject({ method: 'PATCH', url: deviceUrl(), payload });
  /** What the broker was last given to hold on a topic. */
  const held = (topic: string) =>
    broker.received
      .filter((message) => message.topic === topic && message.retain)
      .at(-1)
      ?.payload.toString();
  const heldOrder = (topic: string) => JSON.parse(held(topic) || '{}');
  /** Checks in, and goes back to sleep. */
  const wake = (overrides: Partial<BoxCheckIn> = {}) => {
    broker.publish(`${NODE}/stats`, JSON.stringify(checkIn(overrides)));
    broker.publish(`${NODE}/status`, 'asleep');
  };
  const askedAgo = (ms: number) =>
    ctx.db
      .updateTable('box_order')
      .set({ asked_at: Date.now() - ms })
      .execute();
  const startApp = async () => {
    const subscribed = broker.subscriptions.length;
    integrationManager = createTestIntegrationManager(ctx.db);
    await integrationManager.initialize();
    await waitFor(() => broker.subscriptions.length > subscribed);
    app = await createTestApp(ctx, { integrationManager });
  };
  const stopApp = async () => {
    await app.close();
    await integrationManager.shutdown();
  };

  beforeEach(async () => {
    ctx = await createTestDb();
    broker = await startMockBroker({ answer: () => 0 });
    const { id: accountId } = await insertProviderAccount(ctx.db, {
      provider: 'mqtt',
      config: { url: broker.url },
    });
    deviceId = (
      await insertDevice(ctx.db, {
        provider_account_id: accountId,
        external_id: 'litterbox2',
        config: { node: 'litterbox2' },
      })
    ).id;
    await startApp();
    wake();
    await waitFor(async () => (await read())?.nextCheckIn != null);
    await brokerHasOrders();
  });

  afterEach(async () => {
    await stopApp();
    await broker.close();
    await destroyTestDb(ctx);
  });

  it('gives what the box keeps, and the cats it knows', async () => {
    const { current, cats, settings } = await orders();

    assert.deepEqual(current, {
      litter_full_kg: 4.4,
      deep_clean_days: 21,
      box_g: 1500,
      lid_g: 400,
      measured_box_g: null,
      auto_box_weight: null,
      auto_full_litter: null,
      scale_kg: 4.6,
    });
    assert.deepEqual(cats, [{ key: 'cat1_kg', name: 'Miso', kg: 4.1 }]);
    assert.equal(settings, null);
  });

  it('gives what the empty box weighed at its last deep clean', async () => {
    wake({ measured_box_g: 1562 });

    await waitFor(async () => (await read())?.current.measured_box_g === 1562);
  });

  it('refuses automatic weight switches on firmware without them, and passes them when supported', async () => {
    assert.equal((await change({ auto_box_weight: true })).statusCode, 400);
    wake({ auto_box_weight: false, auto_full_litter: false });
    await waitFor(
      async () => (await read())?.current.auto_box_weight === false,
    );
    assert.equal((await change({ auto_box_weight: true })).statusCode, 200);
  });

  it('gives nothing for firmware that takes no orders', async () => {
    wake({ set_id: undefined });

    await waitFor(async () => (await read()) === null);
    assert.equal((await change({ deep_clean_days: 14 })).statusCode, 400);
  });

  describe('the cats’ weights kept in step', () => {
    const syncNow = async () => {
      const outcome = await new CatWeightSync({
        db: ctx.db,
        eventBus: new EventBus(),
        control: new DeviceControl({ context: integrationManager }),
        context: integrationManager,
        logger: { log: () => {}, warn: () => {} },
      }).sync(deviceId);
      await brokerHasOrders();
      return outcome;
    };

    beforeEach(async () => {
      const { id: petId } = await insertPet(ctx.db, { name: 'Miso' });
      for (const minutes of [30, 20, 10]) {
        const timestamp = new Date(Date.now() - minutes * 60_000);
        const visit = await insertLitterboxEvent(ctx.db, {
          pet_id: petId,
          timestamp,
        });
        await insertWeightMeasurementEvent(ctx.db, {
          pet_id: petId,
          parent_event_id: visit.id,
          weight: 4400,
          timestamp,
        });
      }
    });

    it('waits for the box beside what was asked already, and only once', async () => {
      await change({ deep_clean_days: 14 });
      await syncNow();
      const { id, ...values } = heldOrder(SETTINGS);
      await syncNow();

      assert.deepEqual(values, { deep_clean_days: 14, cat1_kg: 4.4 });
      assert.equal(heldOrder(SETTINGS).id, id);
    });

    it('does not undo a weight set by hand since the last visit', async () => {
      await change({ cat1_kg: 4 });
      const { id } = heldOrder(SETTINGS);
      wake({ cat1_kg: 4, set_id: id, set_result: 'applied' });
      await waitFor(async () => (await orders()).settings?.state === 'applied');

      // The broker is told a moment after the answer is stored.
      await waitFor(() => held(SETTINGS) === '');

      await syncNow();

      assert.equal(held(SETTINGS), '');
    });

    it('does not undo it after another setting has changed either', async () => {
      await change({ cat1_kg: 4 });
      const { id } = heldOrder(SETTINGS);
      wake({ cat1_kg: 4, set_id: id, set_result: 'applied' });
      await waitFor(async () => (await orders()).settings?.state === 'applied');
      await change({ deep_clean_days: 14 });

      await syncNow();

      assert.equal(heldOrder(SETTINGS).cat1_kg, undefined);
    });

    it('does not bring back a weight that was cancelled', async () => {
      await syncNow();
      assert.equal(heldOrder(SETTINGS).cat1_kg, 4.4);
      await change({ cat1_kg: null });

      await syncNow();

      assert.equal(held(SETTINGS), '');
    });

    it('waits while the box is awake', async () => {
      broker.publish(`${NODE}/status`, 'online');
      await waitFor(async () => (await orders()).nextCheckIn === null);

      assert.equal(await syncNow(), 'later');

      assert.deepEqual(heldOrder(SETTINGS), {});
    });
  });

  describe('what stands on the scale now', () => {
    const LIVE = { kg: 4.612, litter_kg: 2.9 };
    const say = (reading: object, retain = false) =>
      broker.publish(`${NODE}/live`, JSON.stringify(reading), retain);
    const liveIs = (expected: BoxOrdersDTO['live']) =>
      waitFor(async () => isDeepStrictEqual((await orders()).live, expected));

    beforeEach(async () => {
      broker.publish(`${NODE}/status`, 'online');
      say(LIVE);
      await liveIs(LIVE);
    });

    it('follows the box, which gives no litter weight while it moves', async () => {
      say({ kg: 9.1, litter_kg: null });

      await liveIs({ kg: 9.1, litter_kg: null });
    });

    it('is gone once the box sleeps', async () => {
      broker.publish(`${NODE}/status`, 'asleep');

      await liveIs(null);
    });

    it('is gone once the box has said nothing for a while', async (t) => {
      const later = Date.now() + 11_000;
      t.mock.method(Date, 'now', () => later);

      await liveIs(null);
    });

    for (const [what, reading, isRetained] of [
      ['that the broker kept', { kg: 1, litter_kg: 1 }, true],
      ['that makes no sense', { kg: 'heavy' }, false],
    ] as const) {
      it(`is not taken from a message ${what}`, async () => {
        say(reading, isRetained);
        wake();

        await liveIs(null);
        broker.publish(`${NODE}/status`, 'online');
        await liveIs(LIVE);
      });
    }
  });

  it('passes on the weights of the box and its lid', async () => {
    await change({ box_g: 1690, lid_g: 0 });

    const { box_g, lid_g } = heldOrder(SETTINGS);
    assert.deepEqual({ box_g, lid_g }, { box_g: 1690, lid_g: 0 });
  });

  it('holds a change at the broker until the box is up', async () => {
    const answer = (await change({ litter_full_kg: 4.6 })).json<BoxOrdersDTO>();

    assert.equal(answer.settings?.state, 'waiting');
    assert.deepEqual(answer.settings.values, { litter_full_kg: 4.6 });
    const { id, ...values } = heldOrder(SETTINGS);
    assert.match(id, /^[\da-f]{8}$/);
    assert.deepEqual(values, { litter_full_kg: 4.6 });
  });

  it('has the broker keep an order, but not queue it for a sleeping box', async () => {
    const start = broker.received.length;
    await change({ litter_full_kg: 4.6 });
    await change({ litter_full_kg: null });
    await clean('deep_clean');
    await clean(null);

    const sent = broker.received
      .slice(start)
      .filter(({ topic }) => topic === SETTINGS || topic === CLEAN)
      .map(({ topic, payload, qos, retain }) => ({
        topic,
        isEmpty: payload.length === 0,
        qos,
        retain,
      }));
    const kept = { qos: 0, retain: true };
    assert.deepEqual(sent, [
      { topic: SETTINGS, isEmpty: false, ...kept },
      { topic: SETTINGS, isEmpty: true, ...kept },
      { topic: CLEAN, isEmpty: false, ...kept },
      { topic: CLEAN, isEmpty: true, ...kept },
    ]);
  });

  it('adds a change to one that waits, under a new id', async () => {
    await change({ litter_full_kg: 4.6 });
    const { id: first } = heldOrder(SETTINGS);
    await change({ cat1_kg: 4.3 });

    const { id, ...values } = heldOrder(SETTINGS);
    assert.notEqual(id, first);
    assert.deepEqual(values, { litter_full_kg: 4.6, cat1_kg: 4.3 });
  });

  it('takes back one change and keeps the other', async () => {
    await change({ litter_full_kg: 4.6, deep_clean_days: 14 });
    await change({ litter_full_kg: null });

    assert.equal(heldOrder(SETTINGS).litter_full_kg, undefined);
    assert.equal(heldOrder(SETTINGS).deep_clean_days, 14);
  });

  it('clears the broker once nothing waits', async () => {
    await change({ litter_full_kg: 4.6 });
    await change({ litter_full_kg: null });

    assert.equal(held(SETTINGS), '');
    assert.equal((await orders()).settings, null);
  });

  it('counts a change as made once the box names it', async () => {
    await change({ litter_full_kg: 4.6 });
    const { id } = heldOrder(SETTINGS);
    wake({ set_id: id, set_result: 'applied', litter_full_kg: 4.6 });

    await waitFor(async () => (await orders()).settings?.state === 'applied');
    await waitFor(() => held(SETTINGS) === '');
  });

  it('does not take a matching value for an answer', async () => {
    await change({ litter_full_kg: 4.6 });
    wake({ set_id: '00000001', set_result: 'applied', litter_full_kg: 4.6 });

    await waitFor(async () => (await orders()).current.litter_full_kg === 4.6);
    assert.equal((await orders()).settings?.state, 'waiting');
  });

  it('says when the box refused, and does not send that again', async () => {
    await change({ litter_full_kg: 4.6 });
    const { id } = heldOrder(SETTINGS);
    wake({ set_id: id, set_result: 'refused' });
    await waitFor(async () => (await orders()).settings?.state === 'refused');
    await change({ deep_clean_days: 14 });

    const { id: next, ...values } = heldOrder(SETTINGS);
    assert.notEqual(next, id);
    assert.deepEqual(values, { deep_clean_days: 14 });
  });

  it('says when the box checked in without taking it', async () => {
    await change({ litter_full_kg: 4.6 });
    await askedAgo(10 * 60_000);
    wake();

    await waitFor(async () => (await orders()).settings?.state === 'not_taken');
    assert.equal(heldOrder(SETTINGS).litter_full_kg, 4.6);
  });

  it('says when a sleeping box is late', async () => {
    assert.equal((await orders()).isLate, false);
    await stopApp();
    await ctx.db.updateTable('device').set({ last_seen: null }).execute();
    await startApp();
    broker.publish(
      `${NODE}/stats`,
      JSON.stringify(checkIn({ at: now() - 3600 - 600 })),
      true,
    );

    await waitFor(async () => (await read())?.isLate === true);
    assert.equal((await orders()).nextCheckIn, null);
  });

  it('gives the broker what waits again after a restart', async () => {
    await change({ litter_full_kg: 4.6 });
    const before = held(SETTINGS);
    await stopApp();
    broker.received.length = 0;
    await startApp();

    await waitFor(() => held(SETTINGS) === before);
  });

  for (const [what, values] of [
    ['a weight in grams', { cat1_kg: 4300 }],
    ['half a day', { deep_clean_days: 7.5 }],
    ['an empty box in kilos', { box_g: 1.69 }],
    ['a cat the box does not know', { cat2_kg: 5 }],
    ['a cat its firmware has no place for', { cat3_kg: 5 }],
  ] as const) {
    it(`refuses ${what}`, async () => {
      assert.equal((await change(values)).statusCode, 400);
      assert.equal(held(SETTINGS), '');
    });
  }

  describe('a box that knows five cats', () => {
    const FIVE = {
      cat2: 'Luna',
      cat2_kg: 5,
      cat3: 'Milo',
      cat3_kg: 6,
      cat4: 'Nori',
      cat4_kg: null,
      cat5: 'Pip',
      cat5_kg: 3.2,
    };
    beforeEach(async () => {
      wake(FIVE);
      await waitFor(async () => (await read())?.cats.length === 5);
    });

    it('gives them all, by their place in the box', async () => {
      assert.deepEqual((await orders()).cats.slice(2), [
        { key: 'cat3_kg', name: 'Milo', kg: 6 },
        { key: 'cat4_kg', name: 'Nori', kg: null },
        { key: 'cat5_kg', name: 'Pip', kg: 3.2 },
      ]);
    });

    it('is sent a weight for the fourth, noted as set by hand', async () => {
      assert.equal((await change({ cat4_kg: 4.8 })).statusCode, 200);

      assert.equal(heldOrder(SETTINGS).cat4_kg, 4.8);
      assert.ok(await weightSetByHandAt(ctx.db, deviceId, 4));
      assert.equal(await weightSetByHandAt(ctx.db, deviceId, 3), 0);
    });

    it('is no longer sent a weight that waits for a cat it has forgotten', async () => {
      await change({ cat5_kg: 3.4 });
      wake({ ...FIVE, cat5: undefined, cat5_kg: undefined });
      await waitFor(async () => (await read())?.cats.length === 4);
      await change({ deep_clean_days: 14 });

      const { id, ...values } = heldOrder(SETTINGS);
      assert.ok(id);
      assert.deepEqual(values, { deep_clean_days: 14 });
    });
  });

  it('takes nothing but null for taking a change back', async () => {
    await change({ litter_full_kg: 4.6 });
    for (const payload of [{ litter_full_kg: 0 }, { litter_full_kg: '' }, {}]) {
      const { statusCode } = await app.inject({
        method: 'PATCH',
        url: url('/settings'),
        payload,
      });
      assert.equal(statusCode, 400);
    }

    assert.equal(heldOrder(SETTINGS).litter_full_kg, 4.6);
  });

  it('stops telling of a refusal after a week', async () => {
    await change({ litter_full_kg: 4.6 });
    const { id } = heldOrder(SETTINGS);
    wake({ set_id: id, set_result: 'refused' });
    await waitFor(async () => (await orders()).settings?.state === 'refused');
    await ctx.db
      .updateTable('box_order')
      .set({ answered_at: Date.now() - 8 * 24 * 60 * 60_000 })
      .execute();

    assert.equal((await orders()).settings, null);
  });

  it('names the totals a scoop is about', async () => {
    await clean('scoop');

    const { id, ...order } = heldOrder(CLEAN);
    assert.match(id, /^[\da-f]{8}$/);
    assert.deepEqual(order, { do: 'scoop', visits: 3, waste_g: 146.2 });
    assert.equal((await orders()).clean?.what, 'scoop');
  });

  it('refuses a scoop while the box has not said what is in it', async () => {
    wake({ waste_g: null, fw: 'ffffffff' });
    await waitFor(async () => (await clean('scoop')).statusCode === 400);
  });

  it('gives a deep clean the time it was asked for', async () => {
    await clean('deep_clean');

    const { do: what, at } = heldOrder(CLEAN);
    assert.equal(what, 'deep_clean');
    assert.ok(Math.abs(at - now()) < 5);
  });

  it('says when something happened in the box before a scoop', async () => {
    await clean('scoop');
    const { id } = heldOrder(CLEAN);
    wake({ clean_id: id, clean_result: 'changed' });

    await waitFor(async () => (await orders()).clean?.state === 'changed');
    await waitFor(() => held(CLEAN) === '');
  });

  const scoops = () =>
    ctx.db
      .selectFrom('event')
      .select(['device_id', 'timestamp', 'caused_by', 'data'])
      .where('type', '=', 'litterbox_maintenance')
      .execute();

  it('records a scoop the box took, once, at the time it was asked for', async () => {
    await clean('scoop');
    await askedAgo(30 * 60_000);
    const { id } = heldOrder(CLEAN);
    wake({ clean_id: id, clean_result: 'applied' });
    await waitFor(async () => (await scoops()).length > 0);
    wake({ clean_id: id, clean_result: 'applied', at: now() + 1 });
    await waitFor(() => held(CLEAN) === '');
    await new Promise((resolve) => setTimeout(resolve, 50));

    const [scoop, ...more] = await scoops();
    assert.deepEqual(more, []);
    assert.equal(scoop.device_id, deviceId);
    assert.equal(scoop.caused_by, 'human');
    assert.deepEqual(scoop.data, {
      type: 'litterbox_maintenance',
      maintenance_type: 'scoop',
    });
    const agoMs = Date.now() - scoop.timestamp.getTime();
    assert.ok(Math.abs(agoMs - 30 * 60_000) < 10_000);
  });

  it('records no scoop the box did not take, nor a deep clean, which leaves the waste', async () => {
    for (const [what, clean_result] of [
      ['scoop', 'changed'],
      ['scoop', 'refused'],
      ['deep_clean', 'applied'],
    ] as const) {
      await clean(what);
      const { id } = heldOrder(CLEAN);
      wake({ clean_id: id, clean_result });
      await waitFor(async () => (await orders()).clean?.state === clean_result);
      await waitFor(() => held(CLEAN) === '');
    }

    assert.deepEqual(await scoops(), []);
  });

  it('takes back a clean', async () => {
    await clean('scoop');
    await clean(null);

    assert.equal(held(CLEAN), '');
    assert.equal((await orders()).clean, null);
  });

  for (const [what, leave] of [
    ['deleted', () => integrationManager.releaseDevice(deviceId)],
    ['switched off', () => patchDevice({ enabled: false })],
    [
      'pointed at another box',
      () => patchDevice({ config: { node: 'litterbox3' } }),
    ],
  ] as const) {
    it(`leaves nothing for a box whose device is ${what}`, async () => {
      await change({ litter_full_kg: 4.6 });
      await clean('deep_clean');
      await leave();

      await waitFor(() => held(SETTINGS) === '' && held(CLEAN) === '');
      const rows = await ctx.db.selectFrom('box_order').selectAll().execute();
      assert.deepEqual(rows, []);
      assert.ok(!held('cathealth/litterbox3/cmd/settings'));
    });
  }

  it('can have its table made twice, and taken away', async () => {
    await up(ctx.db);
    await down(ctx.db);
    await assert.rejects(ctx.db.selectFrom('box_order').selectAll().execute());
    await up(ctx.db);
  });
});
