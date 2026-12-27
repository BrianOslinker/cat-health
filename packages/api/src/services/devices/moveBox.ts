import { readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { Type, type Static } from '@fastify/type-provider-typebox';
import type { Kysely } from 'kysely';
import { boxKind, isValidMqttNode, parseWithSchema } from 'shared';

import type { Database } from '../../database/index.ts';
import type { Device } from '../../database/types/DeviceTable.ts';
import { errorCode } from '../../helpers/errorCode.ts';
import { getAppSetting } from '../settings/appSettings.ts';

/** Why a box stays where it is. Nothing has been changed. */
export class MoveRefused extends Error {}

/** Two missed beats of the app's heartbeat, which comes every 5 minutes. */
const APP_RUNS_MS = 10 * 60_000;

const DirectConfigSchema = Type.Object({
  nodeName: Type.String(),
  litterFullKg: Type.Optional(Type.Number()),
});

/** What is set in the app and not part of a connection: it goes along both ways. */
function appSettingsIn(config: Device['config']) {
  return {
    wasteThresholdG: config?.wasteThresholdG,
    visit_annotation_enabled: config?.visit_annotation_enabled,
  };
}

/** The connection a box had. Holds its encryption key: never print it. */
const SavedConnectionSchema = Type.Object({
  deviceId: Type.Number(),
  provider_account_id: Type.Number(),
  external_id: Type.String(),
  config: Type.Record(Type.String(), Type.Unknown()),
});
type SavedConnection = Static<typeof SavedConnectionSchema>;

interface MoveOptions {
  deviceId: number;
  /** Says the app is off although its last heartbeat is recent. */
  isAppStopped?: boolean;
}

/** Two controllers of one box would record each visit twice. */
async function refuseWhileAppRuns(
  db: Kysely<Database>,
  isAppStopped = false,
): Promise<void> {
  if (isAppStopped) return;
  const last = await getAppSetting(db, 'app_alive_at');
  if (last !== null && Date.now() - Number(last) < APP_RUNS_MS) {
    throw new MoveRefused(
      'The app was running less than 10 minutes ago. Stop the app first, then add --app-is-stopped.',
    );
  }
}

async function findBox(db: Kysely<Database>, deviceId: number) {
  const box = await db
    .selectFrom('device')
    .innerJoin(
      'provider_account',
      'provider_account.id',
      'device.provider_account_id',
    )
    .selectAll('device')
    .select('provider_account.provider')
    .where('device.id', '=', deviceId)
    .executeTakeFirst();
  if (!box) throw new MoveRefused(`There is no device ${deviceId}.`);
  if (box.type !== 'litterbox') {
    throw new MoveRefused(`Device ${deviceId} is not a litter box.`);
  }
  return { box, kind: boxKind(box) };
}

async function findMqttAccount(db: Kysely<Database>): Promise<number> {
  const accounts = await db
    .selectFrom('provider_account')
    .select('id')
    .where('provider', '=', 'mqtt')
    .where('enabled', '=', 1)
    .execute();
  const [account] = accounts;
  if (!account || accounts.length > 1) {
    throw new MoveRefused(
      `There are ${accounts.length} MQTT accounts switched on. There has to be exactly one.`,
    );
  }
  return account.id;
}

async function connect(
  db: Kysely<Database>,
  id: number,
  connection: Pick<Device, 'provider_account_id' | 'external_id' | 'config'>,
): Promise<void> {
  await db
    .updateTable('device')
    .set({ ...connection, updated_at: Date.now() })
    .where('id', '=', id)
    .executeTakeFirstOrThrow();
}

/** Has the app reach a directly connected box over MQTT, in place, so that all its history stays with it. */
export async function moveToMqtt(
  db: Kysely<Database>,
  {
    deviceId,
    saveTo,
    isAppStopped,
  }: MoveOptions & {
    saveTo: string;
  },
): Promise<void> {
  await refuseWhileAppRuns(db, isAppStopped);
  const { box, kind } = await findBox(db, deviceId);
  if (kind !== 'direct') {
    throw new MoveRefused('The box is not connected directly.');
  }
  const direct = parseWithSchema(DirectConfigSchema, box.config);
  if (!direct || !isValidMqttNode(direct.nodeName)) {
    throw new MoveRefused(
      'The app does not know the name the box uses on MQTT. It learns that when it connects to the box.',
    );
  }
  if (direct.litterFullKg !== undefined) {
    throw new MoveRefused(
      'A full litter weight is set for this box in the app, and it would be lost. Over MQTT the box itself holds it: set it there and clear it here first.',
    );
  }
  const node = direct.nodeName;
  const accountId = await findMqttAccount(db);
  const others = await db
    .selectFrom('device')
    .select(['external_id', 'config'])
    .where('provider_account_id', '=', accountId)
    .execute();
  if (
    others.some(
      ({ external_id, config }) =>
        external_id === node || config?.node === node,
    )
  ) {
    throw new MoveRefused(
      `"${node}" is already there as a device of its own on MQTT.`,
    );
  }

  const saved: SavedConnection = {
    deviceId,
    provider_account_id: box.provider_account_id,
    external_id: box.external_id,
    config: box.config ?? {},
  };
  try {
    await writeFile(saveTo, JSON.stringify(saved), { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (errorCode(error) !== 'EEXIST') {
      // Half a file would look like the way back at the next try.
      await rm(saveTo, { force: true });
      throw error;
    }
    throw new MoveRefused(
      `A connection is saved already in ${saveTo}. Look at why before removing it: it is the only way back.`,
    );
  }
  try {
    await connect(db, deviceId, {
      provider_account_id: accountId,
      external_id: node,
      config: {
        node,
        power: 'mains',
        ...appSettingsIn(box.config),
      },
    });
  } catch (error) {
    await unlink(saveTo);
    throw error;
  }
}

async function readSaved(path: string): Promise<SavedConnection> {
  let content: unknown;
  try {
    content = JSON.parse(await readFile(path, 'utf8'));
  } catch {
    // Not passed on: a parse error quotes the file, and the file holds a key.
    content = null;
  }
  const saved = parseWithSchema(SavedConnectionSchema, content);
  if (!saved) {
    throw new MoveRefused(`There is no usable saved connection in ${path}.`);
  }
  return saved;
}

/**
 * Undoes `moveToMqtt`, but for what was changed in the app since. The box is
 * back even when the saved connection, with its key, could not be deleted.
 */
export async function moveBack(
  db: Kysely<Database>,
  {
    deviceId,
    savedIn,
    isAppStopped,
  }: MoveOptions & {
    savedIn: string;
  },
): Promise<{ isKeyLeft: boolean }> {
  await refuseWhileAppRuns(db, isAppStopped);
  const { box, kind } = await findBox(db, deviceId);
  if (kind !== 'connected') {
    throw new MoveRefused(
      'The box is not on MQTT as one that stays connected.',
    );
  }
  const saved = await readSaved(savedIn);
  if (saved.deviceId !== deviceId) {
    throw new MoveRefused(
      `The connection in ${savedIn} belongs to another device.`,
    );
  }
  const waiting = await db
    .selectFrom('box_order')
    .select('kind')
    .where('device_id', '=', deviceId)
    .where('state', '=', 'waiting')
    .executeTakeFirst();
  if (waiting) {
    throw new MoveRefused('Cancel the waiting change in the app first.');
  }
  const account = await db
    .selectFrom('provider_account')
    .select('id')
    .where('id', '=', saved.provider_account_id)
    .where('provider', '=', 'esphome')
    .executeTakeFirst();
  if (!account) {
    throw new MoveRefused(
      'The account the box was connected with is no longer there.',
    );
  }
  const rival = await db
    .selectFrom('device')
    .select('id')
    .where('provider_account_id', '=', account.id)
    .where('external_id', '=', saved.external_id)
    .executeTakeFirst();
  if (rival) {
    throw new MoveRefused(
      `The box was added again in the meantime, as device ${rival.id}.`,
    );
  }

  await connect(db, deviceId, {
    provider_account_id: account.id,
    external_id: saved.external_id,
    // A setting removed since comes back undefined, which the stored JSON leaves out.
    config: {
      ...saved.config,
      ...appSettingsIn(box.config),
    },
  });
  return {
    isKeyLeft: await unlink(savedIn).then(
      () => false,
      () => true,
    ),
  };
}
