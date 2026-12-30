import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  afterEach,
  beforeEach,
  describe,
  it,
  type TestContext,
} from 'node:test';

import type { FastifyInstance } from 'fastify';
import type { BoxCheckIn, GetDeviceFirmwareResponseDTO } from 'shared';

import { EventBus } from '../../src/services/devices/EventBus.ts';
import type { IntegrationManager } from '../../src/services/devices/IntegrationManager.ts';
import { MqttLitterboxController } from '../../src/services/devices/providers/mqtt/MqttLitterboxController.ts';
import {
  startMockBroker,
  type MockBroker,
} from '../../src/services/devices/providers/mqtt/test/mockBroker.ts';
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
const NODE = 'cathealth/litterbox2';

interface Notice {
  send: string;
  fw: string;
  size: number;
  md5: string;
  code: string;
}

/** Every character as `%xx`. */
const encoded = (text: string) =>
  text.replace(/./g, (char) => `%${char.charCodeAt(0).toString(16)}`);

const nowSeconds = () => Math.floor(Date.now() / 1000);

const checkIn = (overrides: Partial<BoxCheckIn> = {}): string =>
  JSON.stringify({
    kind: 'litterbox',
    at: nowSeconds(),
    heartbeat_s: 3600,
    pending: 0,
    project: 'litterbox-2',
    chip: 9,
    slot: 2_031_616,
    fw: RUNNING,
    ota_send: null,
    ota_result: null,
    ota_reason: null,
    ...overrides,
  });

