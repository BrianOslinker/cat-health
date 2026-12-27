import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { chmod, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { DEFAULT_LITTERBOX_BOX_RULES } from 'shared';

import type { Device } from '../../src/database/types/DeviceTable.ts';
import { recordAppAlive } from '../../src/services/analytics/appUptime.ts';
import { saveLitterboxRules } from '../../src/services/litterbox/litterboxRules.ts';
import {
  moveBack,
  MoveRefused,
  moveToMqtt,
} from '../../src/services/devices/moveBox.ts';
import {
  insertDevice,
  insertLitterboxEvent,
  insertPet,
  insertProviderAccount,
} from '../helpers/fixtures.ts';
import {
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

const DIRECT = {
  host: '192.168.1.50',
  port: 6053,
  encryptionKey: 'not-a-real-key',
  nodeName: 'litterbox',
  wasteThresholdG: 240,
  visit_annotation_enabled: true,
};

describe('moving a litter box between its two connections', () => {
  let ctx: TestDbContext;
  let direct: number;
  let mqtt: number;
  let deviceId: number;
  let file: string;

  const withoutUpdate = (device: Device) => ({ ...device, updated_at: 0 });
  const row = () =>
    ctx.db
      .selectFrom('device')
      .selectAll()
      .where('id', '=', deviceId)
      .executeTakeFirstOrThrow();
  const change = (values: object) =>
    ctx.db
      .updateTable('device')
      .set(values)
      .where('id', '=', deviceId)
      .execute();
  const toMqtt = () => moveToMqtt(ctx.db, { deviceId, saveTo: file });
  const back = () => moveBack(ctx.db, { deviceId, savedIn: file });
  /** Every row of every table but the device's own. */
  const everythingElse = async () => {
    const tables = await ctx.db.introspection.getTables();
    const all: Record<string, unknown> = {};
    for (const { name } of tables) {
      if (name === 'device') continue;
      all[name] = await ctx.db
        .selectFrom(name as 'event')
        .selectAll()
        .execute();
    }
    return all;
  };
  const isRefused = async (work: () => Promise<unknown>, why: RegExp) => {
    const before = await row();
    const hadFile = existsSync(file);
    await assert.rejects(work, (error) => {
      assert.ok(error instanceof MoveRefused, String(error));
      assert.match(error.message, why);
      return true;
    });
    assert.deepEqual(await row(), before);
    assert.equal(existsSync(file), hadFile);
  };

  beforeEach(async () => {
    ctx = await createTestDb();
    file = join(ctx.tmpDir, 'moved-box.json');
    direct = (await insertProviderAccount(ctx.db, { provider: 'esphome' })).id;
    mqtt = (await insertProviderAccount(ctx.db, { provider: 'mqtt' })).id;
    deviceId = (
      await insertDevice(ctx.db, {
        provider_account_id: direct,
        external_id: 'litterbox.local',
        name: 'Downstairs',
        config: DIRECT,
      })
    ).id;
    const { id: petId } = await insertPet(ctx.db);
    await insertLitterboxEvent(ctx.db, {
      pet_id: petId,
      device_id: deviceId,
      timestamp: new Date(),
    });
    await saveLitterboxRules(ctx.db, deviceId, {
      box: { ...DEFAULT_LITTERBOX_BOX_RULES, min_still_s: 5 },
      pets: [],
    });
  });
  afterEach(() => destroyTestDb(ctx));

  it('changes how the box is reached, and nothing else', async () => {
    const before = await row();
    const others = await everythingElse();
    await toMqtt();

    assert.deepEqual(withoutUpdate(await row()), {
      ...withoutUpdate(before),
      provider_account_id: mqtt,
      external_id: 'litterbox',
      config: {
        node: 'litterbox',
        power: 'mains',
        wasteThresholdG: 240,
        visit_annotation_enabled: true,
      },
    });
    assert.deepEqual(await everythingElse(), others);
  });

  it('keeps the old connection where only the app can read it', async () => {
    await toMqtt();
    assert.equal((await stat(file)).mode & 0o777, 0o600);
    assert.match(await readFile(file, 'utf8'), /not-a-real-key/);
  });

  it('comes back as it was, and leaves no key behind', async () => {
    const before = await row();
    await toMqtt();
    await back();
    assert.deepEqual(withoutUpdate(await row()), withoutUpdate(before));
    assert.equal(existsSync(file), false);
  });

  it('keeps what was changed since when it comes back', async () => {
    await toMqtt();
    await change({
      name: 'Hall',
      enabled: 0,
      last_seen: 1_798_000_000_000,
      config: {
        node: 'litterbox',
        power: 'mains',
        wasteThresholdG: 300,
        visit_annotation_enabled: false,
      },
    });
    await back();
    const { name, enabled, last_seen, config } = await row();
    assert.deepEqual(
      [name, enabled, last_seen, config],
      [
        'Hall',
        0,
        1_798_000_000_000,
        { ...DIRECT, wasteThresholdG: 300, visit_annotation_enabled: false },
      ],
    );

    await toMqtt();
    await change({ config: { node: 'litterbox', power: 'mains' } });
    await back();
    assert.equal((await row()).config?.wasteThresholdG, undefined);
  });

  describe('is refused', () => {
    it('for anything but a litter box', async () => {
      await change({ type: 'water_fountain' });
      await isRefused(toMqtt, /not a litter box/);
    });

    it('for a box that is not there', async () => {
      await isRefused(
        () => moveToMqtt(ctx.db, { deviceId: 99, saveTo: file }),
        /no device 99/,
      );
    });

    it('for a box that is on MQTT already, or never left', async () => {
      await isRefused(back, /not on MQTT/);
      await toMqtt();
      await isRefused(toMqtt, /not connected directly/);
    });

    it('before the box has told its name', async () => {
      await change({ config: { host: '192.168.1.50' } });
      await isRefused(toMqtt, /name/);
    });

    it('when a full weight would be lost', async () => {
      await change({ config: { ...DIRECT, litterFullKg: 4.4 } });
      await isRefused(toMqtt, /full litter weight/i);
    });

    it('without exactly one MQTT account in use', async () => {
      await insertProviderAccount(ctx.db, { provider: 'mqtt' });
      await isRefused(toMqtt, /2 MQTT accounts/);
      await ctx.db
        .updateTable('provider_account')
        .set({ enabled: 0 })
        .where('provider', '=', 'mqtt')
        .execute();
      await isRefused(toMqtt, /0 MQTT accounts/);
    });

    it('when the box is on MQTT as a device of its own', async () => {
      await insertDevice(ctx.db, {
        provider_account_id: mqtt,
        external_id: 'something else',
        config: { node: 'litterbox' },
      });
      await isRefused(toMqtt, /already/);
    });

    it('when an old connection is saved there already', async () => {
      await writeFile(file, '{}');
      await isRefused(toMqtt, /already/);
      assert.equal(await readFile(file, 'utf8'), '{}');
    });

    it('back without a usable saved connection', async () => {
      await toMqtt();
      const saved = await readFile(file, 'utf8');
      await writeFile(file, '{}');
      await isRefused(back, /saved connection/);
      await writeFile(
        file,
        saved.replace(`"deviceId":${deviceId}`, '"deviceId":98'),
      );
      await isRefused(back, /another device/);
    });

    it('back to an account that is gone, or beside the box added again', async () => {
      await toMqtt();
      const again = await insertDevice(ctx.db, {
        provider_account_id: direct,
        external_id: 'litterbox.local',
        config: DIRECT,
      });
      await isRefused(back, /added again/);
      await ctx.db.deleteFrom('device').where('id', '=', again.id).execute();
      await ctx.db
        .deleteFrom('provider_account')
        .where('id', '=', direct)
        .execute();
      await isRefused(back, /no longer there/);
    });

    it('back while a change still waits for the box', async () => {
      await toMqtt();
      await ctx.db
        .insertInto('box_order')
        .values({
          device_id: deviceId,
          kind: 'settings',
          order_id: '0a1b2c3d',
          payload: { deep_clean_days: 21 },
          state: 'waiting',
          asked_at: Date.now(),
          answered_at: null,
        })
        .execute();
      await isRefused(back, /Cancel the waiting change/);
    });

    it('while the app runs, unless told that it does not', async () => {
      await recordAppAlive(ctx.db, new Date());
      await isRefused(toMqtt, /Stop the app/);
      await moveToMqtt(ctx.db, {
        deviceId,
        saveTo: file,
        isAppStopped: true,
      });
      await isRefused(back, /Stop the app/);
      await moveBack(ctx.db, { deviceId, savedIn: file, isAppStopped: true });

      await recordAppAlive(ctx.db, new Date(Date.now() - 11 * 60_000));
      await toMqtt();
    });
  });

  it('says so when it is back but the key could not be deleted', async () => {
    const folder = join(ctx.tmpDir, 'locked');
    await mkdir(folder);
    const locked = join(folder, 'moved-box.json');
    await moveToMqtt(ctx.db, { deviceId, saveTo: locked });
    await chmod(folder, 0o500);
    try {
      const { isKeyLeft } = await moveBack(ctx.db, {
        deviceId,
        savedIn: locked,
      });
      assert.equal(isKeyLeft, true);
      assert.equal((await row()).provider_account_id, direct);
    } finally {
      await chmod(folder, 0o700);
    }
  });

  it('leaves no saved connection behind when the database fails', async () => {
    const failing = ctx.db.withPlugin({
      transformQuery: ({ node }) => {
        if (node.kind === 'UpdateQueryNode') throw new Error('disk full');
        return node;
      },
      transformResult: async ({ result }) => result,
    });
    await assert.rejects(
      () => moveToMqtt(failing, { deviceId, saveTo: file }),
      /disk full/,
    );
    assert.equal(existsSync(file), false);
  });
});
