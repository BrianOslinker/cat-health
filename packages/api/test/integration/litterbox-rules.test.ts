import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';

import type { FastifyInstance } from 'fastify';
import {
  DEFAULT_LITTERBOX_BOX_RULES,
  DEFAULT_LITTERBOX_PET_RULES,
  type GetEventDTO,
  type LitterboxRulesDTO,
  type LitterboxVisitTrailer,
} from 'shared';

import type { LitterboxUseEventData } from '../../src/domain/events.ts';
import { EventBus } from '../../src/services/devices/EventBus.ts';
import {
  getCatCandidates,
  getLitterboxRules,
  saveLitterboxRules,
} from '../../src/services/litterbox/litterboxRules.ts';
import {
  LitterboxVisitTracker,
  deviceVerdictOf,
} from '../../src/services/litterbox/LitterboxVisitTracker.ts';
import { reidentifyLitterboxVisits } from '../../src/services/litterbox/reidentifyLitterboxVisits.ts';
import {
  insertDevice,
  insertPet,
  insertProviderAccount,
  insertWeightMeasurementEvent,
} from '../helpers/fixtures.ts';
import { createTestIntegrationManager } from '../helpers/integrationManager.ts';
import {
  DURATION_CAT_RULES,
  FIRMWARE_BOX_RULES,
} from '../helpers/litterboxRules.ts';
import { visitTrace } from '../helpers/litterboxTraces.ts';
import {
  frameFor,
  trailerFor,
  VISIT_ID,
} from '../helpers/litterboxVisitFrames.ts';
import {
  createTestApp,
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

const LIGHT_G = 5500;
const HEAVY_G = 7200;
const HOUR_S = 3600;

const quiet = { ...console, log: () => {}, warn: () => {} } as Console;

/** The light cat holds still for 6.5 s, restless enough to read as a poop. */
const shortPee = visitTrace({
  catG: LIGHT_G,
  stillS: 6.5,
  wobbleG: 7,
  wasteG: 30,
});

describe('litterbox rules', () => {
  let ctx: TestDbContext;
  let app: FastifyInstance;
  let accountId: number;
  let deviceId: number;
  let lightId: number;
  let heavyId: number;
  let tracker: LitterboxVisitTracker;

  const newDevice = async (external_id = 'box') =>
    (
      await insertDevice(ctx.db, {
        provider_account_id: accountId,
        type: 'litterbox',
        external_id,
      })
    ).id;

  const newWeighedPet = async (name: string, weight: number) => {
    const { id } = await insertPet(ctx.db, { name });
    await insertWeightMeasurementEvent(ctx.db, {
      pet_id: id,
      weight,
      timestamp: new Date((VISIT_ID - 86_400) * 1000),
    });
    return id;
  };

  const lightRules = (): LitterboxRulesDTO => ({
    box: DEFAULT_LITTERBOX_BOX_RULES,
    pets: [{ pet_id: lightId, ...DURATION_CAT_RULES }],
  });

  const send = async (
    offsetS: number,
    weights = shortPee,
    overrides: Partial<LitterboxVisitTrailer> = {},
  ) => {
    const { bytes, frame } = frameFor(weights, {
      id: VISIT_ID + offsetS,
      ended: VISIT_ID + offsetS + Math.round(weights.length / 10),
      ...overrides,
    });
    return tracker.ingestFrame(frame, bytes);
  };

  const visits = async () => {
    const rows = await ctx.db
      .selectFrom('event')
      .selectAll()
      .where('device_id', '=', deviceId)
      .where('type', '=', 'litterbox_use')
      .orderBy('timestamp', 'asc')
      .execute();
    return rows.map((row) => ({
      ...row,
      data: row.data as LitterboxUseEventData,
    }));
  };

  const weightReadings = () =>
    ctx.db
      .selectFrom('event')
      .select(['pet_id', 'data'])
      .where('device_id', '=', deviceId)
      .where('type', '=', 'weight_measurement')
      .execute();

  before(async () => {
    ctx = await createTestDb();
    app = await createTestApp(ctx, {
      integrationManager: createTestIntegrationManager(ctx.db),
    });
    accountId = (await insertProviderAccount(ctx.db, { provider: 'esphome' }))
      .id;
  });

  beforeEach(async () => {
    tracker?.dispose();
    await ctx.db.deleteFrom('event').execute();
    await ctx.db.deleteFrom('device').execute();
    await ctx.db.deleteFrom('pet').execute();
    deviceId = await newDevice();
    lightId = await newWeighedPet('Light Cat', LIGHT_G);
    heavyId = await newWeighedPet('Heavy Cat', HEAVY_G);
    tracker = new LitterboxVisitTracker(
      deviceId,
      {
        db: ctx.db,
        eventBus: new EventBus(),
        logger: quiet,
        readCounters: () => ({}),
      },
      { frameWaitMs: 20 },
    );
  });

  after(async () => {
    tracker.dispose();
    await app.close();
    await destroyTestDb(ctx);
  });

  it('answers with defaults for every pet when nothing is saved', async () => {
    assert.deepEqual(await getLitterboxRules(ctx.db, deviceId), {
      box: DEFAULT_LITTERBOX_BOX_RULES,
      pets: [
        { pet_id: lightId, ...DEFAULT_LITTERBOX_PET_RULES },
        { pet_id: heavyId, ...DEFAULT_LITTERBOX_PET_RULES },
      ],
    });
  });

  it('answers with exactly what was saved, the last save winning', async () => {
    await saveLitterboxRules(ctx.db, deviceId, lightRules());
    const saved: LitterboxRulesDTO = {
      box: FIRMWARE_BOX_RULES,
      pets: [
        { pet_id: lightId, ...DURATION_CAT_RULES, longest_pee_s: 12 },
        { pet_id: heavyId, ...DEFAULT_LITTERBOX_PET_RULES, min_still_s: 9 },
      ],
    };
    await ctx.db
      .transaction()
      .execute((trx) => saveLitterboxRules(trx, deviceId, saved));
    assert.deepEqual(await getLitterboxRules(ctx.db, deviceId), saved);
  });

  it('keeps one box rules apart from another', async () => {
    const other = await newDevice('other box');
    await saveLitterboxRules(ctx.db, other, {
      box: FIRMWARE_BOX_RULES,
      pets: [],
    });
    assert.deepEqual(
      (await getLitterboxRules(ctx.db, deviceId)).box,
      DEFAULT_LITTERBOX_BOX_RULES,
    );
  });

  it('records a visit by the defaults when a saved row is unreadable', async (t) => {
    const warn = t.mock.method(console, 'warn', () => {});
    await saveLitterboxRules(ctx.db, deviceId, lightRules());
    for (const table of [
      'litterbox_box_rules',
      'litterbox_pet_rules',
    ] as const) {
      await ctx.db
        .updateTable(table)
        .set({ rules: {} as never })
        .execute();
    }

    assert.equal(await send(0), 'recorded_visit');
    const [visit] = await visits();
    assert.deepEqual(visit.data.analysis?.box, DEFAULT_LITTERBOX_BOX_RULES);
    assert.deepEqual(visit.data.analysis?.pet, DEFAULT_LITTERBOX_PET_RULES);
    assert.equal(warn.mock.callCount(), 2);
  });

  it('leaves a cat with rules and no weight unmatched', async () => {
    await ctx.db.deleteFrom('event').where('pet_id', '=', lightId).execute();
    await saveLitterboxRules(ctx.db, deviceId, lightRules());

    const rules = await getLitterboxRules(ctx.db, deviceId);
    const cats = await getCatCandidates(ctx.db, new Date(), rules);
    assert.deepEqual(cats, [
      { petId: heavyId, weightG: HEAVY_G, rules: DEFAULT_LITTERBOX_PET_RULES },
    ]);

    assert.equal(await send(0), 'recorded_visit');
    const [visit] = await visits();
    assert.equal(visit.pet_id, null);
    assert.equal(visit.data.analysis?.pet, null);
    assert.deepEqual(await weightReadings(), []);
  });

  it('drops the rules of a deleted pet and a deleted box', async () => {
    await saveLitterboxRules(ctx.db, deviceId, lightRules());
    await ctx.db.deleteFrom('event').execute();

    await ctx.db.deleteFrom('pet').where('id', '=', lightId).execute();
    assert.deepEqual(
      await ctx.db.selectFrom('litterbox_pet_rules').selectAll().execute(),
      [],
    );
    assert.deepEqual(await getLitterboxRules(ctx.db, deviceId), {
      box: DEFAULT_LITTERBOX_BOX_RULES,
      pets: [{ pet_id: heavyId, ...DEFAULT_LITTERBOX_PET_RULES }],
    });

    await ctx.db.deleteFrom('device').where('id', '=', deviceId).execute();
    assert.deepEqual(
      await ctx.db.selectFrom('litterbox_box_rules').selectAll().execute(),
      [],
    );
    assert.deepEqual(
      (await getLitterboxRules(ctx.db, deviceId)).box,
      DEFAULT_LITTERBOX_BOX_RULES,
    );
  });

  it('judges the next visit by rules saved since the last', async () => {
    await send(0);
    await saveLitterboxRules(ctx.db, deviceId, lightRules());
    await send(HOUR_S);

    const [before, after] = await visits();
    assert.equal(before.data.elimination_type, 'no_elimination');
    assert.equal(after.data.elimination_type, 'urination');
    assert.equal(after.data.analysis?.pet?.rule, 'duration');
    assert.equal(after.pet_id, lightId);
    assert.equal(after.data.elimination_weight, 30);

    const response = await app.inject(`/api/events/${after.id}`);
    assert.deepEqual(
      (response.json<GetEventDTO>().data as LitterboxUseEventData).analysis,
      after.data.analysis,
    );
  });

  it('judges a native session by the saved rules', async () => {
    await saveLitterboxRules(ctx.db, deviceId, lightRules());
    const startMs = VISIT_ID * 1000;
    tracker.activityChanged(true, new Date(startMs));
    shortPee.forEach((w, i) => tracker.sample(w, new Date(startMs + i * 100)));
    tracker.activityChanged(false, new Date(startMs + shortPee.length * 100));
    await new Promise((resolve) => setTimeout(resolve, 80));

    const [visit] = await visits();
    assert.equal(visit.data.elimination_type, 'urination');
    assert.equal(visit.data.elimination_weight, 30);
    assert.equal(visit.data.analysis?.pet?.rule, 'duration');
    const [reading] = await weightReadings();
    assert.equal(reading.pet_id, lightId);
  });

  it('does not count the lid going back on as waste', async () => {
    const weights = [...shortPee.slice(0, -50), ...Array<number>(50).fill(520)];
    await send(0, weights, {
      box: { ...trailerFor(weights).box, lid_delta: 490 },
    });
    const [visit] = await visits();
    assert.equal(visit.data.elimination_weight, 30);
  });

  it('stores no weight when the analysis has none to trust', async () => {
    // Held off the box for part of the visit: the average is rejected.
    await saveLitterboxRules(ctx.db, deviceId, {
      box: { ...DEFAULT_LITTERBOX_BOX_RULES, cat_weight_method: 'average' },
      pets: [],
    });
    const long = visitTrace({
      catG: LIGHT_G,
      stillS: 6.5,
      wobbleG: 7,
      wasteG: 30,
      movingS: 25,
    });
    const lowFrom = 80;
    const lowTo = lowFrom + Math.round(long.length / 3);
    await send(
      0,
      long.map((g, i) => (i >= lowFrom && i < lowTo ? g - 1500 : g)),
    );
    const [visit] = await visits();
    assert.equal(visit.pet_id, lightId);
    assert.deepEqual(await weightReadings(), []);
  });

  it('leaves a record that ended low unjudged', async () => {
    assert.equal(
      await send(0, shortPee, {
        box: { ...trailerFor(shortPee).box, low_end: true },
      }),
      'recorded_activity',
    );
    const [visit] = await visits();
    assert.equal(visit.pet_id, null);
    assert.equal(visit.data.segments, null);
    assert.equal(visit.data.analysis, undefined);
  });

  describe('the rules record when a person edits a visit', () => {
    /** A visit recorded by rules that hold a null everywhere one can be. */
    const recorded = async () => {
      await send(0);
      const [visit] = await visits();
      const { analysis } = visit.data;
      assert.equal(analysis?.box.max_movement_g, null);
      assert.equal(analysis?.pet?.min_still_s, null);
      assert.equal(analysis?.pet?.min_still_with_waste_s, null);
      const response = await app.inject(`/api/events/${visit.id}`);
      const data = response.json<GetEventDTO>().data as LitterboxUseEventData;
      return { id: visit.id, analysis, data };
    };

    const patch = async (id: number, payload: object) => {
      const res = await app.inject({
        method: 'PATCH',
        url: `/api/events/${id}`,
        payload,
      });
      assert.equal(res.statusCode, 200, res.body);
    };

    const storedAnalysis = async () => (await visits())[0].data.analysis;

    it('is left as it was by a review', async () => {
      const { id, analysis, data } = await recorded();
      await patch(id, { data, human_reviewed: true });
      assert.deepEqual(await storedAnalysis(), analysis);
    });

    it('is the stored one whatever the client sends', async () => {
      const { id, analysis, data } = await recorded();
      await patch(id, {
        data: {
          ...data,
          analysis: { ...data.analysis, rules_version: 99 },
        },
      });
      assert.deepEqual(await storedAnalysis(), analysis);
      const without = { ...data };
      delete without.analysis;
      await patch(id, { data: without });
      assert.deepEqual(await storedAnalysis(), analysis);
    });

    it('is dropped once a person changes the type', async () => {
      const { id, data } = await recorded();
      assert.notEqual(data.elimination_type, 'both');
      await patch(id, {
        data: { ...data, elimination_type: 'both' },
        human_reviewed: true,
      });
      const [visit] = await visits();
      assert.equal(visit.data.elimination_type, 'both');
      assert.equal('analysis' in visit.data, false);
    });

    it('is not taken from a visit a person creates', async () => {
      const { data } = await recorded();
      const res = await app.inject({
        method: 'POST',
        url: '/api/events',
        payload: {
          pet_id: lightId,
          device_id: deviceId,
          parent_event_id: null,
          human_reviewed: true,
          data,
        },
      });
      assert.equal(res.statusCode, 200, res.body);
      const created = (await visits()).find(
        (visit) => visit.id === res.json<GetEventDTO>().id,
      );
      assert.ok(created);
      assert.equal('analysis' in created.data, false);
    });
  });

  describe('the mark on a visit recorded without a clock', () => {
    const recorded = async () => {
      await send(0, shortPee, { id: 0, clock_valid: false });
      const [visit] = await visits();
      assert.equal(visit.data.time_uncertain, true);
      return visit;
    };

    const storedMark = async () => (await visits())[0].data.time_uncertain;

    it('survives a re-score', async () => {
      const visit = await recorded();
      await saveLitterboxRules(ctx.db, deviceId, lightRules());

      const result = await reidentifyLitterboxVisits(
        ctx.db,
        deviceId,
        new Date(visit.timestamp.getTime() - 1),
      );

      assert.equal(result.changes.length, 1);
      assert.equal(await storedMark(), true);
    });

    it('survives analysing the visit again', async () => {
      const { id } = await recorded();

      const res = await app.inject({
        method: 'POST',
        url: `/api/events/${id}/analyze`,
      });

      assert.equal(res.statusCode, 200, res.body);
      assert.equal(await storedMark(), true);
    });

    it('survives an edit that leaves it out', async () => {
      const { id } = await recorded();

      const res = await app.inject({
        method: 'PATCH',
        url: `/api/events/${id}`,
        payload: {
          data: {
            type: 'litterbox_use',
            elimination_type: 'urination',
            duration: 20,
          },
        },
      });

      assert.equal(res.statusCode, 200, res.body);
      assert.equal(res.json<GetEventDTO>().data.type, 'litterbox_use');
      assert.equal(await storedMark(), true);
    });

    it('survives relabelling the visit as maintenance', async () => {
      const { id } = await recorded();

      const res = await app.inject({
        method: 'PATCH',
        url: `/api/events/${id}`,
        payload: {
          data: { type: 'litterbox_maintenance', maintenance_type: 'scoop' },
        },
      });

      assert.equal(res.statusCode, 200, res.body);
      const row = await ctx.db
        .selectFrom('event')
        .select('data')
        .where('id', '=', id)
        .executeTakeFirstOrThrow();
      assert.equal('time_uncertain' in row.data, true);
    });

    it('cannot be put on a visit by a client', async () => {
      await send(0);
      const [visit] = await visits();

      const res = await app.inject({
        method: 'PATCH',
        url: `/api/events/${visit.id}`,
        payload: {
          data: {
            type: 'litterbox_use',
            elimination_type: 'urination',
            duration: 20,
            time_uncertain: true,
          },
        },
      });

      assert.equal(res.statusCode, 200, res.body);
      assert.equal('time_uncertain' in (await visits())[0].data, false);
    });
  });

  describe('the device verdict', () => {
    /** One still period of 6.5 s wobbling 7 g, under a 4 g threshold. */
    const verdictPeriods = (type: string) => {
      const { frame } = frameFor(shortPee, {
        visit: {
          ...trailerFor(shortPee).visit!,
          type,
          periods: [['eliminating', 150, 215, 7]],
        },
      });
      return deviceVerdictOf(frame).segments.map((s) => s.elimination_type);
    };

    it("gives each still period the firmware's pee or poop", () => {
      assert.deepEqual(verdictPeriods('urination'), ['urination']);
      assert.deepEqual(verdictPeriods('defecation'), ['defecation']);
    });

    it('labels by wobble when the visit was neither', () => {
      assert.deepEqual(verdictPeriods('both'), ['defecation']);
    });
  });
});
