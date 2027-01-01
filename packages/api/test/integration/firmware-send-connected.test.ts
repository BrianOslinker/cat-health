import assert from 'node:assert/strict';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import type { FastifyInstance } from 'fastify';
import type { BoxCheckIn, GetDeviceFirmwareResponseDTO } from 'shared';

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
import { firmwareImage } from '../helpers/firmwareImage.ts';
import { insertDevice, insertProviderAccount } from '../helpers/fixtures.ts';
import { createTestIntegrationManager } from '../helpers/integrationManager.ts';
import {
  createTestApp,
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

const RUNNING = '0a1b2c3d';
const BUILD = '7be20312';
const NODE = 'cathealth/litterbox';

interface Notice {
  send: string;
  fw: string;
  size: number;
  md5: string;
  code: string;
}

const nowSeconds = () => Math.floor(Date.now() / 1000);

const checkIn = (overrides: Partial<BoxCheckIn> = {}): string =>
  JSON.stringify({
    kind: 'litterbox',
    power: 'mains',
    at: nowSeconds(),
    heartbeat_s: 300,
    pending: 0,
    project: 'litterbox',
    chip: 0,
    slot: 1_507_328,
    fw: RUNNING,
    ota_send: null,
    ota_result: null,
    ota_reason: null,
    ...overrides,
  });

describe('sending firmware to a litter box that stays connected', () => {
  let ctx: TestDbContext;
  let broker: MockBroker;
  let eventBus: EventBus;
  let integrationManager: IntegrationManager;
  let app: FastifyInstance;
  let accountId: number;
  let deviceId: number;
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

  /** Points the account at a new broker and waits for the app to subscribe. */
  const connectTo = async (next: MockBroker, start: () => Promise<void>) => {
    broker = next;
    await ctx.db
      .updateTable('provider_account')
      .set({ config: { url: next.url } })
      .where('id', '=', accountId)
      .execute();
    await start();
    await waitFor(() => next.subscriptions.length > 0, 'the subscription');
  };

  const box = async () => {
    const device = await ctx.db
      .selectFrom('device')
      .selectAll()
      .where('id', '=', deviceId)
      .executeTakeFirstOrThrow();
    const found = integrationManager.instantiateDeviceController(device);
    assert.ok(found instanceof ConnectedLitterboxController);
    return found;
  };

  const hear = async (topic: string, payload: string) => {
    const marker = `cathealth/marker/${Math.random()}`;
    let passed = false;
    const listen = (event: { topic: string }) => {
      passed ||= event.topic === marker;
    };
    eventBus.subscribe('mqtt.message', listen);
    broker.publish(`${NODE}/${topic}`, payload);
    broker.publish(marker, '');
    await waitFor(() => passed, `${topic} to arrive`);
    eventBus.unsubscribe('mqtt.message', listen);
  };

  /** A check-in, once the app has dealt with it. */
  const says = async (overrides: Partial<BoxCheckIn> = {}) => {
    await hear('stats', checkIn(overrides));
    const found = await box();
    // Takes its turn behind the check-in.
    if (isFirmwareUpdatable(found)) await found.announceFirmware();
  };

  const notices = () =>
    broker.received.filter(({ topic }) => topic === `${NODE}/cmd/firmware`);
  const lastNotice = () => {
    const last = notices().at(-1);
    assert.ok(last, 'nothing was published');
    assert.deepEqual([last.retain, last.qos], [true, 1]);
    return last.payload.toString();
  };
  const heldNotice = () => {
    const notice: Notice = JSON.parse(lastNotice());
    return notice;
  };

  /** Without prompting the app, which would clear it whatever the result did. */
  const noticeCleared = () =>
    waitFor(
      () => notices().at(-1)?.payload.length === 0,
      'the notice to be cleared',
    );

  const url = () => `/api/devices/${deviceId}/firmware`;
  const send = async (
    image = firmwareImage({ chip: 0, project: 'litterbox', build: BUILD }),
  ) => {
    const form = new FormData();
    form.append('file', new Blob([Uint8Array.from(image)]), 'box.bin');
    const uploaded = await app.inject({
      method: 'POST',
      url: url(),
      payload: form,
    });
    assert.equal(uploaded.statusCode, 200, uploaded.body);
    const [file] = uploaded.json<GetDeviceFirmwareResponseDTO>().files;
    const res = await app.inject({
      method: 'POST',
      url: `${url()}/${file.id}/send`,
    });
    assert.equal(res.statusCode, 200, res.body);
    return res.json<GetDeviceFirmwareResponseDTO>();
  };
  const sends = async () =>
    (
      await app.inject({ method: 'GET', url: url() })
    ).json<GetDeviceFirmwareResponseDTO>().sends;
  const outcome = async () => {
    const [{ state, reason }] = await sends();
    return { state, reason };
  };

  beforeEach(async () => {
    ctx = await createTestDb();
    previousFolder = process.env.FIRMWARE_PATH;
    process.env.FIRMWARE_PATH = join(ctx.tmpDir, 'firmware');
    eventBus = new EventBus();
    accountId = (
      await insertProviderAccount(ctx.db, { provider: 'mqtt', config: {} })
    ).id;
    deviceId = (
      await insertDevice(ctx.db, {
        provider_account_id: accountId,
        external_id: 'litterbox',
        config: { node: 'litterbox', power: 'mains' },
      })
    ).id;
    integrationManager = createTestIntegrationManager(ctx.db, { eventBus });
    await connectTo(await startMockBroker({ answer: () => 0 }), () =>
      integrationManager.initialize(),
    );
    app = await createTestApp(ctx, { integrationManager });
    await hear('status', 'online');
    await says();
  });

  afterEach(async () => {
    await app.close();
    await integrationManager.shutdown();
    await broker.close();
    if (previousFolder === undefined) delete process.env.FIRMWARE_PATH;
    else process.env.FIRMWARE_PATH = previousFolder;
    await destroyTestDb(ctx);
  });

  it("is firmware updatable, and still can't be asked to stay awake", async () => {
    assert.equal(isFirmwareUpdatable(await box()), true);
    assert.equal(isStayAwakeCapable(await box()), false);
  });

  it('leaves the notice on cathealth/litterbox/cmd/firmware, retained, with send, fw, size, md5 and code', async () => {
    const { sends: after } = await send();

    const notice = heldNotice();
    assert.deepEqual(Object.keys(notice), [
      'send',
      'fw',
      'size',
      'md5',
      'code',
    ]);
    assert.deepEqual(
      [notice.send, notice.fw, notice.size],
      [after[0].id, BUILD, 1024],
    );
    assert.match(notice.md5, /^[0-9a-f]{32}$/);
    assert.match(notice.code, /^[0-9a-f]{32}$/);
  });

  it('takes the notice back when the send is cancelled', async () => {
    await send();
    const res = await app.inject({ method: 'DELETE', url: `${url()}/send` });

    assert.equal(res.statusCode, 200, res.body);
    assert.equal(lastNotice(), '');
  });

  it('shows not_yet with the reason busy while a cat is inside', async () => {
    await send();
    await hear(
      'live',
      JSON.stringify({ kg: 6.6, litter_kg: 2.4, cat_inside: true }),
    );
    await says({
      ota_send: heldNotice().send,
      ota_result: 'not_yet',
      ota_reason: 'busy',
    });

    assert.deepEqual(await outcome(), { state: 'waiting', reason: 'busy' });
  });

  it('ends as installed when the new build names the send', async () => {
    await send();
    await hear(
      'stats',
      checkIn({
        fw: BUILD,
        ota_send: heldNotice().send,
        ota_result: 'installed',
      }),
    );
    await noticeCleared();

    assert.deepEqual(await outcome(), { state: 'installed', reason: null });
    assert.equal(lastNotice(), '');
  });

  it('ends as went_back with the reason scale', async () => {
    await send();
    await hear(
      'stats',
      checkIn({
        ota_send: heldNotice().send,
        ota_result: 'went_back',
        ota_reason: 'scale',
      }),
    );
    await noticeCleared();

    assert.deepEqual(await outcome(), { state: 'went_back', reason: 'scale' });
    assert.equal(lastNotice(), '');
  });

  describe('a notice the box has not seen', () => {
    /** Past the minute in which a check-in may have crossed the notice. */
    const later = () => nowSeconds() + 120;
    const drops = async () => {
      await hear('status', 'offline');
      await hear('status', 'online');
    };
    const unseen = async () => (await sends())[0].unseen;

    beforeEach(async () => {
      await send();
      await drops();
      await says({ at: later() });
    });

    it('is not told from the first check-in of a connection', async () => {
      assert.equal(await unseen(), false);
    });

    it('shows once a second check-in has not named the send', async () => {
      await says({ at: later() });

      assert.equal(await unseen(), true);
    });

    it('takes two check-ins again once the box has dropped', async () => {
      await says({ at: later() });
      await drops();
      await says({ at: later() });

      assert.equal(await unseen(), false);
    });
  });

  it('leaves the notice again after the broker was away', async () => {
    await broker.close();
    await waitFor(
      () => !integrationManager.getAccountManager(accountId),
      'the account to go down',
    );
    const { sends: after } = await send();

    await connectTo(await startMockBroker({ answer: () => 0 }), () =>
      integrationManager.initializeAccount(accountId),
    );
    await waitFor(() => notices().length > 0, 'the notice topic');

    assert.equal(heldNotice().send, after[0].id);
  });

  it('keeps no battery reading', async () => {
    await says({ battery_v: 3.9, battery_pct: 70 });
    // Waits for whatever the check-in set off.
    await (await box()).disconnect();

    assert.deepEqual(
      await ctx.db.selectFrom('battery_reading').selectAll().execute(),
      [],
    );
  });
});
