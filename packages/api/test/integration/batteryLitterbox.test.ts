import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import {
  afterEach,
  beforeEach,
  describe,
  it,
  type TestContext,
} from 'node:test';

import type { FastifyInstance } from 'fastify';
import type {
  BoxCheckIn,
  GetDeviceFirmwareResponseDTO,
  GetDeviceResponseDTO,
  GetDiscoveredDevicesResponseDTO,
  ProviderAccountDTO,
} from 'shared';

import { EventBus } from '../../src/services/devices/EventBus.ts';
import type { IntegrationManager } from '../../src/services/devices/IntegrationManager.ts';
import { MqttLitterboxController } from '../../src/services/devices/providers/mqtt/MqttLitterboxController.ts';
import {
  startMockBroker,
  type MockBroker,
} from '../../src/services/devices/providers/mqtt/test/mockBroker.ts';
import { firmwareImage } from '../helpers/firmwareImage.ts';
import {
  insertPet,
  insertWeightMeasurementEvent,
} from '../helpers/fixtures.ts';
import { createTestIntegrationManager } from '../helpers/integrationManager.ts';
import {
  CAT_G,
  frameFor,
  visitWeights,
} from '../helpers/litterboxVisitFrames.ts';
import {
  createTestApp,
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

const NODE = 'cathealth/litterbox2';
const OLD_BUILD = '0a1b2c3d';
const NEW_BUILD = '7be20312';
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

interface Notice {
  send: string;
  fw: string;
  size: number;
  md5: string;
  code: string;
}

interface Outcome {
  send: string | null;
  result: string | null;
  reason: string | null;
}

const nowSeconds = () => Math.floor(Date.now() / 1000);

/** A visit that ended `agoMs` ago, or one from a box whose clock is not set. */
function visitRecord({ agoMs = 0, clock = true, wasteG = 30 } = {}): Buffer {
  const weights = visitWeights().map((w) => (w === 30 ? wasteG : w));
  const ended = clock ? nowSeconds() - Math.round(agoMs / 1000) : 0;
  return Buffer.from(
    frameFor(weights, {
      id: clock ? ended - Math.round(weights.length / 10) : 0,
      ended,
      clock_valid: clock,
    }).bytes,
  );
}

/**
 * The box's side of the conversation, message for message as its firmware has
 * it. The broker's part that the mock lacks is here too: the last retained
 * message of each topic, to replay to an app that connects later.
 */
class PretendBox {
  private build = OLD_BUILD;
  private outcome: Outcome = { send: null, result: null, reason: null };
  private unconfirmed: Buffer[] = [];
  private readonly retained = new Map<string, string | Buffer>();
  private readonly publish: (
    topic: string,
    payload: string | Buffer,
  ) => Promise<void>;
  private readonly tick: (ms: number) => void;

  constructor(
    publish: PretendBox['publish'],
    tick: PretendBox['tick'] = () => {},
  ) {
    this.publish = publish;
    this.tick = tick;
  }

  get lastWords(): ReadonlyMap<string, string | Buffer> {
    return this.retained;
  }

  private async say(topic: string, payload: string | Buffer): Promise<void> {
    this.retained.set(`${NODE}/${topic}`, payload);
    await this.publish(`${NODE}/${topic}`, payload);
  }

  /** Every check-in is followed by `online`, the last before `asleep` too. */
  private async checkIn(): Promise<void> {
    const checkIn: BoxCheckIn = {
      kind: 'litterbox',
      at: nowSeconds(),
      heartbeat_s: 3600,
      pending: this.unconfirmed.length,
      project: 'litterbox-2',
      chip: 9,
      slot: 2_031_616,
      fw: this.build,
      ota_send: this.outcome.send,
      ota_result: this.outcome.result,
      ota_reason: this.outcome.reason,
      battery_v: 3.912,
      battery_pct: 78.4,
      rssi: -61,
    };
    await this.say('stats', JSON.stringify(checkIn));
    await this.say('status', 'online');
  }

  /** Its first check-in still tells of the update before. */
  async connects(): Promise<void> {
    await this.say('status', 'online');
    await this.checkIn();
  }

  async reports(outcome: Outcome): Promise<void> {
    this.outcome = outcome;
    this.tick(SECOND);
    await this.checkIn();
  }

  keeps(...visits: Buffer[]): void {
    this.unconfirmed.push(...visits);
  }

  /** Sends what it keeps, and forgets it only once the broker has answered. */
  async sendsVisits({ answered = true } = {}): Promise<void> {
    for (const visit of this.unconfirmed) await this.say('visit/last', visit);
    if (answered) this.unconfirmed = [];
  }

  async sleeps(): Promise<void> {
    await this.checkIn();
    await this.say('status', 'asleep');
  }

  /** A wake with no update to collect. */
  async wakes(visits: Buffer[] = []): Promise<void> {
    this.keeps(...visits);
    await this.connects();
    await this.sendsVisits();
    await this.sleeps();
  }

  /** The new build says nothing of how it went while it is on trial. */
  async startsOnTrial({ send, fw }: Notice): Promise<void> {
    this.build = fw;
    this.outcome = { send, result: null, reason: null };
    await this.connects();
  }

  /** The old build runs again, and tells the outcome in its first check-in. */
  async goesBack({ send }: Notice, reason: string): Promise<void> {
    this.build = OLD_BUILD;
    this.outcome = { send, result: 'went_back', reason };
    await this.connects();
  }
}

describe('a battery box from start to finish', () => {
  let ctx: TestDbContext;
  let broker: MockBroker;
  let eventBus: EventBus;
  let integrationManager: IntegrationManager;
  let app: FastifyInstance;
  let petId: number;
  let previousFolder: string | undefined;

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

  /** Delivers a message and waits until the app has been handed it. */
  const deliver = async (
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

  const startApp = async () => {
    integrationManager = createTestIntegrationManager(ctx.db, { eventBus });
    await integrationManager.initialize();
    app = await createTestApp(ctx, { integrationManager });
  };

  const stopApp = async () => {
    await app.close();
    await integrationManager.shutdown();
  };

  const get = async <T>(url: string): Promise<T> => {
    const res = await app.inject({ method: 'GET', url });
    assert.equal(res.statusCode, 200, res.body);
    return res.json<T>();
  };

  const post = async <T>(url: string, payload?: object): Promise<T> => {
    const res = await app.inject({ method: 'POST', url, payload });
    assert.equal(res.statusCode, 200, res.body);
    return res.json<T>();
  };

  const addAccount = async () => {
    const { id } = await post<ProviderAccountDTO>('/api/devices/accounts', {
      provider: 'mqtt',
      name: 'Broker',
      config: { url: broker.url },
    });
    await waitFor(() => broker.subscriptions.length > 0, 'the subscription');
    return id;
  };

  const addDevice = async (
    accountId: number,
    { externalId, name, type, config }: GetDiscoveredDevicesResponseDTO[number],
  ) =>
    (
      await post<GetDeviceResponseDTO>('/api/devices', {
        provider_account_id: accountId,
        external_id: externalId,
        name,
        type,
        config,
      })
    ).id;

  const device = (id: number) =>
    get<GetDeviceResponseDTO>(`/api/devices/${id}`);
  const isAsleep = async (id: number) =>
    (await device(id)).signals?.some(({ key }) => key === 'sleep') === true;
  const firmware = (id: number) =>
    get<GetDeviceFirmwareResponseDTO>(`/api/devices/${id}/firmware`);
  const lastSend = async (id: number) => {
    const [last] = (await firmware(id)).sends;
    return { state: last.state, reason: last.reason };
  };

  const visits = (id: number) =>
    ctx.db
      .selectFrom('event')
      .selectAll()
      .where('device_id', '=', id)
      .where('type', '=', 'litterbox_use')
      .orderBy('timestamp')
      .execute();
  const visitCount = async (id: number, count: number) => {
    await waitFor(
      async () => (await visits(id)).length >= count,
      `${count} visits`,
    );
    assert.equal((await visits(id)).length, count);
  };

  /** Returns once the results of everything delivered so far are stored. */
  const resultsStored = async (id: number) => {
    const row = await ctx.db
      .selectFrom('device')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirstOrThrow();
    const box = integrationManager.instantiateDeviceController(row);
    assert.ok(box instanceof MqttLitterboxController);
    await box.announceFirmware();
  };

  /** What the broker holds for the box; null once the app has cleared it. */
  const heldNotice = (): Notice | null => {
    const last = broker.received
      .filter(({ topic }) => topic === `${NODE}/cmd/firmware`)
      .at(-1);
    assert.ok(last?.retain, 'the app never published a notice');
    return last.payload.length > 0 ? JSON.parse(last.payload.toString()) : null;
  };

  const sendUpdate = async (id: number, image: Buffer): Promise<Notice> => {
    const form = new FormData();
    form.append('file', new Blob([Uint8Array.from(image)]), 'box.bin');
    const url = `/api/devices/${id}/firmware`;
    const uploaded = await app.inject({ method: 'POST', url, payload: form });
    assert.equal(uploaded.statusCode, 200, uploaded.body);
    const [file] = uploaded.json<GetDeviceFirmwareResponseDTO>().files;
    return sendAgain(id, file.id);
  };
  const sendAgain = async (id: number, fileId: number): Promise<Notice> => {
    await post(`/api/devices/${id}/firmware/${fileId}/send`);
    const notice = heldNotice();
    assert.ok(notice);
    return notice;
  };

  /**
   * What the box does with a notice: the corrected check-in, which starting a
   * download always sends, then fetch the file and check every byte.
   */
  const collect = async (box: PretendBox, notice: Notice) => {
    const { send, code, size, md5, fw } = notice;
    await box.reports({ send, result: null, reason: null });
    const res = await app.inject({
      method: 'GET',
      url: `/api/firmware/${code}`,
    });
    assert.equal(res.statusCode, 200);
    const file = res.rawPayload;
    assert.equal(file.length, size);
    assert.equal(createHash('md5').update(file).digest('hex'), md5);
    assert.equal(file.toString('hex', 0xb0, 0xb4), fw);
  };

  /** From here on the clock moves only when the test says so. */
  const holdClock = (t: TestContext) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
    return (ms: number) => t.mock.timers.tick(ms);
  };

  /** A box that has been added and has checked in, ready for the rest. */
  const addedBox = async () => {
    const accountId = await addAccount();
    const box = new PretendBox((topic, payload) => deliver(topic, payload));
    const id = await addDevice(accountId, {
      externalId: 'litterbox2',
      name: 'Upstairs',
      type: 'litterbox',
      config: { node: 'litterbox2' },
    });
    await box.wakes();
    return { box, id };
  };

  beforeEach(async () => {
    ctx = await createTestDb();
    previousFolder = process.env.FIRMWARE_PATH;
    process.env.FIRMWARE_PATH = join(ctx.tmpDir, 'firmware');
    petId = (await insertPet(ctx.db)).id;
    await insertWeightMeasurementEvent(ctx.db, {
      pet_id: petId,
      weight: CAT_G,
      timestamp: new Date(Date.now() - 7 * 24 * HOUR),
    });
    eventBus = new EventBus();
    broker = await startMockBroker({ answer: () => 0 });
    await startApp();
  });

  afterEach(async () => {
    await stopApp();
    await broker.close();
    if (previousFolder === undefined) delete process.env.FIRMWARE_PATH;
    else process.env.FIRMWARE_PATH = previousFolder;
    await destroyTestDb(ctx);
  });

  it('is added, records visits, sleeps, goes missing, returns and takes an update', async (t) => {
    const accountId = await addAccount();
    let tick: (ms: number) => void = () => {};
    const box = new PretendBox(
      (topic, payload) => deliver(topic, payload),
      (ms) => tick(ms),
    );
    await box.wakes();
    const [found, ...others] = await get<GetDiscoveredDevicesResponseDTO>(
      `/api/devices/accounts/${accountId}/discover`,
    );
    assert.equal(others.length, 0);
    const id = await addDevice(accountId, found);
    assert.equal((await device(id)).status, 'online');
    tick = holdClock(t);

    tick(30 * MINUTE);
    await box.wakes([visitRecord()]);
    await visitCount(id, 1);
    const [{ data, pet_id }] = await visits(id);
    assert.equal(pet_id, petId);
    assert.ok(data.type === 'litterbox_use');
    assert.equal(data.elimination_type, 'urination');
    assert.equal(await isAsleep(id), true);

    // One missed check-in is no reason to worry, two and the grace are.
    tick(2 * HOUR);
    assert.equal((await device(id)).status, 'online');
    tick(16 * MINUTE);
    assert.equal((await device(id)).status, 'offline');
    assert.equal(await isAsleep(id), false);

    // Out of reach, it kept both visits, which arrive with their own times.
    await box.wakes([
      visitRecord({ agoMs: 90 * MINUTE }),
      visitRecord({ agoMs: 20 * MINUTE }),
    ]);
    await visitCount(id, 3);
    assert.deepEqual(
      (await visits(id)).map(({ timestamp }) =>
        Math.round((Date.now() - timestamp.getTime()) / (10 * MINUTE)),
      ),
      [14, 9, 2],
    );
    assert.equal((await device(id)).status, 'online');
    assert.equal(await isAsleep(id), true);

    const image = firmwareImage({ build: NEW_BUILD, size: 100_000 });
    const notice = await sendUpdate(id, image);
    assert.deepEqual(await lastSend(id), { state: 'waiting', reason: null });

    tick(HOUR);
    await box.connects();
    await collect(box, notice);
    tick(5 * SECOND);
    await box.startsOnTrial(notice);
    await resultsStored(id);
    assert.equal((await firmware(id)).running, NEW_BUILD);
    assert.deepEqual(await lastSend(id), { state: 'waiting', reason: null });

    await box.reports({ send: notice.send, result: 'installed', reason: null });
    await waitFor(() => heldNotice() === null, 'the notice to be cleared');
    await box.sleeps();

    assert.deepEqual(await lastSend(id), { state: 'installed', reason: null });
    assert.equal((await firmware(id)).files[0].role, 'running');
    assert.equal(await isAsleep(id), true);
    assert.equal((await visits(id)).length, 3);
  });

  it('records a visit once when the box sends it again for want of an answer', async () => {
    const { box, id } = await addedBox();
    box.keeps(
      visitRecord({ agoMs: 10 * MINUTE }),
      visitRecord({ clock: false }),
      visitRecord({ clock: false, wasteG: 45 }),
    );
    await box.connects();
    await box.sendsVisits({ answered: false });
    await visitCount(id, 3);

    const fresh = visitRecord();
    await box.wakes([fresh]);

    // The new visit is the last in the queue, so the repeats are done by then.
    await waitFor(
      async () =>
        (await visits(id)).some(({ raw_data }) =>
          raw_data?.subarray(-fresh.length).equals(fresh),
        ),
      'the new visit',
    );
    assert.equal((await visits(id)).length, 4);
  });

  it('ends a send that goes back, and takes the next one', async () => {
    const { box, id } = await addedBox();
    const notice = await sendUpdate(id, firmwareImage({ build: NEW_BUILD }));
    await box.connects();
    await collect(box, notice);
    await box.startsOnTrial(notice);
    await box.goesBack(notice, 'wifi');
    await waitFor(() => heldNotice() === null, 'the notice to be cleared');
    await box.sleeps();

    assert.deepEqual(await lastSend(id), {
      state: 'went_back',
      reason: 'wifi',
    });
    const { running, files } = await firmware(id);
    assert.equal(running, OLD_BUILD);

    // The first check-in of the next wake still tells of the one before.
    const second = await sendAgain(id, files[0].id);
    assert.notEqual(second.send, notice.send);
    await box.connects();
    await resultsStored(id);
    assert.deepEqual(await lastSend(id), { state: 'waiting', reason: null });
    await collect(box, second);
    await box.startsOnTrial(second);
    await box.reports({ send: second.send, result: 'installed', reason: null });
    await box.sleeps();
    await resultsStored(id);

    assert.deepEqual(
      (await firmware(id)).sends.map(({ id: send, state }) => [send, state]),
      [
        [second.send, 'installed'],
        [notice.send, 'went_back'],
      ],
    );
  });

  it('changes an installed update that the box undoes later', async () => {
    const { box, id } = await addedBox();
    const notice = await sendUpdate(id, firmwareImage({ build: NEW_BUILD }));
    await box.connects();
    await collect(box, notice);
    await box.startsOnTrial(notice);
    await box.reports({ send: notice.send, result: 'installed', reason: null });
    await waitFor(() => heldNotice() === null, 'the notice to be cleared');

    await box.goesBack(notice, 'crash');
    await resultsStored(id);

    assert.deepEqual(await lastSend(id), {
      state: 'went_back',
      reason: 'crash',
    });
    assert.equal((await firmware(id)).running, OLD_BUILD);
    assert.equal(heldNotice(), null);
  });

  it('learns of an installed update, and of a visit, after a restart', async () => {
    const { box, id } = await addedBox();
    const notice = await sendUpdate(id, firmwareImage({ build: NEW_BUILD }));
    await box.connects();
    await collect(box, notice);
    await stopApp();

    // Nobody hears the box now; the broker keeps the last of each topic.
    const alone = new PretendBox(async () => {});
    alone.keeps(visitRecord());
    await alone.startsOnTrial(notice);
    await alone.sendsVisits();
    await alone.reports({
      send: notice.send,
      result: 'installed',
      reason: null,
    });
    await alone.sleeps();

    const subscribed = broker.subscriptions.length;
    const published = broker.received.length;
    await startApp();
    await waitFor(
      () => broker.subscriptions.length > subscribed,
      'the subscription',
    );
    assert.deepEqual(await lastSend(id), { state: 'waiting', reason: null });
    for (const [topic, payload] of alone.lastWords) {
      await deliver(topic, payload, true);
    }
    await waitFor(() => heldNotice() === null, 'the notice to be cleared');
    await visitCount(id, 1);

    // The app had left the notice again before it knew.
    assert.ok(
      broker.received
        .slice(published)
        .some(({ topic, payload }) =>
          topic === `${NODE}/cmd/firmware` ? payload.length > 0 : false,
        ),
    );
    assert.deepEqual(await lastSend(id), { state: 'installed', reason: null });
    assert.equal((await firmware(id)).running, NEW_BUILD);
    assert.equal(await isAsleep(id), true);
  });
});
