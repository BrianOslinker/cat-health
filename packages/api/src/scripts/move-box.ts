import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { createDb, getDbPath } from '../database/index.ts';
import {
  moveBack,
  MoveRefused,
  moveToMqtt,
} from '../services/devices/moveBox.ts';

const USAGE = `Usage: npm run move-box -w api -- --device <id> --to mqtt|direct [--app-is-stopped]
Stop the app first. Back up the database with: npm run backup-db -w api`;

const { values } = parseArgs({
  options: {
    device: { type: 'string' },
    to: { type: 'string' },
    'app-is-stopped': { type: 'boolean', default: false },
  },
});
const deviceId = Number(values.device);
const { to } = values;
if (!Number.isInteger(deviceId) || (to !== 'mqtt' && to !== 'direct')) {
  console.error(USAGE);
  process.exit(1);
}

const dbPath = getDbPath();
if (!existsSync(dbPath)) {
  console.error(`There is no database at ${dbPath}.`);
  process.exit(1);
}
const file = resolve(dirname(dbPath), `moved-box-${deviceId}.json`);
const isAppStopped = values['app-is-stopped'];
const db = createDb(dbPath);
const readBox = () =>
  db
    .selectFrom('device')
    .select(['name', 'external_id'])
    .where('id', '=', deviceId)
    .executeTakeFirst();

try {
  const before = await readBox();
  let isKeyLeft = false;
  if (to === 'mqtt') {
    await moveToMqtt(db, { deviceId, saveTo: file, isAppStopped });
  } else {
    ({ isKeyLeft } = await moveBack(db, {
      deviceId,
      savedIn: file,
      isAppStopped,
    }));
  }
  const after = await readBox();
  console.log(
    `${after?.name}: ${before?.external_id} -> ${after?.external_id}`,
  );
  if (to === 'mqtt') {
    console.log(`The old connection is in ${file}. It holds the box's key.`);
  }
  if (isKeyLeft) {
    console.log(`Delete ${file} by hand: it holds the box's key.`);
  }
} catch (error) {
  if (!(error instanceof MoveRefused)) throw error;
  console.error(`Not moved. ${error.message}`);
  process.exitCode = 1;
} finally {
  await db.destroy();
}
