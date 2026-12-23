import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { addDays, startOfDay, subDays } from 'date-fns';
import type { FastifyInstance } from 'fastify';
import type {
  FountainSummaryResponseDTO,
  LitterSummaryResponseDTO,
} from 'shared';

import { parseStoredEventData } from '../../src/database/types/storedEventData.ts';
import { recordAppAlive } from '../../src/services/analytics/appUptime.ts';
import {
  insertDevice,
  insertLitterboxEvent,
  insertPet,
  insertProviderAccount,
} from '../helpers/fixtures.ts';
import {
  createTestApp,
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;

function litterboxData(data: unknown) {
  const parsed = parseStoredEventData(data);
  assert.ok(parsed?.type === 'litterbox_use');
  return parsed;
}

/** Noon, `days` ago, so the visit sits inside its day in any season. */
function noon(days: number): Date {
  const at = startOfDay(subDays(new Date(), days));
  at.setHours(12);
  return at;
}

describe('pet litter summary', () => {
  let ctx: TestDbContext;
  let app: FastifyInstance;
  let petId: number;
  let accountId: number;

  beforeEach(async () => {
    ctx = await createTestDb();
    app = await createTestApp(ctx);
    petId = (await insertPet(ctx.db, { name: 'Luna' })).id;
    accountId = (await insertProviderAccount(ctx.db, {})).id;
  });

  afterEach(async () => {
    await app.close();
    await destroyTestDb(ctx);
  });

  async function addBox(name: string, daysAgo: number, status = 'online') {
    const box = await insertDevice(ctx.db, {
      provider_account_id: accountId,
      external_id: name,
      name,
    });
    await ctx.db
      .updateTable('device')
      .set({
        created_at: noon(daysAgo).getTime(),
        status: status === 'online' ? 'online' : 'offline',
      })
      .where('id', '=', box.id)
      .execute();
    return box.id;
  }

  async function summary(id = petId): Promise<LitterSummaryResponseDTO> {
    const res = await app.inject({
      method: 'GET',
      url: `/api/pets/${id}/litter-summary`,
      query: { timezone: ZONE },
    });
    assert.equal(res.statusCode, 200, res.body);
    return res.json<LitterSummaryResponseDTO>();
  }

  it('adds up the visits to every box', async () => {
    const first = await addBox('First', 40);
    const second = await addBox('Second', 30);
    for (const device_id of [first, second]) {
      await insertLitterboxEvent(ctx.db, {
        pet_id: petId,
        device_id,
        timestamp: noon(1),
      });
    }
    const { days } = await summary();
    assert.equal(days.length, 14);
    assert.equal(days[12].pees, 2);
  });

  it('starts counting again the day after a second box is added', async () => {
    await addBox('First', 40);
    await addBox('Second', 5);
    const { good_days, box_added_on, days } = await summary();
    assert.equal(good_days, 4);
    assert.equal(days.find((day) => day.date === box_added_on)?.tracked, false);
  });

  it('dates the first comparison by the good days still to come', async () => {
    await addBox('Only', 5);
    const { verdict, first_estimate_on, days } = await summary();
    assert.equal(verdict, 'learning');
    const due = addDays(new Date(`${days[13].date}T12:00:00`), 10);
    assert.equal(
      new Date(`${first_estimate_on}T12:00:00`).getTime(),
      due.getTime(),
    );
  });

  it('counts a pee and poop together as both, without an amount', async () => {
    await addBox('Only', 40);
    await insertLitterboxEvent(ctx.db, {
      pet_id: petId,
      elimination_type: 'both',
      elimination_weight: 90,
      timestamp: noon(1),
    });
    const { pees, totals } = await summary();
    assert.equal(pees[0].ml, null);
    assert.equal(totals.pees, 1);
    assert.equal(totals.poops, 1);
    assert.equal(totals.typical_ml, null);
  });

  it('turns the weight of a pee into millilitres', async () => {
    await addBox('Only', 40);
    await insertLitterboxEvent(ctx.db, {
      pet_id: petId,
      elimination_weight: 63,
      timestamp: noon(1),
    });
    assert.equal((await summary()).totals.typical_ml, 60);
  });

  it('tells apart a pee that left next to nothing', async () => {
    await addBox('Only', 40);
    const real = await insertLitterboxEvent(ctx.db, {
      pet_id: petId,
      timestamp: noon(2),
    });
    const small = await insertLitterboxEvent(ctx.db, {
      pet_id: petId,
      elimination_weight: 0,
      timestamp: noon(1),
    });
    await ctx.db
      .updateTable('event')
      .set({ data: { ...litterboxData(small.data), straining: true } })
      .where('id', '=', small.id)
      .execute();
    const { days, last_pee, small_pees } = await summary();
    assert.equal(days[12].pees, 0);
    assert.equal(last_pee, real.timestamp.toISOString());
    assert.deepEqual(small_pees, [small.timestamp.toISOString()]);
  });

  it('says how long it has been once that is long', async () => {
    await addBox('Only', 40, 'offline');
    await insertLitterboxEvent(ctx.db, { pet_id: petId, timestamp: noon(4) });
    const { long_pee_gap } = await summary();
    assert.ok(long_pee_gap?.hours && long_pee_gap.hours > 72);
  });

  it('says so when no pee was ever recorded', async () => {
    await addBox('Only', 10);
    assert.deepEqual((await summary()).long_pee_gap, { hours: null });
  });

  it('gives a new house time before it says none was recorded', async () => {
    await addBox('Only', 1);
    assert.equal((await summary()).long_pee_gap, null);
  });

  it('does not take a day the app was off for a day with no pee', async () => {
    await addBox('Only', 40);
    await recordAppAlive(ctx.db, startOfDay(noon(3)));
    await recordAppAlive(ctx.db, startOfDay(noon(2)));
    const { days } = await summary();
    assert.deepEqual(
      days.slice(9, 13).map((day) => day.tracked),
      [true, false, true, true],
    );
  });

  it('leaves today out of the totals', async () => {
    await addBox('Only', 40);
    await insertLitterboxEvent(ctx.db, {
      pet_id: petId,
      timestamp: new Date(),
    });
    const { days, totals } = await summary();
    assert.equal(days[13].pees, 1);
    assert.equal(totals.pees, 0);
  });

  it('says today is incomplete while a box is offline', async () => {
    await addBox('First', 40);
    await addBox('Second', 30, 'offline');
    const { today_incomplete, boxes } = await summary();
    assert.equal(today_incomplete, true);
    assert.deepEqual(
      boxes.map((box) => box.working),
      [true, false],
    );
  });

  it('lists a visit no cat was matched to, and counts it for none', async () => {
    const device_id = await addBox('Only', 40);
    const visit = await insertLitterboxEvent(ctx.db, {
      pet_id: null,
      device_id,
      timestamp: noon(1),
    });
    const { unassigned, totals } = await summary();
    assert.equal(unassigned[0].event_id, visit.id);
    assert.equal(unassigned[0].device_name, 'Only');
    assert.equal(totals.pees, 0);
  });

  it('does not list a visit that left nothing', async () => {
    await insertLitterboxEvent(ctx.db, {
      pet_id: null,
      elimination_type: 'no_elimination',
      timestamp: noon(1),
    });
    assert.deepEqual((await summary()).unassigned, []);
  });

  it('answers with no boxes at all', async () => {
    const { verdict, boxes, first_estimate_on } = await summary();
    assert.equal(verdict, 'learning');
    assert.deepEqual(boxes, []);
    assert.equal(first_estimate_on, null);
  });

  it('answers 404 for a cat that does not exist', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/pets/999999/litter-summary',
    });
    assert.equal(res.statusCode, 404);
  });

  it('keeps the last total the fountain sent for a day', async () => {
    const { days } = await summary();
    const url = `/api/fountain/days/${days[12].date}`;
    for (const ml of [40, 81.4]) {
      const res = await app.inject({ method: 'PUT', url, payload: { ml } });
      assert.equal(res.statusCode, 204, res.body);
    }
    const res = await app.inject({
      method: 'GET',
      url: '/api/fountain',
      query: { timezone: ZONE },
    });
    const { yesterday_ml } = res.json<FountainSummaryResponseDTO>();
    assert.equal(yesterday_ml, 81);
  });

  it('refuses a fountain total that is not a real day', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: '/api/fountain/days/yesterday',
      payload: { ml: 80 },
    });
    assert.equal(res.statusCode, 400);
  });
});
