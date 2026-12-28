import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { addDays, format, startOfDay, subDays, subHours } from 'date-fns';
import type { FastifyInstance } from 'fastify';
import type {
  FountainSummaryResponseDTO,
  LitterSummaryResponseDTO,
} from 'shared';

import { parseStoredEventData } from '../../src/database/types/storedEventData.ts';
import { attributionColumns } from '../../src/domain/eventAttribution.ts';
import { recordAppAlive } from '../../src/services/analytics/appUptime.ts';
import {
  insertDevice,
  insertLitterboxEvent,
  insertPet,
  insertProviderAccount,
  insertWeightMeasurementEvent,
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

const dateIn = (days: number) =>
  format(addDays(new Date(), days), 'yyyy-MM-dd');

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

  /** `noon` that many days ago, as the app notes it on the box's timeline. */
  async function switchBox(id: number, enabled: boolean, daysAgo: number) {
    await ctx.db
      .insertInto('event')
      .values({
        ...attributionColumns('device', null, null),
        device_id: id,
        parent_event_id: null,
        timestamp: noon(daysAgo),
        recorded_at: new Date(),
        data: { type: 'device_enablement', enabled, cause: 'device' },
        raw_data: null,
        human_reviewed: false,
      })
      .execute();
    if (enabled) {
      await ctx.db
        .insertInto('event')
        .values({
          ...attributionColumns('device', null, null),
          device_id: id,
          parent_event_id: null,
          timestamp: new Date(noon(daysAgo).getTime() + 1000),
          recorded_at: new Date(),
          data: { type: 'device_connectivity', state: 'online' },
          raw_data: null,
          human_reviewed: false,
        })
        .execute();
    }
    await ctx.db
      .updateTable('device')
      .set({ enabled: enabled ? 1 : 0 })
      .where('id', '=', id)
      .execute();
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
    const { good_days, boxes_changed_on, days } = await summary();
    assert.equal(good_days, 4);
    assert.equal(
      days.find((day) => day.date === boxes_changed_on)?.tracked,
      false,
    );
  });

  it('starts counting again when a box is switched off', async () => {
    await addBox('First', 40);
    const second = await addBox('Second', 30);
    await switchBox(second, false, 5);
    const { good_days, boxes_changed_on, days } = await summary();
    assert.equal(good_days, 4);
    assert.equal(boxes_changed_on, days[8].date);
  });

  it('starts counting again when a box is switched back on', async () => {
    const box = await addBox('Only', 40);
    await switchBox(box, false, 20);
    await switchBox(box, true, 5);
    assert.equal((await summary()).good_days, 4);
  });

  it('does not call a first box a change', async () => {
    await addBox('Only', 5);
    assert.equal((await summary()).boxes_changed_on, null);
  });

  it('is not started again by a change to another kind of device', async () => {
    await addBox('Only', 40);
    const feeder = await insertDevice(ctx.db, {
      provider_account_id: accountId,
      external_id: 'feeder',
      type: 'feeder',
    });
    await switchBox(feeder.id, false, 5);
    assert.equal((await summary()).good_days, 39);
  });

  it('compares with every good day since the boxes changed', async () => {
    await addBox('Only', 201);
    for (let ago = 1; ago <= 200; ago += 1) {
      const visits = ago > 56 ? 1 : 2;
      for (let visit = 0; visit < visits; visit += 1) {
        await insertLitterboxEvent(ctx.db, {
          pet_id: petId,
          timestamp: noon(ago),
        });
      }
    }
    const result = await summary();
    assert.equal(result.good_days, 200);
    assert.equal(result.verdict, 'more');
    assert.deepEqual(result.recent_pees, { days: 56, per_day: 2 });
    assert.equal(result.usual_pees_per_day, 1);
  });

  it('dates the first comparison by the good days still to come', async () => {
    await addBox('Only', 5);
    const { verdict, first_estimate_on, days } = await summary();
    assert.equal(verdict, 'learning');
    const due = addDays(new Date(`${days[13].date}T12:00:00`), 52);
    assert.equal(
      new Date(`${first_estimate_on}T12:00:00`).getTime(),
      due.getTime(),
    );
  });

  it('does not count today towards the first comparison when the boxes changed today', async () => {
    await addBox('First', 40);
    await addBox('Second', 0);
    const { first_estimate_on, days } = await summary();
    const due = addDays(new Date(`${days[13].date}T12:00:00`), 57);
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
    const { days, pees } = await summary();
    assert.equal(pees[0].ml, null);
    assert.equal(days[12].pees, 1);
    assert.equal(days[12].poops, 1);
  });

  it('turns the weight of a pee into millilitres', async () => {
    await addBox('Only', 40);
    await insertLitterboxEvent(ctx.db, {
      pet_id: petId,
      elimination_weight: 63,
      timestamp: noon(1),
    });
    assert.equal((await summary()).pees[0].ml, 60);
  });

  it('adds up a daily amount over every box and divides it by her weight', async () => {
    const first = await addBox('First', 40);
    const second = await addBox('Second', 9);
    await insertLitterboxEvent(ctx.db, { pet_id: petId, timestamp: noon(20) });
    for (const days of [1, 2, 3, 4, 5, 6, 7]) {
      for (const device_id of [first, second]) {
        await insertLitterboxEvent(ctx.db, {
          pet_id: petId,
          device_id,
          elimination_weight: 21,
          timestamp: noon(days),
        });
      }
    }
    await insertWeightMeasurementEvent(ctx.db, {
      pet_id: petId,
      weight: 8000,
      timestamp: noon(20),
    });
    assert.equal((await summary()).amount?.ml_per_kg, null);
    await insertWeightMeasurementEvent(ctx.db, {
      pet_id: petId,
      weight: 5000,
      timestamp: noon(2),
    });
    assert.deepEqual((await summary()).amount, {
      full_days: 7,
      days_needed: 7,
      ready_on: null,
      ml_per_day: 40,
      ml_per_kg: 8,
      at_least: false,
      usual_ml_per_day: null,
    });
  });

  it('calls a daily amount a least one when a pee has no amount or no cat', async () => {
    await addBox('Only', 40);
    await insertLitterboxEvent(ctx.db, { pet_id: petId, timestamp: noon(20) });
    assert.equal((await summary()).amount?.at_least, false);
    const both = await insertLitterboxEvent(ctx.db, {
      pet_id: petId,
      elimination_type: 'both',
      timestamp: noon(2),
    });
    assert.equal((await summary()).amount?.at_least, true);
    await ctx.db.deleteFrom('event').where('id', '=', both.id).execute();
    await insertLitterboxEvent(ctx.db, { pet_id: null, timestamp: noon(3) });
    assert.equal((await summary()).amount?.at_least, true);
  });

  it('says how many full days a daily amount still waits for', async () => {
    await addBox('First', 40);
    await addBox('Second', 3);
    await insertLitterboxEvent(ctx.db, { pet_id: petId, timestamp: noon(20) });
    const { amount } = await summary();
    assert.equal(amount?.full_days, 2);
    assert.equal(amount?.ml_per_day, null);
    assert.equal(amount?.ready_on, dateIn(5));
  });

  it('does not count today towards a daily amount when the box is new today', async () => {
    await addBox('Only', 0);
    await insertLitterboxEvent(ctx.db, { pet_id: petId, timestamp: noon(20) });
    assert.equal((await summary()).amount?.ready_on, dateIn(8));
  });

  it('does not take the days before a cat was first seen for days without a pee', async () => {
    await addBox('Only', 40);
    assert.equal((await summary()).amount, null);
    await insertLitterboxEvent(ctx.db, { pet_id: petId, timestamp: noon(3) });
    const { amount } = await summary();
    assert.equal(amount?.full_days, 2);
    assert.equal(amount?.ml_per_day, null);
  });

  it('leaves days with a pee no cat was matched to out of the usual amount', async () => {
    await addBox('Only', 60);
    await insertLitterboxEvent(ctx.db, { pet_id: petId, timestamp: noon(29) });
    assert.equal((await summary()).amount?.usual_ml_per_day, 0);
    await insertLitterboxEvent(ctx.db, { pet_id: null, timestamp: noon(20) });
    const { amount, unassigned } = await summary();
    assert.equal(amount?.usual_ml_per_day, null);
    assert.deepEqual(unassigned, []);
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

  it('names a poop that left next to nothing, also once its cat is confirmed', async () => {
    await addBox('Only', 40);
    await insertLitterboxEvent(ctx.db, {
      pet_id: petId,
      elimination_type: 'defecation',
      timestamp: noon(2),
    });
    const small = await insertLitterboxEvent(ctx.db, {
      pet_id: petId,
      elimination_type: 'defecation',
      elimination_weight: 4,
      timestamp: noon(1),
    });
    await ctx.db
      .updateTable('event')
      .set({ data: { ...litterboxData(small.data), straining: true } })
      .where('id', '=', small.id)
      .execute();
    const { days, small_pees, small_poops } = await summary();
    assert.deepEqual(small_poops, [small.timestamp.toISOString()]);
    assert.deepEqual(small_pees, []);
    assert.equal(days[12].poops, 1);

    await ctx.db
      .updateTable('event')
      .set({ human_reviewed: true })
      .where('id', '=', small.id)
      .execute();
    assert.deepEqual((await summary()).small_poops, [
      small.timestamp.toISOString(),
    ]);
  });

  it('names a second long squat that left little, whatever each was called', async () => {
    await addBox('Only', 40);
    const squat = async (
      elimination_type: 'no_elimination' | 'defecation',
      elimination_weight: number,
      timestamp: Date,
    ) => {
      const event = await insertLitterboxEvent(ctx.db, {
        pet_id: petId,
        elimination_type,
        elimination_weight,
        timestamp,
      });
      await ctx.db
        .updateTable('event')
        .set({
          data: {
            ...litterboxData(event.data),
            sample_rate_hz: 10,
            segments: [
              { state: 'occupied', start: 0, end: 50 },
              { state: 'eliminating', start: 50, end: 250 },
            ],
          },
        })
        .where('id', '=', event.id)
        .execute();
      return event.timestamp.toISOString();
    };
    await squat('no_elimination', 0, noon(2));
    assert.deepEqual((await summary()).repeated_strain, []);
    const second = await squat('defecation', 12, noon(1));
    assert.deepEqual((await summary()).repeated_strain, [second]);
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

  it('leaves today out of the full days', async () => {
    await addBox('Only', 40);
    await insertLitterboxEvent(ctx.db, {
      pet_id: petId,
      timestamp: new Date(),
    });
    const { days, good_days } = await summary();
    assert.equal(days[13].pees, 1);
    assert.equal(good_days, 39);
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

  it('says of an MQTT box that it sleeps only when it has no mains power', async () => {
    const { id } = await insertProviderAccount(ctx.db, { provider: 'mqtt' });
    for (const [node, config] of [
      ['battery', { node: 'battery' }],
      ['mains', { node: 'mains', power: 'mains' }],
    ] as const) {
      await insertDevice(ctx.db, {
        provider_account_id: id,
        external_id: node,
        name: node,
        config,
      });
    }

    const { boxes } = await summary();
    assert.deepEqual(
      boxes.map(({ name, sleeps }) => [name, sleeps]),
      [
        ['battery', true],
        ['mains', false],
      ],
    );
  });

  it('says which scale is unsteady without calling today incomplete', async () => {
    await addBox('Still', 40);
    const moving = await addBox('Moving', 30);
    for (let i = 0; i < 10; i += 1) {
      await insertLitterboxEvent(ctx.db, {
        pet_id: null,
        device_id: moving,
        elimination_type: 'no_elimination',
        below_cat_weight: true,
        timestamp: subHours(new Date(), 1 + i / 60),
      });
    }
    const { today_incomplete, boxes } = await summary();
    assert.deepEqual(
      boxes.map(({ working, scale_unsteady }) => [working, scale_unsteady]),
      [
        [true, false],
        [true, true],
      ],
    );
    assert.equal(today_incomplete, false);
  });

  it('lists a visit no cat was matched to, and counts it for none', async () => {
    const device_id = await addBox('Only', 40);
    const visit = await insertLitterboxEvent(ctx.db, {
      pet_id: null,
      device_id,
      timestamp: noon(1),
    });
    const { days, unassigned } = await summary();
    assert.equal(unassigned[0].event_id, visit.id);
    assert.equal(unassigned[0].device_name, 'Only');
    assert.equal(days[12].pees, 0);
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
