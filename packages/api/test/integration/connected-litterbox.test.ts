import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';

import {
  DEVICE_SIGNAL_KEYS,
  type BoxCheckIn,
  type BoxLiveReading,
  type GetDiscoveredDevicesResponseDTO,
} from 'shared';

import { EventBus } from '../../src/services/devices/EventBus.ts';
import type { IntegrationManager } from '../../src/services/devices/IntegrationManager.ts';
import { ConnectedLitterboxController } from '../../src/services/devices/providers/mqtt/ConnectedLitterboxController.ts';
import {
  startMockBroker,
  type MockBroker,
} from '../../src/services/devices/providers/mqtt/test/mockBroker.ts';
import {
  isFirmwareUpdatable,
  isStayAwakeCapable,
} from '../../src/services/devices/types.ts';
import { insertDevice, insertProviderAccount } from '../helpers/fixtures.ts';
import { createTestIntegrationManager } from '../helpers/integrationManager.ts';
import { frameFor, visitWeights } from '../helpers/litterboxVisitFrames.ts';
import {
  createTestApp,
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

const NODE = 'cathealth/litterbox';
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

const secondsAt = (ms: number) => Math.floor(ms / 1000);

const checkIn = (overrides: Partial<BoxCheckIn> = {}): string =>
  JSON.stringify({
    kind: 'litterbox',
    power: 'mains',
    at: secondsAt(Date.now()),
    heartbeat_s: 300,
    pending: 0,
    project: 'litterbox',
    chip: 0,
    slot: 1_507_328,
    fw: '0a1b2c3d',
    ota_send: null,
    ota_result: null,
    ota_reason: null,
    rssi: -58,
    waste_g: 120,
    litter_kg: 2.4,
    litter_full_kg: 3.2,
    visits_since_clean: 3,
    deep_clean_due: secondsAt(Date.now()) + 5 * 86_400,
    deep_clean_days: 14,
    cat1: 'Luna',
    cat1_kg: 4.2,
    cat2: 'Milo',
    cat2_kg: 6.1,
    set_id: null,
    set_result: null,
    clean_id: null,
    clean_result: null,
    ...overrides,
  } satisfies BoxCheckIn);

const live = (overrides: Partial<BoxLiveReading> = {}): string =>
  JSON.stringify({
    kg: 2.6,
    litter_kg: 2.4,
    cat_inside: false,
    box_state: 'normal',
    ...overrides,
  });

const visitEndingAt = (endedMs: number, overrides = {}) => {
  const weights = visitWeights();
  const ended = secondsAt(endedMs);
  return Buffer.from(
    frameFor(weights, {
      id: ended - Math.round(weights.length / 10),
      ended,
      ...overrides,
    }).bytes,
  );
};

describe('litter box that stays connected over MQTT', () => {
  let ctx: TestDbContext;
  let broker: MockBroker;
  let eventBus: EventBus;
  let integrationManager: IntegrationManager;
  let accountId: number;
  let deviceId: number;

  /** Bounded in turns of the loop, since a test may have mocked the timers. */
  const waitFor = async (
    condition: () => boolean | Promise<boolean>,
    what: string,
  ) => {
    for (let i = 0; i < 100_000; i += 1) {
      if (await condition()) return;
      await new Promise(setImmediate);
    }
    assert.fail(`timed out waiting for ${what}`);
  };

  const startApp = async () => {
    integrationManager = createTestIntegrationManager(ctx.db, { eventBus });
    const subscribed = broker.subscriptions.length;
    await integrationManager.initialize();
    await waitFor(
      () => broker.subscriptions.length > subscribed,
      'the subscription',
    );
  };

  /** Sends a message and waits until the app has been through it. */
  const say = async (
    topic: string,
    payload: string | Buffer,
    retain = false,
  ) => {
    const marker = `cathealth/marker/${Math.random()}`;
    let passed = false;
    const listen = (event: { topic: string }) => {
      passed ||= event.topic === marker;
    };
    eventBus.subscribe('mqtt.message', listen);
    broker.publish(`${NODE}/${topic}`, payload, retain);
    broker.publish(marker, '');
    await waitFor(() => passed, `${topic} to arrive`);
    eventBus.unsubscribe('mqtt.message', listen);
  };

  const row = () =>
    ctx.db
      .selectFrom('device')
      .selectAll()
      .where('id', '=', deviceId)
      .executeTakeFirstOrThrow();

  const box = async () => {
    const found = integrationManager
      .getAccountManager(accountId)
      ?.instantiateDeviceController(await row());
    assert.ok(found instanceof ConnectedLitterboxController);
    return found;
  };

  /** What the box itself and what the rest of the app take it for. */
  const statuses = async () => [
    (await box()).getStatus(),
    (await integrationManager.getPresence().getSnapshot(deviceId)).status,
  ];

  const visits = () =>
    ctx.db
      .selectFrom('event')
      .selectAll()
      .where('device_id', '=', deviceId)
      .where('type', '=', 'litterbox_use')
      .orderBy('timestamp')
      .execute();

  const connectivity = async () =>
    (
      await ctx.db
        .selectFrom('event')
        .selectAll()
        .where('device_id', '=', deviceId)
        .where('type', '=', 'device_connectivity')
        .execute()
    ).map(({ data }) => data.type === 'device_connectivity' && data.state);

  const holdClock = () =>
    mock.timers.enable({
      apis: ['setTimeout', 'Date'],
      now: Date.now(),
    });

  const setDevice = (values: { status?: 'online'; last_seen?: number }) =>
    ctx.db
      .updateTable('device')
      .set(values)
      .where('id', '=', deviceId)
      .execute();

  beforeEach(async () => {
    ctx = await createTestDb();
    eventBus = new EventBus();
    broker = await startMockBroker({ answer: () => 0 });
    accountId = (
      await insertProviderAccount(ctx.db, {
        provider: 'mqtt',
        config: { url: broker.url },
      })
    ).id;
    deviceId = (
      await insertDevice(ctx.db, {
        provider_account_id: accountId,
        external_id: 'litterbox',
        config: { node: 'litterbox', power: 'mains', wasteThresholdG: 240 },
      })
    ).id;
  });

  afterEach(async () => {
    mock.timers.reset();
    await integrationManager.shutdown();
    await broker.close();
    await destroyTestDb(ctx);
  });

  describe('whether it is there', () => {
    it('goes by its status, without waiting for missed check-ins', async () => {
      await startApp();
      await say('stats', checkIn());
      await say('status', 'online');
      assert.deepEqual(await statuses(), ['online', 'online']);

      await say('status', 'offline');
      assert.deepEqual(await statuses(), ['offline', 'offline']);

      await say('status', 'online');
      assert.deepEqual(await statuses(), ['online', 'online']);
    });

    it('is offline when the broker still holds "online" from a box long gone', async () => {
      await startApp();
      const at = secondsAt(Date.now() - HOUR);
      await say('status', 'online', true);
      await say('stats', checkIn({ at }), true);
      assert.deepEqual(await statuses(), ['offline', 'offline']);
    });

    it('is offline once its check-ins stop, whatever its status says', async () => {
      await startApp();
      holdClock();
      await say('status', 'online');
      await say('stats', checkIn());
      mock.timers.tick(26 * MINUTE);
      assert.deepEqual(await statuses(), ['offline', 'offline']);
    });

    it('is online by its live messages when it has no clock', async () => {
      await startApp();
      await say('status', 'online', true);
      await say('stats', checkIn({ at: null }), true);
      await say('live', live());
      assert.deepEqual(await statuses(), ['online', 'online']);
    });

    for (const [order, topics] of [
      ['first', ['status', 'stats', 'visit/last']],
      ['last', ['stats', 'visit/last', 'status']],
    ] as const) {
      it(`stays offline when the broker replays "offline" ${order}`, async () => {
        await startApp();
        const held = {
          status: 'offline',
          stats: checkIn(),
          'visit/last': visitEndingAt(Date.now() - MINUTE),
        };
        for (const topic of topics) await say(topic, held[topic], true);

        await waitFor(async () => (await visits()).length === 1, 'the visit');
        assert.deepEqual(await statuses(), ['offline', 'offline']);
        assert.deepEqual(await connectivity(), []);
      });
    }

    it('comes back with a live message, though "online" never came', async () => {
      await startApp();
      await say('stats', checkIn());
      await say('status', 'offline');
      await say('live', live());
      assert.deepEqual(await statuses(), ['online', 'online']);
    });

    it('stays offline when it is edited while it is gone', async () => {
      await startApp();
      await say('stats', checkIn());
      await say('status', 'offline');
      await integrationManager.invalidateDeviceController(deviceId);
      await box();
      assert.deepEqual(await statuses(), ['offline', 'offline']);
    });

    it('does not write each live message to the database', async () => {
      await startApp();
      await say('status', 'online');
      await say('stats', checkIn());
      const before = (await row()).updated_at;
      const seen = new Set<unknown>();
      for (let i = 0; i < 60; i += 1) {
        await say('live', live());
        seen.add((await row()).last_seen);
      }
      assert.ok(before);
      assert.ok(seen.size <= 2, `${seen.size} different times stored`);
    });

    it('does not stay online for ever when the broker has lost everything', async () => {
      await setDevice({ status: 'online', last_seen: Date.now() - MINUTE });
      holdClock();
      await startApp();
      mock.timers.tick(30 * MINUTE);
      const { status } = await integrationManager
        .getPresence()
        .getSnapshot(deviceId);
      assert.equal(status, 'offline');
    });
  });

  describe('what it shows', () => {
    it('has the live reading for as long as it is one', async () => {
      await startApp();
      holdClock();
      await say('stats', checkIn());
      await say('live', live({ cat_inside: true }));
      const reading = async () => (await (await box()).boxOrders())?.live;
      assert.equal((await reading())?.cat_inside, true);

      mock.timers.tick(10 * SECOND);
      assert.equal(await reading(), null);
    });

    it('is not waited for, and can be opened while it is there', async () => {
      await startApp();
      await say('stats', checkIn());
      const orders = async () => {
        const all = await (await box()).boxOrders();
        assert.ok(all);
        return [all.isAlwaysOn, all.nextCheckIn, all.isLate, all.webPage];
      };
      const page = 'http://litterbox.local/';
      assert.deepEqual(await orders(), [true, null, false, page]);

      await say('status', 'offline');
      assert.deepEqual(await orders(), [true, null, false, null]);
    });

    it('has a calibration page only once it says so', async () => {
      await startApp();
      const hasPage = async () =>
        (await (await box()).boxOrders())?.hasCalibrationPage;
      await say('stats', checkIn());
      assert.equal(await hasPage(), false);
      await say('stats', checkIn({ cal_page: true }));
      assert.equal(await hasPage(), true);
    });

    it('gives its readings the names a direct box has for them', async () => {
      await startApp();
      const readings = async () =>
        (await box())
          .getState()
          .entities.map(({ name, value, unit }) => [name, value, unit]);
      await say('stats', checkIn());
      assert.deepEqual(await readings(), []);

      await say(
        'stats',
        checkIn({
          box_state: 'normal',
          zero_drift_g: -3.5,
          calibrated_at: 1_797_000_000,
          measured_box_g: 1690,
          wobble_g: 27,
          litter_added_g: 800,
          uptime_s: 7200,
          reset_reason: 'Power On',
          chip_temp_c: 41.6,
        }),
      );
      assert.deepEqual(await readings(), [
        ['Box State', 'normal', undefined],
        ['Zero Drift', -3.5, 'g'],
        ['Calibration Last Performed', 1_797_000_000, undefined],
        ['Measured Box Weight', 1690, 'g'],
        ['Scale Wobble', 27, 'g'],
        ['Litter Added', 800, 'g'],
        ['Uptime', 7200, 's'],
        ['Reset Reason', 'Power On', undefined],
        ['Chip Temperature', 41.6, '°C'],
      ]);

      // Newer than the check-in.
      await say('live', live({ box_state: 'lifted', kg: 5.237, tared_g: 15 }));
      const after = await readings();
      assert.equal(after[0][1], 'lifted');
      assert.deepEqual(after[6], ['Raw Weight', 5.237, 'kg']);
      assert.deepEqual(after[7], ['Tared Weight', 15, 'g']);
    });

    it('has the rows of a direct box, and none of a battery box', async () => {
      await startApp();
      await say('stats', checkIn());
      const signals = (await box()).getSignals();
      assert.deepEqual(
        signals.map(({ key }) => key),
        [
          DEVICE_SIGNAL_KEYS.WASTE_SINCE_SCOOP,
          DEVICE_SIGNAL_KEYS.LITTER_REMAINING,
          DEVICE_SIGNAL_KEYS.DEEP_CLEAN,
          DEVICE_SIGNAL_KEYS.VISITS_SINCE_CLEAN,
          DEVICE_SIGNAL_KEYS.SIGNAL_STRENGTH,
        ],
      );
      // Half of the owner's 240 g, so no longer without a verdict.
      assert.notEqual(signals[0].severity, undefined);
      assert.equal(isFirmwareUpdatable(await box()), false);
      assert.equal(isStayAwakeCapable(await box()), false);
    });

    it('tells of a box that does not stand firmly', async () => {
      await startApp();
      const wobble = async () =>
        (await box())
          .getSignals()
          .find(({ key }) => key === DEVICE_SIGNAL_KEYS.BASE_UNSTABLE);

      await say('stats', checkIn({ base_unstable: false }));
      assert.equal(await wobble(), undefined);

      await say('stats', checkIn({ base_unstable: true }));
      assert.ok(await wobble());
    });

    it('tells of a scale it cannot rely on, and names its sensors', async () => {
      await startApp();
      const fault = async () =>
        (await box())
          .getSignals()
          .find(({ key }) => key === DEVICE_SIGNAL_KEYS.SCALE_FAULT);

      await say('stats', checkIn({ scale_problem: false }));
      assert.equal(await fault(), undefined);

      await say('stats', checkIn({ scale_problem: true }));
      assert.ok(await fault());

      await say(
        'stats',
        checkIn({ scale_problem: true, missing_cells_mask: 0b0101 }),
      );
      assert.match(JSON.stringify(await fault()), /1, 3/);
    });
  });

  describe('what is asked of it', () => {
    it('gets a change made while it was off, and answers it once', async () => {
      await startApp();
      await say('stats', checkIn());
      await say('status', 'offline');
      await (await box()).changeBoxSettings({ deep_clean_days: 21 });
      const settings = async () =>
        (await (await box()).boxOrders())?.settings ?? null;
      assert.equal((await settings())?.state, 'waiting');

      // Its first check-in still tells of before; it reads what waits after it.
      await say('status', 'online');
      await say('stats', checkIn());
      assert.equal((await settings())?.state, 'waiting');

      const sent = () =>
        broker.received.filter(
          ({ topic, payload }) =>
            topic === `${NODE}/cmd/settings` && payload.length > 0,
        );
      const { id } = JSON.parse(sent().at(-1)!.payload.toString()) as {
        id: string;
      };
      await say(
        'stats',
        checkIn({ set_id: id, set_result: 'applied', deep_clean_days: 21 }),
      );
      await waitFor(
        async () => (await settings())?.state === 'applied',
        'the answer',
      );
      assert.equal(sent().length, 1);
      await waitFor(
        () =>
          broker.received
            .filter(({ topic }) => topic === `${NODE}/cmd/settings`)
            .at(-1)?.payload.length === 0,
        'the order to be cleared',
      );
    });

    it('says a change was not taken, but not while a cat may be the reason', async () => {
      await startApp();
      holdClock();
      await say('stats', checkIn());
      await (await box()).changeBoxSettings({ deep_clean_days: 21 });
      const state = async () =>
        (await (await box()).boxOrders())?.settings?.state;

      mock.timers.tick(5 * MINUTE);
      await say('live', live({ cat_inside: true }));
      await say('stats', checkIn());
      assert.equal(await state(), 'waiting');

      await say('live', live());
      assert.equal(await state(), 'waiting');

      mock.timers.tick(5 * MINUTE);
      await say('stats', checkIn());
      assert.equal(await state(), 'not_taken');
    });

    it('gives the cats it knows only when no cat is inside', async () => {
      await startApp();
      await say('stats', checkIn());
      const held = async () => (await box()).heldCatWeights();
      assert.equal(await held(), 'busy');

      await say('live', live({ cat_inside: true }));
      assert.equal(await held(), 'busy');

      await say('live', live());
      assert.deepEqual(await held(), [
        { slot: 1, name: 'Luna', grams: 4200 },
        { slot: 2, name: 'Milo', grams: 6100 },
      ]);
    });
  });

  describe('its visits', () => {
    it('are each recorded once at their own time, however late', async () => {
      await startApp();
      const ended = [5, 3, 1].map((hours) => Date.now() - hours * HOUR);
      for (const at of [...ended, ...ended]) {
        await say('visit/last', visitEndingAt(at));
      }
      const last = Date.now() - MINUTE;
      await say('visit/last', visitEndingAt(last));
      await waitFor(async () => (await visits()).length >= 4, 'the visits');

      const length = Math.round(visitWeights().length / 10);
      assert.deepEqual(
        (await visits()).map(({ timestamp }) => secondsAt(timestamp.getTime())),
        [...ended, last].map((at) => secondsAt(at) - length),
      );
    });

    it('say so when the box had no clock', async () => {
      await startApp();
      await say(
        'visit/last',
        visitEndingAt(Date.now(), { id: 0, ended: 0, clock_valid: false }),
      );
      await waitFor(async () => (await visits()).length === 1, 'the visit');
      const [{ data }] = await visits();
      assert.ok(data.type === 'litterbox_use');
      assert.equal(data.time_uncertain, true);
    });
  });

  it('is offered with its power, so that it is added as what it is', async () => {
    await startApp();
    await say('stats', checkIn(), true);
    broker.publish(
      'cathealth/other/stats',
      checkIn({ power: undefined, project: 'other' }),
      true,
    );
    broker.publish('cathealth/new/stats', checkIn({ project: 'new' }), true);
    broker.publish('cathealth/direct/stats', checkIn(), true);
    // Sent last, so by the time it is heard the others are too.
    await say('status', 'online', true);
    const { id: esphome } = await insertProviderAccount(ctx.db);
    await insertDevice(ctx.db, {
      provider_account_id: esphome,
      config: { host: '192.168.1.50', nodeName: 'direct' },
    });
    const app = await createTestApp(ctx, { integrationManager });
    const res = await app.inject({
      method: 'GET',
      url: `/api/devices/accounts/${accountId}/discover`,
    });
    await app.close();
    assert.equal(res.statusCode, 200, res.body);
    const configs = new Map(
      res
        .json<GetDiscoveredDevicesResponseDTO>()
        .map(({ externalId, config }) => [externalId, config]),
    );
    assert.deepEqual(configs.get('new'), { node: 'new', power: 'mains' });
    assert.deepEqual(configs.get('other'), { node: 'other' });
    assert.equal(configs.has('direct'), false);
  });
});
