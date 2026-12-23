import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';

import {
  loadAppOffIntervals,
  recordAppAlive,
} from '../../src/services/analytics/appUptime.ts';
import {
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

const JUNE = {
  start: new Date('2026-06-01T00:00:00Z'),
  end: new Date('2026-07-01T00:00:00Z'),
};

describe('app uptime', () => {
  let ctx: TestDbContext;

  beforeEach(async () => {
    ctx = await createTestDb();
  });

  afterEach(async () => {
    await destroyTestDb(ctx);
  });

  async function beatsAt(...times: string[]) {
    for (const time of times) await recordAppAlive(ctx.db, new Date(time));
  }

  it('has nothing to say of the time before it first ran', async () => {
    await beatsAt('2026-06-10T00:00:00Z');
    assert.deepEqual(await loadAppOffIntervals(ctx.db, JUNE), []);
  });

  it('does not take a quick restart for time off', async () => {
    await beatsAt('2026-06-10T00:00:00Z', '2026-06-10T00:09:00Z');
    assert.deepEqual(await loadAppOffIntervals(ctx.db, JUNE), []);
  });

  it('remembers the time between running and running again', async () => {
    await beatsAt(
      '2026-06-10T00:00:00Z',
      '2026-06-12T00:00:00Z',
      '2026-06-12T00:05:00Z',
    );
    assert.deepEqual(await loadAppOffIntervals(ctx.db, JUNE), [
      {
        start: new Date('2026-06-10T00:00:00Z'),
        end: new Date('2026-06-12T00:00:00Z'),
      },
    ]);
  });

  it('keeps the moment to the millisecond', async () => {
    await beatsAt('2026-06-10T00:00:00.123Z', '2026-06-12T00:00:00.456Z');
    assert.deepEqual(await loadAppOffIntervals(ctx.db, JUNE), [
      {
        start: new Date('2026-06-10T00:00:00.123Z'),
        end: new Date('2026-06-12T00:00:00.456Z'),
      },
    ]);
  });

  it('leaves out time off outside the range', async () => {
    await beatsAt('2026-05-10T00:00:00Z', '2026-05-12T00:00:00Z');
    assert.deepEqual(await loadAppOffIntervals(ctx.db, JUNE), []);
  });

  it('remembers time off for years, as the counts it explains are kept', async () => {
    await beatsAt(
      '2024-01-01T00:00:00Z',
      '2024-01-02T00:00:00Z',
      '2026-06-10T00:00:00Z',
      '2026-06-11T00:00:00Z',
    );
    const kept = await loadAppOffIntervals(ctx.db, {
      start: new Date('2024-01-01T00:00:00Z'),
      end: JUNE.end,
    });
    assert.equal(kept.length, 3);
  });
});