describe('sending firmware to a battery box', () => {
  let ctx: TestDbContext;
  let broker: MockBroker;
  let eventBus: EventBus;
  let integrationManager: IntegrationManager;
  let app: FastifyInstance;
  let accountId: number;
  let deviceId: number;
  let folder: string;
  let previousFolder: string | undefined;
  let logged: string[];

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
  const connectTo = async (
    next: MockBroker,
    start: () => Promise<void>,
    options: { keep_messages?: boolean } = {},
  ) => {
    broker = next;
    await ctx.db
      .updateTable('provider_account')
      .set({ config: { url: next.url, ...options } })
      .where('id', '=', accountId)
      .execute();
    await start();
    await waitFor(() => next.subscriptions.length > 0, 'the subscription');
  };

  const reconnect = async () => {
    const previous = broker;
    await connectTo(await startMockBroker({ answer: () => 0 }), () =>
      integrationManager.initializeAccount(accountId),
    );
    await previous.close();
    await waitFor(() => notices().length > 0, 'the notice topic');
  };

  const loseBroker = async () => {
    await broker.close();
    await waitFor(
      () => !integrationManager.getAccountManager(accountId),
      'the account to go down',
    );
  };

  const box = async () => {
    const device = await ctx.db
      .selectFrom('device')
      .selectAll()
      .where('id', '=', deviceId)
      .executeTakeFirstOrThrow();
    const found = integrationManager.instantiateDeviceController(device);
    assert.ok(found instanceof MqttLitterboxController);
    return found;
  };

  const hear = async (topic: string, payload: string, retain = false) => {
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

  /** A check-in, once the app has dealt with it. */
  const says = async (overrides: Partial<BoxCheckIn> = {}) => {
    await hear(`${NODE}/stats`, checkIn(overrides));
    // Takes its turn behind the check-in.
    await (await box()).announceFirmware();
  };

  const notices = (node = NODE) =>
    broker.received.filter(({ topic }) => topic === `${node}/cmd/firmware`);
  const lastNotice = (node = NODE) => {
    const last = notices(node).at(-1);
    assert.ok(last, 'nothing was published');
    assert.deepEqual([last.retain, last.qos], [true, 1]);
    return last.payload.toString();
  };
  /** Without prompting the app, which would clear it whatever the result did. */
  const noticeCleared = () =>
    waitFor(
      () => notices().at(-1)?.payload.length === 0,
      'the notice to be cleared',
    );
  const heldNotice = () => {
    const notice: Notice = JSON.parse(lastNotice());
    return notice;
  };

  const url = () => `/api/devices/${deviceId}/firmware`;
  const upload = async (image: Buffer = firmwareImage({ build: BUILD })) => {
    const form = new FormData();
    form.append('file', new Blob([Uint8Array.from(image)]), 'box.bin');
    const res = await app.inject({ method: 'POST', url: url(), payload: form });
    assert.equal(res.statusCode, 200, res.body);
    const { files } = res.json<GetDeviceFirmwareResponseDTO>();
    const [newest] = files.sort((a, b) =>
      b.uploadedAt.localeCompare(a.uploadedAt),
    );
    return newest.id;
  };
  const postSend = (fileId: number) =>
    app.inject({ method: 'POST', url: `${url()}/${fileId}/send` });
  const send = async (fileId: number) => {
    const res = await postSend(fileId);
    assert.equal(res.statusCode, 200, res.body);
    return res.json<GetDeviceFirmwareResponseDTO>();
  };
  const cancel = () => app.inject({ method: 'DELETE', url: `${url()}/send` });
  const sends = async () =>
    (
      await app.inject({ method: 'GET', url: url() })
    ).json<GetDeviceFirmwareResponseDTO>().sends;
  const states = async () => (await sends()).map(({ state }) => state);
  const patch = async (payload: Record<string, unknown>) => {
    const res = await app.inject({
      method: 'PATCH',
      url: `/api/devices/${deviceId}`,
      payload,
    });
    assert.equal(res.statusCode, 200, res.body);
  };
  const download = (code: string) =>
    app.inject({ method: 'GET', url: `/api/firmware/${code}` });
  const refusal = async (fileId: number) => {
    const res = await postSend(fileId);
    assert.equal(res.statusCode, 400, res.body);
    assert.deepEqual(await sends(), []);
    return res.json<{ message: string }>().message;
  };

  beforeEach(async () => {
    ctx = await createTestDb();
    folder = join(ctx.tmpDir, 'firmware');
    previousFolder = process.env.FIRMWARE_PATH;
    process.env.FIRMWARE_PATH = folder;
    eventBus = new EventBus();
    logged = [];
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
    integrationManager = createTestIntegrationManager(ctx.db, { eventBus });
    await connectTo(await startMockBroker({ answer: () => 0 }), () =>
      integrationManager.initialize(),
    );
    app = await createTestApp(ctx, {
      integrationManager,
      logger: { stream: { write: (line) => logged.push(line) } },
    });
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

  describe('a notice the box has not seen', () => {
    /** Past the minute in which a check-in may have crossed the notice. */
    const later = () => nowSeconds() + 120;
    const sleeps = () => hear(`${NODE}/status`, 'asleep');
    const unseen = async () => (await sends())[0].unseen;

    beforeEach(async () => {
      await sleeps();
      await send(await upload());
    });

    it('is not told from the first check-in of a connection', async () => {
      await says({ at: later() });

      assert.equal(await unseen(), false);
    });

    it('shows once the box sleeps without having named the send', async () => {
      await says({ at: later() });
      await sleeps();

      assert.equal(await unseen(), true);
    });

    it('shows once a second check-in names another send', async () => {
      await says({ at: later() });
      await says({ at: later() + 1, ota_send: '0badf00d' });

      assert.equal(await unseen(), true);
    });

    it('does not show when the second check-in names the send', async () => {
      await says({ at: later() });
      const { send: id } = heldNotice();
      await says({ at: later() + 1, ota_send: id });
      assert.equal(await unseen(), false);
      await sleeps();

      assert.equal(await unseen(), false);
    });

    it('goes by the latest arrival when the box clock steps back', async () => {
      await says({ at: later() + 30 });
      const { send: id } = heldNotice();
      await says({ at: later(), ota_send: id });
      assert.equal(await unseen(), false);
      await sleeps();

      assert.equal(await unseen(), false);
    });

    it('goes by it too once the device is loaded again', async () => {
      await says({ at: later() + 30 });
      const { send: id } = heldNotice();
      await says({ at: later(), ota_send: id });
      await sleeps();
      const before = await box();
      await integrationManager.reconcileDeviceController(deviceId);
      assert.notEqual(await box(), before);

      assert.equal(await unseen(), false);
    });

    it('does not show for a check-in within a minute of the send', async () => {
      await says({ at: nowSeconds() + 30 });
      await sleeps();

      assert.equal(await unseen(), false);
    });

    it('is not told from a connection that dropped', async () => {
      await says({ at: later() });
      await hear(`${NODE}/status`, 'offline');

      assert.equal(await unseen(), false);
    });

    it('shows from the retained check-in of a sleeping box', async () => {
      const retained = checkIn({ at: later() });
      await reconnect();
      await hear(`${NODE}/status`, 'asleep', true);
      await hear(`${NODE}/stats`, retained, true);

      assert.equal(await unseen(), true);
    });
  });

  describe('the notice', () => {
    it('is left for the box, exactly as it reads it', async () => {
      const image = firmwareImage({ build: BUILD });
      const body = await send(await upload(image));

      const text = lastNotice();
      const { send: id, md5, code } = heldNotice();
      assert.equal(
        text,
        `{"send":"${id}","fw":"${BUILD}","size":${image.length},"md5":"${md5}","code":"${code}"}`,
      );
      assert.match(id, /^[0-9a-f]{8}$/);
      assert.match(md5, /^[0-9a-f]{32}$/);
      assert.match(code, /^[0-9a-f]{32}$/);
      assert.deepEqual(
        body.sends.map((sent) => [sent.id, sent.build, sent.state]),
        [[id, BUILD, 'waiting']],
      );
    });

    it('has a new id and code each time, and only the last send waits', async () => {
      const fileId = await upload();
      await send(fileId);
      const first = heldNotice();
      await send(fileId);
      const second = heldNotice();

      assert.notEqual(second.send, first.send);
      assert.notEqual(second.code, first.code);
      assert.deepEqual(
        (await sends()).map(({ id, state }) => [id, state]),
        [
          [second.send, 'waiting'],
          [first.send, 'cancelled'],
        ],
      );
    });

    it('names the one waiting send after two clicks at once', async () => {
      const fileId = await upload();
      await Promise.all([send(fileId), send(fileId)]);

      const waiting = (await sends()).filter((s) => s.state === 'waiting');
      assert.equal(waiting.length, 1);
      assert.equal(heldNotice().send, waiting[0].id);
    });

    it('is taken back when the send is cancelled', async () => {
      await send(await upload());
      const res = await cancel();

      assert.equal(res.statusCode, 200, res.body);
      assert.equal(lastNotice(), '');
      assert.deepEqual(await states(), ['cancelled']);
    });

    it('is cleared at connect while nothing waits', async () => {
      await reconnect();

      assert.equal(lastNotice(), '');
    });

    it('is left again at connect while a send waits', async () => {
      await send(await upload());
      const notice = lastNotice();
      await reconnect();

      assert.equal(lastNotice(), notice);
    });

    it('follows once the broker is back after a send without it', async () => {
      const fileId = await upload();
      await loseBroker();
      const body = await send(fileId);
      assert.equal(body.sends[0].state, 'waiting');

      await reconnect();

      assert.equal(heldNotice().send, body.sends[0].id);
    });

    it('is cleared once the broker is back after a cancel without it', async () => {
      await send(await upload());
      await loseBroker();
      assert.equal((await cancel()).statusCode, 200);

      await reconnect();

      assert.equal(lastNotice(), '');
    });
  });

  describe('when the device is reloaded during a request', () => {
    /** Replaces the controller right after the request has looked it up. */
    const reloadAfterLookup = (t: TestContext) => {
      const lookup =
        integrationManager.resolveLiveController.bind(integrationManager);
      let reloaded = false;
      t.mock.method(
        integrationManager,
        'resolveLiveController',
        async (id: number) => {
          const found = await lookup(id);
          if (!reloaded) {
            reloaded = true;
            await integrationManager.reconcileDeviceController(id);
            // Lets the new controller say what waits before the write.
            await (await box()).announceFirmware();
          }
          return found;
        },
      );
    };

    it('leaves the notice of a new send', async (t) => {
      const fileId = await upload();
      reloadAfterLookup(t);
      const { sends: after } = await send(fileId);

      assert.equal(heldNotice().send, after[0].id);
    });

    it('takes back the notice of a cancelled send', async (t) => {
      await send(await upload());
      reloadAfterLookup(t);
      await cancel();

      assert.equal(lastNotice(), '');
    });
  });

  describe('refuses', () => {
    it('a file that does not exist, or is of another device', async () => {
      const other = await insertDevice(ctx.db, {
        provider_account_id: accountId,
        external_id: 'litterbox3',
        config: { node: 'litterbox3' },
      });
      const fileId = await upload();
      await ctx.db
        .updateTable('device_firmware_file')
        .set({ device_id: other.id })
        .execute();

      assert.equal((await postSend(fileId)).statusCode, 404);
      assert.equal((await postSend(999)).statusCode, 404);
    });

    it('the build the box runs', async () => {
      const fileId = await upload();
      await says({ fw: BUILD });

      assert.equal(await refusal(fileId), 'The box already runs this firmware');
    });

    for (const [what, now, message] of [
      [
        'project',
        { project: 'litterbox-3' },
        'This firmware is for litterbox-2, not litterbox-3',
      ],
      [
        'chip',
        { chip: 5 },
        "This firmware is built for another chip than the box's",
      ],
      [
        'slot',
        { slot: 512 },
        "This firmware is bigger than the box's slot (512 bytes)",
      ],
    ] as const) {
      it(`a file that no longer fits the box's ${what}`, async () => {
        const fileId = await upload();
        await says(now);

        assert.equal(await refusal(fileId), message);
      });
    }

    it('a file stored before the app checked that it takes updates', async () => {
      const fileId = await upload();
      const old = firmwareImage({ build: BUILD, updates: false });
      await writeFile(join(folder, `${fileId}.bin`), old);
      await ctx.db
        .updateTable('device_firmware_file')
        .set({ md5: createHash('md5').update(old).digest('hex') })
        .execute();

      assert.equal(
        await refusal(fileId),
        "This firmware is too old: with it, the box couldn't undo or collect updates",
      );
    });

    it('a file that changed on disk', async () => {
      const fileId = await upload();
      await writeFile(join(folder, `${fileId}.bin`), Buffer.alloc(1024));

      assert.equal(
        await refusal(fileId),
        'The stored firmware file is missing or damaged. Upload it again',
      );
    });

    it('until the box has checked in', async () => {
      const fileId = await upload();
      await reconnect();

      assert.equal(await refusal(fileId), "Box hasn't checked in yet");
    });
  });

  describe('the result', () => {
    let id: string;

    beforeEach(async () => {
      await send(await upload());
      id = heldNotice().send;
    });

    const outcome = async () => {
      const [{ state, reason, finishedAt }] = await sends();
      return { state, reason, finished: finishedAt !== null };
    };
    const WAITING = { state: 'waiting', reason: null, finished: false };

    for (const [state, reason] of [
      ['installed', null],
      ['installed', 'scale'],
      ['went_back', 'wifi'],
      ['failed', 'checksum'],
    ] as const) {
      it(`is ${state}${reason ? ` with the reason ${reason}` : ''}`, async () => {
        await hear(
          `${NODE}/stats`,
          checkIn({ ota_send: id, ota_result: state, ota_reason: reason }),
        );
        await noticeCleared();

        assert.deepEqual(await outcome(), { state, reason, finished: true });
      });
    }

    it('stays open while the box says not yet, with the latest reason', async () => {
      for (const reason of ['busy', 'battery']) {
        await says({ ota_send: id, ota_result: 'not_yet', ota_reason: reason });
        assert.deepEqual(await outcome(), { ...WAITING, reason });
      }
      assert.equal(heldNotice().send, id);
    });

    it('stays open while the new build is on trial, which may go back', async () => {
      await says({ fw: BUILD, ota_send: id });
      assert.deepEqual(await outcome(), WAITING);
      assert.equal(heldNotice().send, id);

      await says({
        ota_send: id,
        ota_result: 'went_back',
        ota_reason: 'broker',
      });
      assert.equal((await outcome()).state, 'went_back');
    });

    for (const [what, ignored] of [
      ['the first message of a connection', { ota_send: null }],
      [
        'the result of another send',
        { ota_send: 'ffffffff', ota_result: 'installed' },
      ],
      ['a result this app does not know', { ota_result: 'exploded' }],
    ] as const) {
      it(`is not changed by ${what}`, async () => {
        await says({ ota_send: id, fw: BUILD, ...ignored });

        assert.deepEqual(await outcome(), WAITING);
        assert.equal(heldNotice().send, id);
      });
    }

    it('is not changed by a retained check-in from before the send', async () => {
      await reconnect();
      await hear(
        `${NODE}/stats`,
        checkIn({
          at: nowSeconds() - 60,
          ota_send: id,
          ota_result: 'installed',
        }),
        true,
      );
      await (await box()).announceFirmware();

      assert.deepEqual(await outcome(), WAITING);
    });

    describe('in a check-in sent after the box clock stepped back', () => {
      beforeEach(() => says({ at: nowSeconds() + 30 }));

      it('stores and shows why the box waits', async () => {
        await says({
          ota_send: id,
          ota_result: 'not_yet',
          ota_reason: 'battery',
        });

        assert.deepEqual(await outcome(), { ...WAITING, reason: 'battery' });
      });

      it('ends the send', async () => {
        await says({ ota_send: id, ota_result: 'installed' });

        assert.equal((await outcome()).state, 'installed');
        assert.equal(lastNotice(), '');
      });

      it('counts though the box clock is now behind the send', async () => {
        await says({
          at: nowSeconds() - 5,
          ota_send: id,
          ota_result: 'installed',
        });

        const [{ state, sentAt, finishedAt }] = await sends();
        assert.equal(state, 'installed');
        assert.equal(finishedAt, sentAt);
      });

      it('changes nothing when it is of another send', async () => {
        await says({ ota_send: 'ffffffff', ota_result: 'installed' });

        assert.deepEqual(await outcome(), WAITING);
      });
    });

    it('counts in the second the send was made', async () => {
      const sentAt = Math.floor(Date.now() / 1000) * 1000 + 999;
      await ctx.db
        .updateTable('device_firmware_send')
        .set({ sent_at: sentAt })
        .execute();
      await says({
        at: Math.floor(sentAt / 1000),
        ota_send: id,
        ota_result: 'installed',
      });

      assert.equal((await outcome()).state, 'installed');
    });

    it('counts from a box without a clock, whose id proves it read the notice', async () => {
      await says({ at: null, ota_send: id, ota_result: 'installed' });

      assert.equal((await outcome()).state, 'installed');
    });

    it('does not change once it is in', async () => {
      await says({ ota_send: id, ota_result: 'failed', ota_reason: 'crash' });
      const ended = await sends();
      const published = notices().length;
      for (const result of ['failed', 'installed', 'not_yet']) {
        await hear(
          `${NODE}/stats`,
          checkIn({ ota_send: id, ota_result: result, ota_reason: 'busy' }),
        );
      }
      await (await box()).announceFirmware();

      assert.deepEqual(await sends(), ended);
      assert.equal(notices().length, published + 1);
    });

    describe('that the box takes back after installing', () => {
      const wentBack = (overrides: Partial<BoxCheckIn> = {}) =>
        checkIn({
          ota_send: id,
          ota_result: 'went_back',
          ota_reason: 'crash',
          ...overrides,
        });
      const settled = async () => (await box()).announceFirmware();
      /** Starts afresh, as only a live check-in replaces another. */
      const replays = async (payload: string) => {
        await reconnect();
        await hear(`${NODE}/stats`, payload, true);
        await settled();
      };
      const INSTALLED = { state: 'installed', reason: null, finished: true };
      const WENT_BACK = { state: 'went_back', reason: 'crash', finished: true };
      let installedAt: number;

      beforeEach(async () => {
        installedAt = nowSeconds() - 600;
        await ctx.db
          .updateTable('device_firmware_send')
          .set({ sent_at: (installedAt - 60) * 1000 })
          .execute();
        await says({
          at: installedAt,
          fw: BUILD,
          ota_send: id,
          ota_result: 'installed',
        });
        assert.deepEqual(await outcome(), INSTALLED);
      });

      it('is went back, with its reason and time, and offers no notice', async () => {
        const before = notices().length;
        await hear(`${NODE}/stats`, wentBack({ at: installedAt + 300 }));
        await settled();

        assert.deepEqual(await outcome(), WENT_BACK);
        assert.equal(
          (await sends())[0].finishedAt,
          new Date((installedAt + 300) * 1000).toISOString(),
        );
        assert.ok(notices().length > before);
        for (const { payload } of notices().slice(before)) {
          assert.equal(payload.length, 0);
        }
      });

      for (const [what, at] of [
        ['without a clock', () => null],
        ['whose clock stepped back', () => installedAt - 300],
      ] as const) {
        it(`counts live from a box ${what}, and never ends before it was installed`, async () => {
          await hear(`${NODE}/stats`, wentBack({ at: at() }));
          await settled();

          assert.deepEqual(await outcome(), WENT_BACK);
          const [{ finishedAt }] = await sends();
          assert.ok(finishedAt);
          assert.ok(Date.parse(finishedAt) >= installedAt * 1000);
        });
      }

      it('counts from a retained check-in sent after the install', async () => {
        await replays(wentBack({ at: installedAt + 300 }));

        assert.deepEqual(await outcome(), WENT_BACK);
      });

      for (const [what, at] of [
        ['from before the install', () => installedAt - 30],
        ['that names no time', () => null],
      ] as const) {
        it(`is not changed by a retained check-in ${what}`, async () => {
          await replays(wentBack({ at: at() }));
          assert.deepEqual(await outcome(), INSTALLED);

          // The box repeats it at each check-in, so nothing is lost.
          await hear(`${NODE}/stats`, wentBack({ at: at() }));
          await settled();
          assert.deepEqual(await outcome(), WENT_BACK);
        });
      }

      for (const result of ['installed', 'not_yet', 'failed']) {
        it(`stays went back after ${result}, live or retained`, async () => {
          await hear(`${NODE}/stats`, wentBack());
          await settled();
          const ended = await sends();
          const late = { ota_send: id, ota_result: result };
          await says(late);
          await says({ ...late, at: null });
          await replays(checkIn(late));

          assert.deepEqual(await sends(), ended);
        });
      }

      it('is changed by no other result', async () => {
        const ended = await sends();
        for (const result of ['installed', 'not_yet', 'failed']) {
          await says({ ota_send: id, ota_result: result, ota_reason: 'crash' });
        }

        assert.deepEqual(await sends(), ended);
      });

      it('is not changed once another update was sent', async () => {
        await send(await upload(firmwareImage({ build: '11111111' })));
        const newer = heldNotice();
        await hear(`${NODE}/stats`, wentBack());
        await settled();
        assert.deepEqual(await states(), ['waiting', 'installed']);
        assert.equal(heldNotice().send, newer.send);

        await cancel();
        await hear(`${NODE}/stats`, wentBack());
        await settled();
        assert.deepEqual(await states(), ['cancelled', 'installed']);
      });
    });

    it('does not reopen a cancelled send', async () => {
      await cancel();
      await says({ ota_send: id, ota_result: 'went_back', ota_reason: 'wifi' });

      assert.deepEqual(await states(), ['cancelled']);
    });

    describe('of a send that was cancelled after the box had taken it', () => {
      it('is installed once the box says so', async () => {
        await says({ fw: BUILD, ota_send: id });
        await cancel();
        await says({ fw: BUILD, ota_send: id, ota_result: 'installed' });

        assert.deepEqual(await outcome(), {
          state: 'installed',
          reason: null,
          finished: true,
        });
        assert.equal(lastNotice(), '');
      });

      it('is installed though another was sent meanwhile, which still waits', async () => {
        await says({ fw: BUILD, ota_send: id });
        await send(await upload(firmwareImage({ build: '11111111' })));
        const newer = heldNotice();
        await says({ fw: BUILD, ota_send: id, ota_result: 'installed' });

        assert.deepEqual(await states(), ['waiting', 'installed']);
        assert.equal(heldNotice().send, newer.send);
      });

      for (const result of ['failed', 'not_yet']) {
        it(`stays cancelled after ${result}`, async () => {
          await cancel();
          await says({ ota_send: id, ota_result: result });

          assert.deepEqual(await states(), ['cancelled']);
        });
      }
    });

    describe('when another firmware is installed by hand meanwhile', () => {
      const BY_HAND = '22222222';

      it('is cancelled, and its notice taken back', async () => {
        await hear(`${NODE}/stats`, checkIn({ fw: BY_HAND }));
        await noticeCleared();

        assert.deepEqual(await states(), ['cancelled']);
      });

      it('is cancelled too when the box already says not yet', async () => {
        await says({
          fw: BY_HAND,
          ota_send: id,
          ota_result: 'not_yet',
          ota_reason: 'busy',
        });

        assert.deepEqual(await states(), ['cancelled']);
      });

      it('leaves an update sent after that', async () => {
        await says({ fw: BY_HAND });
        await send(await upload());
        await says({ fw: BY_HAND });

        assert.deepEqual(await states(), ['waiting', 'cancelled']);
      });

      it('is told from the update itself going back, before the box says so', async () => {
        await says({ fw: BUILD, ota_send: id });
        await says({ ota_send: null });
        assert.deepEqual(await outcome(), WAITING);

        await says({
          ota_send: id,
          ota_result: 'went_back',
          ota_reason: 'wifi',
        });
        assert.equal((await outcome()).state, 'went_back');
      });
    });

    it('leaves out a reason this app does not know', async () => {
      for (const reason of ['true', '{"a":1}', '2026-12-22T10:00:00']) {
        await says({ ota_send: id, ota_result: 'not_yet', ota_reason: reason });
        assert.deepEqual(await outcome(), WAITING);
      }
    });

    for (const digits of ['12345678', '1e234567', '00000000']) {
      it(`finds a send called ${digits}, which reads like a number`, async () => {
        await ctx.db
          .updateTable('device_firmware_send')
          .set({ id: digits })
          .execute();
        await (await box()).announceFirmware();
        assert.equal(heldNotice().send, digits);

        await says({ ota_send: digits, ota_result: 'installed' });

        assert.equal((await sends())[0].id, digits);
        assert.equal((await outcome()).state, 'installed');
      });
    }
  });

  describe('a result from while the app was off', () => {
    const endedAt = (nowSeconds() - 1800) * 1000;
    let result: string;

    /** Stops the app with a send waiting, and starts it on a new broker. */
    const restart = async (
      options: { keep_messages?: boolean },
      queued: { topic: string; payload: Buffer }[] = [],
    ) => {
      await app.close();
      await integrationManager.shutdown();
      await broker.close();
      integrationManager = createTestIntegrationManager(ctx.db, { eventBus });
      await connectTo(
        await startMockBroker({ answer: () => 0, queued }),
        () => integrationManager.initialize(),
        options,
      );
      app = await createTestApp(ctx, { integrationManager });
    };

    const endsOnce = async (retain: boolean) => {
      await noticeCleared();
      const ended = await sends();
      assert.equal(ended.length, 1);
      assert.equal(ended[0].state, 'went_back');
      assert.equal(ended[0].reason, 'wifi');
      assert.equal(ended[0].finishedAt, new Date(endedAt).toISOString());

      await hear(`${NODE}/stats`, result, retain);
      await (await box()).announceFirmware();
      assert.deepEqual(await sends(), ended);
      assert.equal(lastNotice(), '');
    };

    beforeEach(async () => {
      await send(await upload());
      await ctx.db
        .updateTable('device_firmware_send')
        .set({ sent_at: endedAt - 60_000 })
        .execute();
      result = checkIn({
        at: endedAt / 1000,
        ota_send: heldNotice().send,
        ota_result: 'went_back',
        ota_reason: 'wifi',
      });
    });

    it('ends the send once when the broker replays the retained check-in', async () => {
      await restart({});
      await hear(`${NODE}/stats`, result, true);

      await endsOnce(true);
    });

    it('ends the send once when the broker held the check-in for the app', async () => {
      await restart({ keep_messages: true }, [
        { topic: `${NODE}/stats`, payload: Buffer.from(result) },
      ]);

      await endsOnce(false);
    });
  });

  it('keeps a newer check-in when the broker held an older one', async () => {
    const previous = broker;
    await connectTo(
      await startMockBroker({ answer: () => 0 }),
      () => integrationManager.initializeAccount(accountId),
      { keep_messages: true },
    );
    await previous.close();
    const at = nowSeconds();
    await hear(`${NODE}/stats`, checkIn({ at, fw: BUILD }), true);
    // Held, since the broker has not returned the catch-up token.
    await hear(`${NODE}/stats`, checkIn({ at: at - 60 }));

    assert.equal((await box()).lastCheckIn()?.fw, BUILD);
    assert.equal((await box()).lastContact()?.atMs, at * 1000);
    assert.equal((await box()).lastContact()?.awake, false);
  });

  describe('the download', () => {
    let code: string;
    const image = firmwareImage({ build: BUILD, size: 200_000 });

    beforeEach(async () => {
      await send(await upload(image));
      code = heldNotice().code;
    });

    it('is the file whole, with its length, over a real connection', async () => {
      const base = await app.listen({ port: 0, host: '127.0.0.1' });
      const res = await fetch(`${base}/api/firmware/${code}`, {
        headers: { 'accept-encoding': 'gzip, br', connection: 'close' },
      });

      assert.equal(res.status, 200);
      assert.equal(res.headers.get('content-length'), String(image.length));
      assert.equal(res.headers.get('content-type'), 'application/octet-stream');
      assert.equal(res.headers.get('cache-control'), 'no-store');
      assert.equal(res.headers.get('transfer-encoding'), null);
      assert.equal(res.headers.get('content-encoding'), null);
      assert.deepEqual(Buffer.from(await res.arrayBuffer()), image);
    });

    it('can be repeated and does not finish the send', async () => {
      await download(code);

      assert.equal((await download(code)).statusCode, 200);
      assert.deepEqual(await states(), ['waiting']);
    });

    it('answers the same 404 for every other code', async () => {
      const missing = await download('f'.repeat(32));
      assert.equal(missing.statusCode, 404);
      assert.equal(missing.headers['cache-control'], 'no-store');
      const same = (res: typeof missing, what: string) =>
        assert.deepEqual(
          [res.statusCode, res.body, res.headers['cache-control']],
          [404, missing.body, 'no-store'],
          what,
        );

      same(await download('x'), 'malformed');
      same(await download(code.toUpperCase()), 'upper case');
      same(await download('a'.repeat(500)), 'too long');
      same(await download(`${code}/x`), 'a longer path');
      await writeFile(join(folder, (await readdir(folder))[0]), 'short');
      same(await download(code), 'a damaged file');
      await cancel();
      same(await download(code), 'cancelled');
    });

    it('ends with the update', async () => {
      await says({ ota_send: heldNotice().send, ota_result: 'installed' });

      assert.equal((await download(code)).statusCode, 404);
    });

    it('keeps the code out of the log and of the device routes', async () => {
      const target = `/api/firmware/${code}`;
      await download(code);
      await app.inject({ method: 'HEAD', url: target });
      await app.inject({ method: 'POST', url: target });
      await app.inject({ method: 'GET', url: `${target}/x?y=${code}` });
      await app.inject({
        method: 'GET',
        url: target,
        headers: { host: 'elsewhere.example.com' },
      });
      await writeFile(join(folder, (await readdir(folder))[0]), 'short');
      await download(code);
      const answers = await Promise.all(
        ['/api/devices', `/api/devices/${deviceId}`, url()].map((path) =>
          app.inject({ method: 'GET', url: path }),
        ),
      );

      const log = logged.join('');
      assert.match(log, /incoming request/);
      assert.ok(!log.includes(code), log);
      for (const { statusCode, body } of answers) {
        assert.equal(statusCode, 200);
        assert.ok(!body.includes(code));
      }
    });

    for (const [how, target] of [
      ['a letter of the path encoded', (c: string) => `/api/firmw%61re/${c}`],
      ['the slash encoded', (c: string) => `/api/firmware%2F${c}`],
      ['the slash encoded twice', (c: string) => `/api/firmware%252f${c}`],
      ['the code encoded', (c: string) => `/api/firmware/${encoded(c)}`],
      [
        'the code in a malformed query',
        (c: string) => `/api/pets?x=%zz&y=${c}`,
      ],
    ] as const) {
      it(`keeps the code out of the log with ${how}`, async () => {
        await app.inject({ method: 'GET', url: target(code) });

        const log = logged.join('');
        assert.match(log, /\[code\]/);
        assert.ok(!log.includes(code), log);
        assert.ok(!log.includes(encoded(code)), log);
        for (const line of logged) JSON.parse(line);
      });
    }
  });

  describe('when the device goes', () => {
    let code: string;

    beforeEach(async () => {
      await send(await upload());
      code = heldNotice().code;
    });

    it('cancels the send and clears the notice when it is switched off', async () => {
      await patch({ enabled: false });

      assert.equal(lastNotice(), '');
      assert.deepEqual(await states(), ['cancelled']);
      assert.equal((await download(code)).statusCode, 404);
    });

    it('leaves nothing waiting when it is switched on again', async () => {
      await patch({ enabled: false });
      const before = notices().length;
      await patch({ enabled: true });
      await waitFor(() => notices().length > before, 'the notice topic');

      assert.equal(lastNotice(), '');
      assert.deepEqual(await states(), ['cancelled']);
    });

    it('clears the old node when it is pointed at another', async () => {
      await patch({ config: { node: 'litterbox3' } });
      await waitFor(
        () => notices('cathealth/litterbox3').length > 0,
        'the new node',
      );

      assert.equal(lastNotice(), '');
      assert.equal(lastNotice('cathealth/litterbox3'), '');
      assert.deepEqual(await states(), ['cancelled']);
    });

    it('keeps the send through any other edit', async () => {
      const notice = lastNotice();
      await patch({ name: 'Upstairs' });
      await (await box()).announceFirmware();

      assert.deepEqual(await states(), ['waiting']);
      assert.equal(lastNotice(), notice);
    });

    it('makes the code useless when it is switched off without a broker', async () => {
      await loseBroker();
      await patch({ enabled: false });

      assert.equal((await download(code)).statusCode, 404);
    });

    it('is released before a delete: notice cleared, files gone', async () => {
      await integrationManager.releaseDevice(deviceId);
      // Its history has its own rules, whoever deletes the device.
      await ctx.db.deleteFrom('event').execute();
      await ctx.db.deleteFrom('device').where('id', '=', deviceId).execute();

      assert.equal(lastNotice(), '');
      assert.deepEqual(await readdir(folder), []);
      assert.equal((await download(code)).statusCode, 404);
    });
  });
});
