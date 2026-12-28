import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const SCRIPT = fileURLToPath(
  new URL('../../src/scripts/restore-database.ts', import.meta.url),
);

describe('restoring a backup', () => {
  let dir: string;

  before(async () => {
    dir = await mkdtemp(join(tmpdir(), 'cat-health-restore-'));
  });

  after(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('removes what a killed process left beside the old database', async () => {
    const dbPath = join(dir, 'database.sqlite');
    const backup = join(dir, 'backup.sqlite');
    const leftovers = ['-journal', '-wal', '-shm'].map((end) => dbPath + end);
    await writeFile(dbPath, 'old');
    await writeFile(backup, 'saved');
    for (const file of leftovers) await writeFile(file, 'stale');

    await promisify(execFile)(
      process.execPath,
      ['--experimental-strip-types', SCRIPT, backup],
      { env: { ...process.env, SQLITE_PATH: dbPath } },
    );

    assert.equal(await readFile(dbPath, 'utf8'), 'saved');
    assert.deepEqual(leftovers.filter(existsSync), []);
  });
});
