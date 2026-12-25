import assert from 'node:assert/strict';
import fs, {
  mkdir,
  readdir,
  readFile,
  stat,
  writeFile,
} from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

import type { FastifyInstance } from 'fastify';
import type { GetDeviceFirmwareResponseDTO } from 'shared';

import type {
  AccountManager,
  DeviceController,
  FirmwareReport,
  FirmwareUpdatable,
} from '../../src/services/devices/types.ts';
import { clearStrayFirmware } from '../../src/services/firmware/deviceFirmware.ts';
import { firmwareImage } from '../helpers/firmwareImage.ts';
import { insertDevice, insertProviderAccount } from '../helpers/fixtures.ts';
import { createTestIntegrationManager } from '../helpers/integrationManager.ts';
import {
  createTestApp,
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

const SLOT = 4096;
const BOUNDARY = 'firmware-test-boundary';

interface Part {
  filename?: string;
  content: Buffer;
}

const multipart = (parts: Part[]) => ({
  headers: { 'content-type': `multipart/form-data; boundary=${BOUNDARY}` },
  payload: Buffer.concat([
    ...parts.flatMap(({ filename = 'firmware.bin', content }) => [
      Buffer.from(
        `--${BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\n` +
          'Content-Type: application/octet-stream\r\n\r\n',
      ),
      content,
      Buffer.from('\r\n'),
    ]),
    Buffer.from(`--${BOUNDARY}--\r\n`),
  ]),
});

/** A distinct image per build. */
const imageOf = (build: string) => firmwareImage({ build });

describe('device firmware', () => {
  let ctx: TestDbContext;
  let app: FastifyInstance;
  let folder: string;
  let previousFolder: string | undefined;
  let deviceId: number;
  let plainDeviceId: number;
  let report: FirmwareReport | null;

  beforeEach(async () => {
    ctx = await createTestDb();
    folder = join(ctx.tmpDir, 'firmware');
    previousFolder = process.env.FIRMWARE_PATH;
    process.env.FIRMWARE_PATH = folder;
    report = {
      project: 'litterbox-2',
      chip: 9,
      slot: SLOT,
      build: '00000000',
    };

    const accountId = (
      await insertProviderAccount(ctx.db, { provider: 'mqtt', config: {} })
    ).id;
    deviceId = (await insertDevice(ctx.db, { provider_account_id: accountId }))
      .id;

    const controller: DeviceController & FirmwareUpdatable = {
      deviceId,
      connect: async () => {},
      disconnect: async () => {},
      getStatus: () => 'online',
      firmwareReport: () => report,
      noticeReading: () => null,
      announceFirmware: async () => {},
    };
    const manager: AccountManager = {
      accountId,
      initialize: async () => {},
      shutdown: async () => {},
      discoverDevices: async () => [],
      instantiateDeviceController: () => controller,
    };

    const plainAccountId = (
      await insertProviderAccount(ctx.db, { provider: 'esphome', config: {} })
    ).id;
    plainDeviceId = (
      await insertDevice(ctx.db, {
        provider_account_id: plainAccountId,
        external_id: 'plain-box',
      })
    ).id;
    const plainManager: AccountManager = {
      ...manager,
      accountId: plainAccountId,
      instantiateDeviceController: () => ({
        deviceId: plainDeviceId,
        connect: async () => {},
        disconnect: async () => {},
        getStatus: () => 'online',
      }),
    };
    app = await createTestApp(ctx, {
      integrationManager: createTestIntegrationManager(ctx.db, {
        accountManagers: new Map([
          [accountId, manager],
          [plainAccountId, plainManager],
        ]),
      }),
    });
  });

  afterEach(async () => {
    await app.close();
    if (previousFolder === undefined) delete process.env.FIRMWARE_PATH;
    else process.env.FIRMWARE_PATH = previousFolder;
    await destroyTestDb(ctx);
  });

  const url = (id = deviceId) => `/api/devices/${id}/firmware`;

  const upload = (parts: Part[] | Buffer, id = deviceId) =>
    app.inject({
      method: 'POST',
      url: url(id),
      ...multipart(Buffer.isBuffer(parts) ? [{ content: parts }] : parts),
    });

  const uploaded = async (content: Buffer, filename?: string) => {
    const res = await upload([{ content, filename }]);
    assert.equal(res.statusCode, 200, res.body);
    return res.json<GetDeviceFirmwareResponseDTO>();
  };

  const listed = async () =>
    (
      await app.inject({ method: 'GET', url: url() })
    ).json<GetDeviceFirmwareResponseDTO>();

  const onDisk = () => readdir(folder).catch(() => []);

  const refusal = async (parts: Part[] | Buffer) => {
    const res = await upload(parts);
    assert.equal(res.statusCode, 400, res.body);
    assert.deepEqual(await onDisk(), []);
    assert.deepEqual((await listed()).files, []);
    return res.json<{ message: string }>().message;
  };

  const insertSend = (values: {
    id: string;
    file_id: number;
    state: 'waiting' | 'installed';
    sent_at: number;
    build?: string;
  }) =>
    ctx.db
      .insertInto('device_firmware_send')
      .values({
        build: '11111111',
        ...values,
        device_id: deviceId,
        code: `secret-${values.id}`,
        reason: null,
        finished_at: null,
      })
      .execute();

  it('stores an image and says what it is', async () => {
    const image = imageOf('11111111');
    const body = await uploaded(image, 'box.ota.bin');

    assert.equal(body.running, '00000000');
    assert.deepEqual(body.sends, []);
    const [file] = body.files;
    assert.deepEqual(
      { ...file, id: 0, uploadedAt: '' },
      {
        id: 0,
        build: '11111111',
        builtAt: '2026-12-22T14:24:05',
        size: image.length,
        fileName: 'box.ota.bin',
        uploadedAt: '',
        role: 'uploaded',
      },
    );
    const names = await onDisk();
    assert.equal(names.length, 1);
    const path = join(folder, names[0]);
    assert.deepEqual(await readFile(path), image);
    assert.equal((await stat(path)).mode & 0o777, 0o600);
    assert.deepEqual(await listed(), body);
  });

  it('stores builds that do not say when they were built', async () => {
    const undated = { date: '', time: '' };
    report = { project: 'litterbox-2', chip: 9, slot: SLOT, build: '11111111' };
    await uploaded(firmwareImage({ ...undated, build: '11111111' }));
    const body = await uploaded(
      firmwareImage({ ...undated, build: '22222222' }),
    );

    assert.deepEqual(
      body.files.map(({ build, builtAt }) => [build, builtAt]),
      [
        ['11111111', null],
        ['22222222', null],
      ],
    );
    assert.deepEqual(await listed(), body);
  });

  it('keeps the uploaded name out of the file system', async () => {
    const body = await uploaded(imageOf('11111111'), '../../e\u0007vil.bin');

    assert.equal(body.files[0].fileName, 'evil.bin');
    assert.ok(!(await onDisk()).some((name) => name.includes('vil')));
  });

  for (const [name, shown] of [
    ['true', 'true.bin'],
    ['[1]', '[1].bin'],
    ['2026-12-22T14:24:05', '2026-12-22T14:24:05.bin'],
  ]) {
    it(`keeps a file called ${name} as text`, async () => {
      const body = await uploaded(imageOf('11111111'), name);

      assert.equal(body.files[0].fileName, shown);
    });
  }

  it('marks the file the box is running', async () => {
    report = { project: 'litterbox-2', chip: 9, slot: SLOT, build: '11111111' };
    const body = await uploaded(imageOf('11111111'));

    assert.equal(body.files[0].role, 'running');
  });

  it('stores the same image once', async () => {
    const first = await uploaded(imageOf('11111111'));
    const second = await uploaded(imageOf('11111111'));

    assert.deepEqual(
      second.files.map((file) => file.id),
      [first.files[0].id],
    );
    assert.equal((await onDisk()).length, 1);
  });

  it('keeps both of two different images that name one build', async () => {
    report = { project: 'litterbox-2', chip: 9, slot: SLOT, build: '11111111' };
    await uploaded(imageOf('11111111'));
    const body = await uploaded(
      firmwareImage({ build: '11111111', size: 2048 }),
    );

    assert.equal(body.files.length, 2);
    assert.equal((await onDisk()).length, 2);
  });

  it('refuses a file that is not an ESP32 image', async () => {
    assert.equal(
      await refusal(Buffer.alloc(1024, 1)),
      'This is not an ESP32 firmware image',
    );
  });

  it('refuses an image for another chip', async () => {
    assert.equal(
      await refusal(firmwareImage({ chip: 0 })),
      "This firmware is built for another chip than the box's",
    );
  });

  it('refuses an image of another project', async () => {
    assert.equal(
      await refusal(firmwareImage({ project: 'litterbox' })),
      'This firmware is for litterbox, not litterbox-2',
    );
  });

  it('refuses an image that would leave the box unable to update', async () => {
    assert.equal(
      await refusal(firmwareImage({ updates: false })),
      "This firmware is too old: with it, the box couldn't undo or collect updates",
    );
  });

  it("refuses a file bigger than the box's slot", async () => {
    assert.equal(
      await refusal(firmwareImage({ size: SLOT + 1 })),
      "This firmware is bigger than the box's slot (4096 bytes)",
    );
  });

  it('takes a file that fills the slot exactly', async () => {
    await uploaded(firmwareImage({ size: SLOT }));
  });

  it('refuses until the box has checked in', async () => {
    report = null;
    assert.equal(
      await refusal(imageOf('11111111')),
      "Box hasn't checked in yet",
    );
  });

  for (const [what, lacking] of [
    ['project', { project: '' }],
    ['chip', { chip: null }],
    ['slot', { slot: null }],
  ] as const) {
    it(`refuses while the check-in names no ${what}`, async () => {
      assert.ok(report);
      report = { ...report, ...lacking };
      assert.equal(
        await refusal(imageOf('11111111')),
        "Box hasn't checked in yet",
      );
    });
  }

  it('refuses an empty file', async () => {
    assert.equal(await refusal(Buffer.alloc(0)), 'The file is empty');
  });

  it('refuses an upload with no file', async () => {
    assert.equal(await refusal([]), 'Missing file');
  });

  it('refuses a second file', async () => {
    const content = imageOf('11111111');
    assert.equal(
      await refusal([{ content }, { content }]),
      'Upload one firmware file and nothing else',
    );
  });

  // Over a real socket, where a body left unread keeps the connection busy.
  it('reads off the rest of a refused upload', { timeout: 8000 }, async () => {
    const base = await app.listen({ port: 0, host: '127.0.0.1' });
    const form = new FormData();
    for (let i = 0; i < 2; i += 1) {
      form.append('file', new Blob([Buffer.alloc(20_000_000)]), 'a.bin');
    }
    const res = await fetch(base + url(), { method: 'POST', body: form });
    await res.text();
    assert.equal(res.status, 400);

    // Closing waits for every connection that is still busy.
    let closed = false;
    const closing = app.close().then(() => {
      closed = true;
    });
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      closing,
      new Promise((resolve) => {
        timer = setTimeout(resolve, 3000);
      }),
    ]);
    clearTimeout(timer);
    app.server.closeAllConnections();
    assert.equal(closed, true);
  });

  it('refuses a body that is not multipart', async () => {
    const res = await app.inject({
      method: 'POST',
      url: url(),
      payload: { file: 'x' },
    });

    assert.equal(res.statusCode, 400);
    assert.equal(
      res.json<{ message: string }>().message,
      'Expected multipart/form-data',
    );
  });

  it('refuses a device that takes no firmware', async () => {
    const res = await upload(imageOf('11111111'), plainDeviceId);

    assert.equal(res.statusCode, 400);
    assert.equal(
      res.json<{ message: string }>().message,
      `Device ${plainDeviceId} does not take firmware`,
    );
  });

  it('answers 404 for a device that does not exist', async () => {
    const [read, write] = await Promise.all([
      app.inject({ method: 'GET', url: url(999) }),
      upload(imageOf('11111111'), 999),
    ]);

    assert.equal(read.statusCode, 404);
    assert.equal(write.statusCode, 404);
  });

  describe('of the files it was given', () => {
    const shown = async () =>
      (await listed()).files.map(({ build, role }) => [build, role]);

    const install = async (build: string) => {
      const { files } = await uploaded(imageOf(build));
      const id = files.find((file) => file.build === build)?.id ?? 0;
      await delay(2);
      await insertSend({
        id: randomUUID(),
        file_id: id,
        build,
        state: 'installed',
        sent_at: Date.now(),
      });
      await delay(2);
      report = { project: 'litterbox-2', chip: 9, slot: SLOT, build };
    };

    it('keeps the running one and the one before it', async () => {
      await install('11111111');
      await install('22222222');
      await install('33333333');

      assert.deepEqual(await shown(), [
        ['33333333', 'running'],
        ['22222222', 'previous'],
      ]);
    });

    it('keeps one from further back that is uploaded again', async () => {
      await install('11111111');
      await install('22222222');
      await install('33333333');
      await uploaded(imageOf('11111111'));

      assert.deepEqual(await shown(), [
        ['33333333', 'running'],
        ['22222222', 'previous'],
        ['11111111', 'uploaded'],
      ]);
    });

    it('also keeps the newest that was never installed', async () => {
      await install('11111111');
      await install('22222222');
      await uploaded(imageOf('33333333'));
      await uploaded(imageOf('44444444'));

      assert.deepEqual(await shown(), [
        ['22222222', 'running'],
        ['11111111', 'previous'],
        ['44444444', 'uploaded'],
      ]);
      assert.equal((await onDisk()).length, 3);
    });

    it('drops no new upload when the running one is uploaded again', async () => {
      await install('11111111');
      await uploaded(imageOf('22222222'));
      await uploaded(imageOf('11111111'));

      assert.deepEqual(await shown(), [
        ['11111111', 'running'],
        ['22222222', 'uploaded'],
      ]);
    });

    it('swaps the two when the box goes back to the one before', async () => {
      await install('11111111');
      await install('22222222');
      const { files } = await listed();
      await insertSend({
        id: 'aaaaaaaa',
        file_id: files[1].id,
        state: 'installed',
        sent_at: 3000,
      });
      report = {
        project: 'litterbox-2',
        chip: 9,
        slot: SLOT,
        build: '11111111',
      };

      assert.deepEqual(await shown(), [
        ['11111111', 'running'],
        ['22222222', 'previous'],
      ]);
    });

    it('keeps an older one the box still has to collect', async () => {
      const waiting = (await uploaded(imageOf('11111111'))).files[0].id;
      await insertSend({
        id: 'aaaaaaaa',
        file_id: waiting,
        state: 'waiting',
        sent_at: 1000,
      });
      await uploaded(imageOf('22222222'));
      await uploaded(imageOf('33333333'));

      assert.deepEqual(await shown(), [
        ['33333333', 'uploaded'],
        ['11111111', 'uploaded'],
      ]);
    });
  });

  it('keeps the history of a pruned file, newest first, without its code', async () => {
    const first = (await uploaded(imageOf('11111111'))).files[0].id;
    await insertSend({
      id: 'aaaaaaaa',
      file_id: first,
      state: 'installed',
      sent_at: 1000,
    });
    await insertSend({
      id: 'bbbbbbbb',
      file_id: first,
      state: 'installed',
      sent_at: 2000,
    });
    for (const build of ['22222222', '33333333', '44444444']) {
      await uploaded(imageOf(build));
    }

    const res = await app.inject({ method: 'GET', url: url() });

    assert.ok(!res.body.includes('secret-'));
    assert.deepEqual(res.json<GetDeviceFirmwareResponseDTO>().sends[0], {
      id: 'bbbbbbbb',
      build: '11111111',
      state: 'installed',
      reason: null,
      sentAt: new Date(2000).toISOString(),
      finishedAt: null,
      unseen: false,
    });
    assert.equal(res.json<GetDeviceFirmwareResponseDTO>().sends.length, 2);
  });

  it('leaves no row and names no path when the file cannot be written', async () => {
    // A file where the folder should be.
    await writeFile(folder, '');

    const res = await upload(imageOf('11111111'));

    assert.equal(res.statusCode, 500);
    assert.ok(!res.body.includes(ctx.tmpDir), res.body);
    assert.deepEqual((await listed()).files, []);
  });

  it('leaves no file when the row cannot be written', async () => {
    await mkdir(folder, { recursive: true });
    await ctx.db.schema.dropTable('device_firmware_send').execute();
    await ctx.db.schema.dropTable('device_firmware_file').execute();

    const res = await upload(imageOf('11111111'));

    assert.equal(res.statusCode, 500);
    assert.deepEqual(await onDisk(), []);
  });

  it('says only the kind of a storage error in the log', async () => {
    await writeFile(folder, '');
    const logged: string[] = [];
    const { integrationManager } = app;
    await app.close();
    app = await createTestApp(ctx, {
      integrationManager,
      logger: { stream: { write: (line) => logged.push(line) } },
    });

    await upload(imageOf('11111111'));

    const log = logged.join('');
    assert.match(log, /could not be stored: Error EEXIST/);
    assert.ok(!log.includes(ctx.tmpDir), log);
  });

  it('stores two uploads sent at once', async () => {
    const builds = ['11111111', '22222222'];
    report = { project: 'litterbox-2', chip: 9, slot: SLOT, build: '11111111' };
    await Promise.all(builds.map((build) => uploaded(imageOf(build))));

    const { files } = await listed();
    assert.deepEqual(files.map((file) => file.build).sort(), builds);
    for (const { id, build } of files) {
      assert.deepEqual(
        await readFile(join(folder, `${id}.bin`)),
        imageOf(build),
      );
    }
    assert.equal((await onDisk()).length, 2);
  });

  it('stores one image sent twice at once only once', async () => {
    await Promise.all([
      uploaded(imageOf('11111111')),
      uploaded(imageOf('11111111')),
    ]);

    assert.equal((await listed()).files.length, 1);
    assert.equal((await onDisk()).length, 1);
  });

  describe('at start-up', () => {
    const logger = { warn: () => {} };

    it('clears what a crash left behind and nothing else', async () => {
      const { files } = await uploaded(imageOf('11111111'));
      const kept = [`${files[0].id}.bin`, 'notes.txt'];
      for (const name of [
        '999.bin',
        '0b6f3f9e-2f0c-4c39-9f0e-0a4b7f6f1a11.tmp',
        'notes.txt',
      ]) {
        await writeFile(join(folder, name), 'left');
      }

      await clearStrayFirmware(ctx.db, logger);

      assert.deepEqual((await onDisk()).sort(), kept.sort());
    });

    it('does nothing without a folder', async () => {
      await clearStrayFirmware(ctx.db, logger);

      assert.deepEqual(await onDisk(), []);
    });

    it('leaves an upload under way alone', async (t) => {
      // Clears the folder while the upload's temporary file is there.
      const write = fs.writeFile;
      const { mock } = t.mock.method(
        fs,
        'writeFile',
        async (...args: Parameters<typeof fs.writeFile>) => {
          await write(...args);
          await clearStrayFirmware(ctx.db, logger);
        },
      );
      syncBuiltinESMExports();
      try {
        await uploaded(imageOf('11111111'));
      } finally {
        mock.restore();
        syncBuiltinESMExports();
      }

      assert.equal(mock.callCount(), 1);
      assert.equal((await onDisk()).length, 1);
    });
  });

  it('forgets files and history with the device', async () => {
    const id = (await uploaded(imageOf('11111111'))).files[0].id;
    await insertSend({
      id: 'aaaaaaaa',
      file_id: id,
      state: 'installed',
      sent_at: 1000,
    });

    await ctx.db.deleteFrom('device').where('id', '=', deviceId).execute();

    const [files, sends] = await Promise.all([
      ctx.db.selectFrom('device_firmware_file').selectAll().execute(),
      ctx.db.selectFrom('device_firmware_send').selectAll().execute(),
    ]);
    assert.deepEqual([files, sends], [[], []]);
  });
});
