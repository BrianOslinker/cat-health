import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';

import {
  DEFAULT_LITTERBOX_BOX_RULES,
  deviceAttentionTone,
  type BoxCheckIn,
  type GetBatteryHistoryResponseDTO,
  type GetDeviceResponseDTO,
  type GetDiscoveredDevicesResponseDTO,
  type LitterSummaryResponseDTO,
} from 'shared';

import {
  EventBus,
  type BoxCheckInEvent,
} from '../../src/services/devices/EventBus.ts';
import type { IntegrationManager } from '../../src/services/devices/IntegrationManager.ts';
import { MqttLitterboxController } from '../../src/services/devices/providers/mqtt/MqttLitterboxController.ts';
import {
  startMockBroker,
  type MockBroker,
  type MockBrokerOptions,
} from '../../src/services/devices/providers/mqtt/test/mockBroker.ts';
import { getBatteryHistory } from '../../src/services/battery/batteryHistory.ts';
import { batterySignal } from '../../src/services/devices/signalBuilders.ts';
import { saveLitterboxRules } from '../../src/services/litterbox/litterboxRules.ts';
import { firmwareImage } from '../helpers/firmwareImage.ts';
import {
  insertDevice,
  insertPet,
  insertProviderAccount,
  insertWeightMeasurementEvent,
} from '../helpers/fixtures.ts';
import { createTestIntegrationManager } from '../helpers/integrationManager.ts';
import {
  CAT_G,
  frameFor,
  VISIT_ID,
  visitWeights,
} from '../helpers/litterboxVisitFrames.ts';
import {
  createTestApp,
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

const NODE = 'cathealth/litterbox2';
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const secondsAt = (ms: number) => Math.floor(ms / 1000);

/** A check-in as the firmware writes it, wake figures included. */
const checkIn = (overrides: Partial<BoxCheckIn> = {}): string =>
  JSON.stringify({
    kind: 'litterbox',
    at: secondsAt(Date.now()),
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
    wake_reading_g: null,
    base_g: 5120.4,
    checks: 720,
    battery_v: 3.912,
    battery_pct: 78.4,
    rssi: -61,
    ...overrides,
  });

/** A visit that ended at `endedMs`. */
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

describe('battery litter box over MQTT', () => {
  let ctx: TestDbContext;
  let broker: MockBroker;
  let eventBus: EventBus;
  let integrationManager: IntegrationManager;
  let accountId: number;
  let deviceId: number;
  let checkIns: BoxCheckInEvent[];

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

  const startBroker = async (options: Partial<MockBrokerOptions> = {}) => {
    broker = await startMockBroker({ answer: () => 0, ...options });
    await ctx.db
      .updateTable('provider_account')
      .set({ config: { url: broker.url } })
      .where('id', '=', accountId)
      .execute();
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

  const setDevice = (values: { status?: 'online'; last_seen?: number }) =>
    ctx.db
      .updateTable('device')
      .set(values)
      .where('id', '=', deviceId)
      .execute();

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
    broker.publish(topic, payload, retain);
    broker.publish(marker, '');
    await waitFor(() => passed, `${topic} to arrive`);
    eventBus.unsubscribe('mqtt.message', listen);
  };

  const controller = () => {
    const manager = integrationManager.getAccountManager(accountId);
    assert.ok(manager);
    return ctx.db
      .selectFrom('device')
      .selectAll()
      .where('id', '=', deviceId)
      .executeTakeFirstOrThrow()
      .then((device) => {
        const found = manager.instantiateDeviceController(device);
        assert.ok(found instanceof MqttLitterboxController);
        return found;
      });
  };

  const presence = () => integrationManager.getPresence().getSnapshot(deviceId);

  const visits = () =>
    ctx.db
      .selectFrom('event')
      .selectAll()
      .where('device_id', '=', deviceId)
      .where('type', '=', 'litterbox_use')
      .execute();

  beforeEach(async () => {
    ctx = await createTestDb();
    eventBus = new EventBus();
    checkIns = [];
    eventBus.subscribe<BoxCheckInEvent>('box.checkin', (event) =>
      checkIns.push(event),
    );
    accountId = (
      await insertProviderAccount(ctx.db, { provider: 'mqtt', config: {} })
    ).id;
    deviceId = (
      await insertDevice(ctx.db, {
        provider_account_id: accountId,
        external_id: 'litterbox2',
        config: { node: 'litterbox2' },
      })
    ).id;
  });

  afterEach(async () => {
    await integrationManager.shutdown();
    await broker.close();
    await destroyTestDb(ctx);
  });

  describe('visits', () => {
    beforeEach(async () => {
      await startBroker();
      await startApp();
    });

    const frame = Buffer.from(frameFor(visitWeights()).bytes);

    it('records a visit once, however often it is delivered', async () => {
      await say(`${NODE}/visit/last`, frame);
      await waitFor(async () => (await visits()).length > 0, 'the visit');
      await say(`${NODE}/visit/last`, frame, true);
      // A later visit marks when the repeat has been dealt with.
      await say(`${NODE}/visit/last`, visitEndingAt((VISIT_ID + 7200) * 1000));
      await waitFor(async () => (await visits()).length > 1, 'the next visit');

      assert.equal((await visits()).length, 2);
    });

    it('leaves the visits of another node alone', async () => {
      await say('cathealth/litterbox/visit/last', frame);
      await say(`${NODE}/visit/last`, visitEndingAt((VISIT_ID + 7200) * 1000));
      await waitFor(async () => (await visits()).length > 0, 'its own visit');

      const [only, ...others] = await visits();
      assert.equal(others.length, 0);
      assert.ok(only.timestamp.getTime() > VISIT_ID * 1000);
    });

    it('judges a visit by the rules saved for this box', async () => {
      const rules = (min_still_s: number) => ({
        box: {
          ...DEFAULT_LITTERBOX_BOX_RULES,
          min_still_s,
          min_still_with_waste_s: min_still_s,
        },
        pets: [],
      });
      const { id: petId } = await insertPet(ctx.db);
      await insertWeightMeasurementEvent(ctx.db, {
        pet_id: petId,
        weight: CAT_G,
        timestamp: new Date((VISIT_ID - 86_400) * 1000),
      });
      await say(`${NODE}/visit/last`, frame);
      await waitFor(async () => (await visits()).length > 0, 'the visit');
      // Longer than this trace holds still.
      await saveLitterboxRules(ctx.db, deviceId, rules(30));
      await say(`${NODE}/visit/last`, visitEndingAt((VISIT_ID + 7200) * 1000));
      await waitFor(async () => (await visits()).length > 1, 'the next visit');

      const types = (await visits()).map(({ data }) =>
        data.type === 'litterbox_use' ? data.elimination_type : undefined,
      );
      assert.notEqual(types[0], 'no_elimination');
      assert.equal(types[1], 'no_elimination');
    });
  });

  it('judges a firmware upload by what the box checked in with', async () => {
    await startBroker();
    await startApp();
    await say(`${NODE}/stats`, checkIn({ fw: '0A1B2C3D' }));
    const app = await createTestApp(ctx, { integrationManager });
    const form = new FormData();
    form.append(
      'file',
      new Blob([Uint8Array.from(firmwareImage({ project: 'litterbox' }))]),
      'firmware.bin',
    );

    const url = `/api/devices/${deviceId}/firmware`;
    const refused = await app.inject({ method: 'POST', url, payload: form });
    const listed = await app.inject({ method: 'GET', url });
    await app.close();

    assert.equal(
      refused.json<{ message: string }>().message,
      'This firmware is for litterbox, not litterbox-2',
    );
    assert.equal(listed.json<{ running: string }>().running, '0a1b2c3d');
  });

  it('records a visit the broker hands over as it accepts the connection', async () => {
    await startBroker({
      queued: [
        {
          topic: `${NODE}/visit/last`,
          payload: Buffer.from(frameFor(visitWeights()).bytes),
        },
      ],
    });
    await startApp();

    await waitFor(async () => (await visits()).length > 0, 'the visit');
  });

  describe('contact', () => {
    beforeEach(() => startBroker());

    it('stays online while the box sleeps on schedule', async () => {
      await startApp();
      await say(`${NODE}/stats`, checkIn());
      await say(`${NODE}/status`, 'online');
      const box = await controller();
      assert.equal(box.lastContact()?.awake, true);

      for (const status of ['asleep', 'offline']) {
        await say(`${NODE}/status`, 'online');
        await say(`${NODE}/status`, status);

        assert.equal(box.lastContact()?.awake, false, status);
        assert.equal((await presence()).status, 'online', status);
      }
    });

    it('knows an awake box after a restart, whichever message comes first', async () => {
      const at = secondsAt(Date.now());
      await setDevice({ status: 'online', last_seen: at * 1000 });
      await startApp();

      await say(`${NODE}/status`, 'online', true);
      await say(`${NODE}/stats`, checkIn({ at }), true);

      assert.equal((await controller()).lastContact()?.awake, true);
    });

    it('knows a box never heard before is awake, whichever message comes first', async () => {
      await startApp();

      await say(`${NODE}/status`, 'online', true);
      await say(`${NODE}/stats`, checkIn(), true);

      assert.equal((await controller()).lastContact()?.awake, true);
    });

    it('goes offline when two check-ins and the grace are missed, and comes back', async (t) => {
      const start = secondsAt(Date.now()) * 1000;
      await startApp();
      t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: start });
      await say(`${NODE}/stats`, checkIn());

      t.mock.timers.tick(2 * HOUR + 15 * MINUTE - 1000);
      assert.equal((await presence()).status, 'online');
      t.mock.timers.tick(1000);
      assert.deepEqual(await presence(), {
        status: 'offline',
        lastSeenMs: start,
      });

      await say(`${NODE}/stats`, checkIn());
      assert.deepEqual(await presence(), {
        status: 'online',
        lastSeenMs: Date.now(),
      });
    });

    it('waits by the interval the last check-in gave', async (t) => {
      const start = secondsAt(Date.now()) * 1000;
      await startApp();
      t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: start });
      await say(`${NODE}/stats`, checkIn());
      await say(`${NODE}/stats`, checkIn({ heartbeat_s: 43_200 }));

      t.mock.timers.tick(24 * HOUR + 14 * MINUTE);
      assert.equal((await presence()).status, 'online');
      t.mock.timers.tick(MINUTE);
      assert.equal((await presence()).status, 'offline');
    });

    it('keeps its last contact when the box clock steps back', async (t) => {
      const start = secondsAt(Date.now()) * 1000;
      await startApp();
      t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: start });
      const ahead = start + MINUTE;
      await say(`${NODE}/stats`, checkIn({ at: secondsAt(ahead) }));
      await say(`${NODE}/stats`, checkIn({ heartbeat_s: 7200 }));

      assert.deepEqual((await controller()).lastContact(), {
        atMs: ahead,
        heartbeatS: 7200,
        awake: true,
      });
      t.mock.timers.tick(4 * HOUR + 16 * MINUTE - 1000);
      assert.equal((await presence()).status, 'online');
      t.mock.timers.tick(1000);
      assert.deepEqual(await presence(), {
        status: 'offline',
        lastSeenMs: ahead,
      });
    });

    it('is offline after a restart when the retained check-in is old', async () => {
      const at = secondsAt(Date.now() - 5 * HOUR);
      await setDevice({ status: 'online', last_seen: at * 1000 });
      await startApp();

      await say(`${NODE}/stats`, checkIn({ at }), true);

      assert.deepEqual(await presence(), {
        status: 'offline',
        lastSeenMs: at * 1000,
      });
    });

    it('goes by the stored contact when a retained check-in has no time', async () => {
      const lastSeen = Date.now() - 5 * HOUR;
      await setDevice({ status: 'online', last_seen: lastSeen });
      await startApp();

      await say(`${NODE}/stats`, checkIn({ at: null }), true);

      assert.deepEqual(await presence(), {
        status: 'offline',
        lastSeenMs: lastSeen,
      });
    });

    it('does not stay online for a check-in the broker has lost', async (t) => {
      await setDevice({
        status: 'online',
        last_seen: Date.now() - 5 * HOUR,
      });
      t.mock.timers.enable({ apis: ['setTimeout'] });
      await startApp();
      assert.equal((await presence()).status, 'online');

      t.mock.timers.tick(MINUTE);

      assert.equal((await presence()).status, 'offline');
    });

    it('moves forward with a visit that ended after the last check-in', async () => {
      const at = secondsAt(Date.now() - HOUR);
      await startApp();
      await say(`${NODE}/stats`, checkIn({ at }));
      const box = await controller();

      const ended = (at + 600) * 1000;
      await say(`${NODE}/visit/last`, visitEndingAt(ended));
      assert.equal(box.lastContact()?.atMs, ended);

      await say(`${NODE}/visit/last`, visitEndingAt((at - 600) * 1000), true);
      assert.equal(box.lastContact()?.atMs, ended);
    });

    it('is not moved by a visit recorded without a clock', async () => {
      const at = secondsAt(Date.now() - HOUR);
      await startApp();
      await say(`${NODE}/stats`, checkIn({ at }));

      await say(
        `${NODE}/visit/last`,
        visitEndingAt(Date.now(), { clock_valid: false }),
      );

      assert.equal((await controller()).lastContact()?.atMs, at * 1000);
    });

    for (const [age, expected] of [
      [30 * MINUTE, 'online'],
      [5 * HOUR, 'offline'],
    ] as const) {
      it(`comes back ${expected} when the broker does, last heard from ${age / MINUTE} minutes ago`, async (t) => {
        t.mock.method(console, 'error', () => {});
        const at = secondsAt(Date.now() - age);
        const heard = { status: expected, lastSeenMs: at * 1000 };
        await startApp();
        await say(`${NODE}/stats`, checkIn({ at }));
        assert.deepEqual(await presence(), heard);

        await broker.close();
        await waitFor(
          () =>
            integrationManager.getAccountHealth(accountId)?.state ===
            'unavailable',
          'the account to go down',
        );
        assert.equal((await presence()).status, 'offline');

        await startBroker();
        await integrationManager.initializeAccount(accountId);
        await waitFor(() => broker.subscriptions.length > 0, 'the return');
        assert.notEqual((await presence()).status, 'online');
        await say(`${NODE}/stats`, checkIn({ at }), true);
        assert.deepEqual(await presence(), heard);
      });
    }
  });

  describe('when its account is edited', () => {
    beforeEach(async () => {
      await startBroker();
      await startApp();
    });

    it('keeps its last contact, and goes offline when that is due', async (t) => {
      const now = secondsAt(Date.now()) * 1000;
      const lastSeenMs = now - 30 * MINUTE;
      await say(`${NODE}/stats`, checkIn({ at: secondsAt(lastSeenMs) }));
      t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now });

      const subscribed = broker.subscriptions.length;
      await integrationManager.initializeAccount(accountId);
      await waitFor(
        () => broker.subscriptions.length > subscribed,
        'the reload',
      );
      await say(`${NODE}/stats`, checkIn({ at: null }), true);

      assert.deepEqual(await presence(), { status: 'online', lastSeenMs });
      t.mock.timers.tick(2 * HOUR);
      assert.deepEqual(await presence(), { status: 'offline', lastSeenMs });
    });

    it('still says when it was last seen once the account is off', async () => {
      const at = secondsAt(Date.now() - 30 * MINUTE);
      await say(`${NODE}/stats`, checkIn({ at }));

      await ctx.db
        .updateTable('provider_account')
        .set({ enabled: 0 })
        .where('id', '=', accountId)
        .execute();
      await integrationManager.initializeAccount(accountId);

      const row = await ctx.db
        .selectFrom('device')
        .select('last_seen')
        .where('id', '=', deviceId)
        .executeTakeFirstOrThrow();
      assert.equal(row.last_seen, at * 1000);
    });
  });

  it('does not take an undated check-in held for it as new', async () => {
    const lastSeen = Date.now() - 5 * HOUR;
    await startBroker({
      queued: [
        {
          topic: `${NODE}/stats`,
          payload: Buffer.from(checkIn({ at: null })),
        },
      ],
    });
    await ctx.db
      .updateTable('provider_account')
      .set({ config: { url: broker.url, keep_messages: true } })
      .where('id', '=', accountId)
      .execute();
    await setDevice({ status: 'online', last_seen: lastSeen });
    await startApp();
    await waitFor(() => checkIns.length > 0, 'the held check-in');
    assert.equal((await presence()).status, 'offline');

    const token = () =>
      broker.received.find(({ topic }) => topic.endsWith('/caught-up'));
    await waitFor(() => token() !== undefined, 'the catch-up token');
    broker.publish(token()?.topic ?? '', token()?.payload ?? '');
    await say(`${NODE}/stats`, checkIn({ at: null }));

    assert.equal((await presence()).status, 'online');
  });

  describe('check-ins', () => {
    beforeEach(async () => {
      await startBroker();
      await startApp();
    });

    it('passes each live one on, and keeps the last to arrive', async () => {
      const now = secondsAt(Date.now());
      await say(`${NODE}/stats`, checkIn({ at: now + 30, pending: 1 }));
      await say(`${NODE}/stats`, checkIn({ at: now, pending: 2 }));

      assert.deepEqual(
        checkIns.map((event) => [event.deviceId, event.checkIn.pending]),
        [
          [deviceId, 1],
          [deviceId, 2],
        ],
      );
      assert.equal((await controller()).lastCheckIn()?.pending, 2);
    });

    it('keeps a live one over any the broker replays', async () => {
      const now = secondsAt(Date.now());
      await say(`${NODE}/stats`, checkIn({ at: now, pending: 1 }));
      for (const at of [now - 60, now + 30]) {
        await say(`${NODE}/stats`, checkIn({ at, pending: 2 }), true);
      }

      assert.equal(checkIns.length, 1);
      assert.equal((await controller()).lastCheckIn()?.pending, 1);
    });

    it('reads one that knows no numbers and says things this app does not', async () => {
      const later = JSON.parse(
        checkIn({
          pending: null,
          chip: null,
          slot: null,
          battery_v: null,
          battery_pct: null,
          rssi: null,
          ota_reason: 'a_later_word',
        }),
      );
      await say(
        `${NODE}/stats`,
        JSON.stringify({ ...later, a_later_field: 1 }),
      );

      assert.equal(checkIns.length, 1);
      assert.equal((await presence()).status, 'online');
    });

    it('says once that they cannot be read, and changes nothing', async (t) => {
      await say(`${NODE}/stats`, checkIn({ at: secondsAt(Date.now()) - 60 }));
      const before = await presence();
      const warn = t.mock.method(console, 'warn', () => {});

      for (const payload of [
        'not json',
        '{"kind":"litterbox"}',
        checkIn({ heartbeat_s: 0 }),
      ]) {
        await say(`${NODE}/stats`, payload);
      }

      assert.equal(warn.mock.callCount(), 1);
      assert.deepEqual(await presence(), before);
      assert.equal(checkIns.length, 1);
    });
  });

  describe('signals', () => {
    beforeEach(async () => {
      await startBroker();
      await startApp();
    });

    const signals = async () => (await controller()).getSignals();
    const signal = async (key: string) =>
      (await signals()).find((entry) => entry.key === key);

    const sleep = async (at = secondsAt(Date.now())) => {
      await say(`${NODE}/stats`, checkIn({ at }));
      await say(`${NODE}/status`, 'asleep');
    };

    it('says a box asleep on schedule is next due one interval later', async () => {
      const at = secondsAt(Date.now() - 10 * MINUTE);
      await sleep(at);

      assert.deepEqual((await signal('sleep'))?.value, {
        kind: 'timestamp',
        value: new Date(at * 1000 + HOUR).toISOString(),
      });
    });

    it('keeps the time a late box was due at, until it counts as offline', async () => {
      const at = secondsAt(Date.now() - 90 * MINUTE);
      await sleep(at);

      assert.deepEqual((await signal('sleep'))?.value, {
        kind: 'timestamp',
        value: new Date(at * 1000 + HOUR).toISOString(),
      });
    });

    it('says nothing of sleep while the box is awake', async () => {
      await say(`${NODE}/stats`, checkIn());
      await say(`${NODE}/status`, 'online');

      assert.equal(await signal('sleep'), undefined);
    });

    it('says offline, not asleep, once the box is overdue', async () => {
      await sleep(secondsAt(Date.now() - 3 * HOUR));
      const app = await createTestApp(ctx, { integrationManager });

      const device = (
        await app.inject({ method: 'GET', url: `/api/devices/${deviceId}` })
      ).json<GetDeviceResponseDTO>();
      const keys = device.signals?.map((entry) => entry.key) ?? [];

      assert.equal(keys.includes('offline'), true);
      assert.equal(keys.includes('sleep'), false);
    });

    it('reads the battery as a level, and the rest as diagnostics', async () => {
      await sleep();

      assert.deepEqual(await signal('battery'), batterySignal(78.4));
      assert.deepEqual(
        (await signals())
          .filter((entry) => entry.category === 'drawer')
          .map((entry) => [entry.key, entry.value]),
        [
          [
            'battery_voltage',
            { kind: 'number', value: 3.912, unit: 'V', decimals: 2 },
          ],
          ['signal_strength', { kind: 'number', value: -61, unit: 'dBm' }],
          [
            'firmware',
            {
              kind: 'text',
              key: 'devices.signals.values.firmware_build',
              params: { build: '0a1b2c3d' },
            },
          ],
        ],
      );
    });

    it('gives the temperature of its chip, once its firmware does', async () => {
      const readings = async () => (await controller()).getState!().entities;
      await say(`${NODE}/stats`, checkIn());
      assert.deepEqual(await readings(), []);

      await say(`${NODE}/stats`, checkIn({ chip_temp_c: 24.3 }));
      assert.deepEqual(await readings(), [
        {
          id: 'Chip Temperature',
          name: 'Chip Temperature',
          type: 'sensor',
          value: 24.3,
          unit: '°C',
          accuracyDecimals: 1,
        },
      ]);
    });

    it('counts the scale checks that gave no reading', async () => {
      await say(`${NODE}/stats`, checkIn({ checks: 1000, timeouts: 3 }));

      assert.deepEqual((await signal('scale_missed_checks'))?.value, {
        kind: 'number',
        value: 3,
        unit: undefined,
        decimals: undefined,
      });
    });

    it('shows what is in the box, as the mains box does', async () => {
      await say(
        `${NODE}/stats`,
        checkIn({
          waste_g: 146,
          litter_kg: 3.3,
          litter_full_kg: 4.4,
          visits_since_clean: 2,
          deep_clean_due: secondsAt(Date.now() + 15 * 24 * HOUR),
          deep_clean_days: 30,
        }),
      );
      const shown = (await signals()).filter(
        (entry) => entry.category === 'primary',
      );

      assert.deepEqual(
        shown.map((entry) => entry.key),
        [
          'waste_since_scoop',
          'litter_remaining',
          'deep_clean',
          'visits_since_clean',
        ],
      );
      const [waste, litter, deepClean, visitCount] = shown;
      assert.ok(waste.value.kind === 'number');
      assert.equal(waste.value.value, 146);
      assert.ok(litter.display.kind === 'bar');
      assert.equal(Math.round(litter.display.fill * 100), 75);
      assert.ok(litter.value.kind === 'number');
      assert.equal(Math.round(litter.value.percent ?? 0), 75);
      assert.ok(deepClean.value.kind === 'days');
      assert.equal(Math.round(deepClean.value.value), 15);
      assert.ok(visitCount.value.kind === 'number');
      assert.equal(visitCount.value.value, 2);
    });

    it('shows no level the box does not know', async () => {
      await say(
        `${NODE}/stats`,
        checkIn({
          waste_g: null,
          litter_kg: 3.3,
          litter_full_kg: null,
          visits_since_clean: null,
          deep_clean_due: null,
          deep_clean_days: null,
        }),
      );

      assert.deepEqual(
        (await signals()).filter((entry) => entry.category === 'primary'),
        [],
      );
    });

    it('says a deep clean is still to be recorded, once the box keeps count', async () => {
      await say(
        `${NODE}/stats`,
        checkIn({ deep_clean_due: null, deep_clean_days: 30 }),
      );

      const deepClean = (await signals()).find(
        (entry) => entry.key === 'deep_clean',
      );
      assert.deepEqual(deepClean?.value, {
        kind: 'none',
        key: 'devices.signals.values.none_recorded',
      });
      assert.equal(deviceAttentionTone(await signals()), null);
    });

    it('asks for attention while a sensor under the box misses readings', async () => {
      const at = secondsAt(Date.now());
      await say(
        `${NODE}/stats`,
        checkIn({ at: at - 3600, checks: 1000, timeouts: 0 }),
      );
      await say(
        `${NODE}/stats`,
        checkIn({ at, checks: 2250, timeouts: 1250, missing_cells_mask: 2 }),
      );

      const fault = (await signals()).find(
        (entry) => entry.key === 'scale_fault',
      );
      assert.deepEqual(fault?.value, {
        kind: 'flag',
        on: true,
        key: 'devices.signals.values.check_sensors',
        params: { sensors: '2' },
      });
      assert.equal(deviceAttentionTone(await signals()), 'now');

      await integrationManager.reconcileDeviceController(deviceId);
      assert.equal(deviceAttentionTone(await signals()), 'now');
    });

    it('warns of a box that does not stand firmly', async () => {
      const isWarning = async () =>
        (await signals()).some(({ key }) => key === 'base_unstable');
      await say(`${NODE}/stats`, checkIn({ base_unstable: false }));
      assert.equal(await isWarning(), false);

      await say(`${NODE}/stats`, checkIn({ base_unstable: true }));
      assert.equal(await isWarning(), true);
    });

    it('does not count a box with a scale fault as working, nor as out of contact', async () => {
      const at = secondsAt(Date.now());
      await say(
        `${NODE}/stats`,
        checkIn({ at: at - 3600, checks: 1000, timeouts: 0 }),
      );
      await say(
        `${NODE}/stats`,
        checkIn({ at, checks: 2250, timeouts: 1250, missing_cells_mask: 2 }),
      );
      const pet = await insertPet(ctx.db, { name: 'Luna' });
      const app = await createTestApp(ctx, { integrationManager });
      const summary = (
        await app.inject({
          method: 'GET',
          url: `/api/pets/${pet.id}/litter-summary`,
        })
      ).json<LitterSummaryResponseDTO>();
      mock.method(integrationManager, 'resolveLiveController', () => {
        throw new Error('no controller');
      });
      const unreadable = await app.inject({
        method: 'GET',
        url: `/api/pets/${pet.id}/litter-summary`,
      });
      await app.close();

      assert.equal(unreadable.statusCode, 200);
      assert.equal((await presence()).status, 'online');
      assert.equal(summary.boxes[0].working, false);
      assert.equal(summary.boxes[0].scale_fault, true);
      assert.equal(summary.today_incomplete, true);
    });

    it('leaves out the readings a box does not have', async () => {
      await say(
        `${NODE}/stats`,
        checkIn({ battery_pct: null, battery_v: null, rssi: null }),
      );

      assert.deepEqual(
        (await signals()).map((entry) => entry.key),
        ['firmware'],
      );
    });

    it('raises no attention for a box that sleeps', async () => {
      await sleep();

      assert.equal(deviceAttentionTone(await signals()), null);
    });
  });

  describe('battery history', () => {
    beforeEach(async () => {
      await startBroker();
      await startApp();
    });

    const readings = () =>
      ctx.db.selectFrom('battery_reading').selectAll().orderBy('at').execute();

    it('keeps one reading for each check-in, however often it comes', async () => {
      const at = secondsAt(Date.now() - HOUR);
      const wakes = {
        checks: 720,
        false_wakes: 3,
        full_awake_s: 95,
        warm_g: 5118.2,
        cold_offset_g: null,
        battery_pct: 78.43,
        battery_rate: -0.2,
        chip_temp_c: 19.3,
      };
      await say(`${NODE}/stats`, checkIn({ at, ...wakes }));
      await say(`${NODE}/stats`, checkIn({ at, ...wakes }), true);
      await say(`${NODE}/stats`, checkIn({ battery_v: 3.9 }));
      await waitFor(async () => (await readings()).length > 1, 'the readings');

      const [first, second, ...others] = await readings();
      assert.equal(others.length, 0);
      assert.deepEqual(
        { ...first },
        {
          device_id: deviceId,
          at: at * 1000,
          volts: 3.912,
          percent: 78.43,
          heartbeat_s: 3600,
          checks: 720,
          visit_wakes: null,
          false_wakes: 3,
          awake_s: 95,
          base_g: 5120.4,
          warm_g: 5118.2,
          cold_offset_g: null,
          rate: -0.2,
          chip_temp_c: 19.3,
        },
      );
      assert.equal(second.volts, 3.9);
      // Firmware before 24 December 2026 sends no rate.
      assert.equal(second.rate, null);
      // Nor before 30 December 2026 a temperature.
      assert.equal(second.chip_temp_c, null);
    });

    it('keeps nothing without a battery, or without a time to place it', async () => {
      await say(`${NODE}/stats`, checkIn({ at: null }), true);
      await say(`${NODE}/stats`, checkIn({ battery_v: null }));
      await say(`${NODE}/stats`, checkIn({ battery_v: 0.02 }));
      // A good one marks when the others have been dealt with.
      await say(`${NODE}/stats`, checkIn({ battery_v: 4.01 }));
      await waitFor(async () => (await readings()).length > 0, 'the reading');

      assert.deepEqual(
        (await readings()).map(({ volts }) => volts),
        [4.01],
      );
    });

    it('promises no days once the box has gone silent', async () => {
      const now = Date.now();
      const row = (day: number) => ({
        device_id: deviceId,
        at: now - (30 - day) * 24 * HOUR,
        volts: 4,
        percent: 90 - 2 * day,
        heartbeat_s: 3600,
        checks: null,
        visit_wakes: null,
        false_wakes: null,
        awake_s: null,
      });
      await ctx.db
        .insertInto('battery_reading')
        .values(Array.from({ length: 21 }, (_, day) => row(day)))
        .execute();
      const history = await getBatteryHistory(ctx.db, deviceId, 30, now);

      assert.equal(history.daysLeft, null);
      assert.equal(history.drain, null);
      assert.equal(history.wakes.lastDay, null);
      assert.equal(
        history.silentSince,
        new Date(now - 10 * 24 * HOUR).toISOString(),
      );
    });

    it('gives no last day once the box has gone silent within it', async () => {
      const now = Date.now();
      await ctx.db
        .insertInto('battery_reading')
        .values(
          Array.from({ length: 40 }, (_, hour) => ({
            device_id: deviceId,
            at: now - (45 - hour) * HOUR,
            volts: 4,
            percent: 80,
            heartbeat_s: 3600,
            visit_wakes: hour,
            false_wakes: 0,
            awake_s: 60 * hour,
          })),
        )
        .execute();
      const { wakes } = await getBatteryHistory(ctx.db, deviceId, 30, now);

      assert.equal(wakes.lastDay, null);
      assert.equal(wakes.perDay?.visitWakes, 24);
    });

    it('is served for the span asked for, and only for a device there is', async () => {
      const app = await createTestApp(ctx, { integrationManager });
      const now = Date.now();
      await ctx.db
        .insertInto('battery_reading')
        .values(
          // 2 % a day for 20 days, down to 60 %.
          Array.from({ length: 21 }, (_, day) => ({
            device_id: deviceId,
            at: now - (20 - day) * 24 * HOUR - MINUTE,
            volts: 4 - day / 100,
            percent: 100 - 2 * day,
            heartbeat_s: 24 * 3600,
            checks: null,
            visit_wakes: 3 * day,
            false_wakes: day,
            awake_s: 600 * day,
            chip_temp_c: day < 20 ? null : 19.3,
          })),
        )
        .execute();
      const get = (id: number, days: number) =>
        app.inject({
          method: 'GET',
          url: `/api/devices/${id}/battery?days=${days}`,
        });

      const week = (
        await get(deviceId, 7)
      ).json<GetBatteryHistoryResponseDTO>();
      const missing = await get(deviceId + 1, 7);
      await app.close();

      assert.equal(week.points.length, 7);
      assert.equal(week.from, week.points[0].at);
      assert.equal(week.points.at(-1)?.percent, 60);
      assert.deepEqual(
        week.points.slice(-2).map(({ chipTempC }) => chipTempC),
        [null, 19.3],
      );
      assert.equal(week.latest?.chipTempC, 19.3);
      // 50 % above the reserve, at 2 % a day.
      assert.equal(Math.round(week.daysLeft ?? 0), 25);
      assert.equal(week.drain?.percentPerDay.toFixed(1), '2.0');
      assert.equal(week.drain?.rough, false);
      assert.deepEqual(week.wakes.lastDay, {
        visitWakes: 3,
        falseWakes: 1,
        awakeS: 600,
      });
      assert.equal(week.wakes.perDay?.visitWakes, 3);
      assert.equal(week.silentSince, null);
      assert.equal(missing.statusCode, 404);
    });
  });

  describe('through the API', () => {
    let app: Awaited<ReturnType<typeof createTestApp>>;

    beforeEach(async () => {
      await startBroker();
      await startApp();
      app = await createTestApp(ctx, { integrationManager });
    });

    const patch = (payload: Record<string, unknown>) =>
      app.inject({ method: 'PATCH', url: `/api/devices/${deviceId}`, payload });

    it('keeps its state when it is renamed', async () => {
      const at = secondsAt(Date.now() - 30 * MINUTE);
      await say(`${NODE}/stats`, checkIn({ at }));
      await say(`${NODE}/status`, 'online');

      const renamed = (
        await patch({ name: 'Upstairs' })
      ).json<GetDeviceResponseDTO>();

      assert.equal(renamed.status, 'online');
      assert.equal(renamed.last_seen, new Date(at * 1000).toISOString());
      const box = await controller();
      assert.equal(box.lastCheckIn()?.fw, '0a1b2c3d');
      assert.equal(box.lastContact()?.awake, true);
    });

    describe('pointed at another node', () => {
      const old = secondsAt(Date.now() - 30 * MINUTE);
      const older = secondsAt(Date.now() - 50 * MINUTE);
      const lastSeen = async () =>
        (
          await app.inject({ method: 'GET', url: `/api/devices/${deviceId}` })
        ).json<GetDeviceResponseDTO>().last_seen;

      it('goes by the check-in of the new box, not the old one', async () => {
        await say(`${NODE}/stats`, checkIn({ at: old }));
        await patch({ config: { node: 'litterbox3' } });
        assert.equal(await lastSeen(), null);

        await say('cathealth/litterbox3/stats', checkIn({ at: older }), true);

        assert.deepEqual(await presence(), {
          status: 'online',
          lastSeenMs: older * 1000,
        });
      });

      it('is known by the new node, which frees the old one', async () => {
        const moved = (
          await patch({ config: { node: 'litterbox3' } })
        ).json<GetDeviceResponseDTO>();

        assert.equal(moved.external_id, 'litterbox3');
      });

      it('refuses a node another box of the account already has', async () => {
        await insertDevice(ctx.db, {
          provider_account_id: accountId,
          external_id: 'litterbox3',
          config: { node: 'litterbox3' },
        });

        const reply = await patch({ config: { node: 'litterbox3' } });

        assert.equal(reply.statusCode, 400);
      });

      it('forgets the old box while switched off, too', async () => {
        await say(`${NODE}/stats`, checkIn({ at: old }));
        await patch({ enabled: false });
        assert.equal(await lastSeen(), new Date(old * 1000).toISOString());

        await patch({ config: { node: 'litterbox3' } });

        assert.equal(await lastSeen(), null);
      });

      it('keeps the contact through any other change to its config', async () => {
        await say(`${NODE}/stats`, checkIn({ at: old }));

        await patch({
          config: { node: 'litterbox2', visit_annotation_enabled: true },
        });

        assert.equal(await lastSeen(), new Date(old * 1000).toISOString());
      });
    });

    it('stops listening and timing once it is switched off', async (t) => {
      const start = secondsAt(Date.now()) * 1000;
      t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: start });
      await say(`${NODE}/stats`, checkIn());
      await patch({ enabled: false });
      const reportOffline = t.mock.method(
        integrationManager.getPresence(),
        'reportOffline',
      );
      checkIns.length = 0;

      await say(`${NODE}/stats`, checkIn());
      await say(
        `${NODE}/visit/last`,
        Buffer.from(frameFor(visitWeights()).bytes),
      );
      t.mock.timers.tick(3 * HOUR);

      assert.equal(checkIns.length, 0);
      assert.equal((await visits()).length, 0);
      assert.equal(reportOffline.mock.callCount(), 0);
    });

    it('offers every node that checks in as a litter box, added or not', async () => {
      await say(`${NODE}/stats`, checkIn(), true);
      await say('cathealth/litterbox3/stats', checkIn(), true);
      // A box that stays connected, and the app's own node.
      await say('cathealth/litterbox/stats', '{"checks":12}', true);
      await say('cathealth/litterbox/status', 'online', true);
      await say('cathealth/hub/stats', checkIn(), true);

      const found = await app.inject({
        method: 'GET',
        url: `/api/devices/accounts/${accountId}/discover`,
      });

      assert.deepEqual(
        found.json<GetDiscoveredDevicesResponseDTO>(),
        ['litterbox2', 'litterbox3'].map((node) => ({
          externalId: node,
          name: node,
          type: 'litterbox',
          config: { node },
        })),
      );
    });

    const offered = async () => {
      const found = await app.inject({
        method: 'GET',
        url: `/api/devices/accounts/${accountId}/discover`,
      });
      return found
        .json<GetDiscoveredDevicesResponseDTO>()
        .map(({ externalId }) => externalId);
    };

    for (const latest of ['not json', '{"checks":12}']) {
      it(`stops offering a node whose latest message is ${latest}`, async () => {
        await say('cathealth/litterbox3/stats', checkIn(), true);
        await say('cathealth/litterbox3/stats', latest);
        assert.deepEqual(await offered(), []);

        await say('cathealth/litterbox3/stats', checkIn());
        assert.deepEqual(await offered(), ['litterbox3']);
      });
    }

    it('offers no node it would refuse to add', async () => {
      await say('cathealth/litter box/stats', checkIn(), true);

      assert.deepEqual(await offered(), []);
    });

    it('goes by the check-in a node already sent once it is added', async () => {
      await say('cathealth/litterbox3/stats', checkIn(), true);

      const added = await app.inject({
        method: 'POST',
        url: '/api/devices',
        payload: {
          provider_account_id: accountId,
          external_id: 'litterbox3',
          name: 'Upstairs',
          type: 'litterbox',
          config: { node: 'litterbox3' },
        },
      });

      const { id } = added.json<GetDeviceResponseDTO>();
      const shown = await app.inject({
        method: 'GET',
        url: `/api/devices/${id}`,
      });

      assert.equal(shown.json<GetDeviceResponseDTO>().status, 'online');
    });

    for (const config of [
      {},
      { node: 'hub' },
      { node: 'a/b' },
      { node: '#' },
    ]) {
      it(`refuses a device with the config ${JSON.stringify(config)}`, async () => {
        const res = await app.inject({
          method: 'POST',
          url: '/api/devices',
          payload: {
            provider_account_id: accountId,
            external_id: 'x',
            name: 'x',
            type: 'litterbox',
            config,
          },
        });

        assert.equal(res.statusCode, 400);
      });
    }
  });
});
