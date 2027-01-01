import assert from 'node:assert/strict';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import {
  DEFAULT_LITTERBOX_BOX_RULES,
  DEFAULT_LITTERBOX_PET_RULES,
  encodeLitterboxRawData,
  LITTERBOX_RAW_DATA_VERSION_1,
  LITTERBOX_RAW_DATA_VERSION_2,
  LITTERBOX_RAW_DATA_VERSION_3,
  type GetEventDTO,
  type GetEventWithChildrenDTO,
  type ReidentifyLitterboxVisitsResponseDTO,
} from 'shared';
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';

import {
  getLitterboxRules,
  saveLitterboxRules,
} from '../../src/services/litterbox/litterboxRules.ts';
import { previewLitterboxRules } from '../../src/services/litterbox/previewLitterboxRules.ts';
import { reidentifyLitterboxVisits } from '../../src/services/litterbox/reidentifyLitterboxVisits.ts';
import { insertVerdicts } from '../../src/services/verdicts/eventVerdicts.ts';
import { createDeviceFriendlyAccountManager } from '../helpers/accountManagerDoubles.ts';
import {
  insertDevice,
  insertLitterboxEvent,
  insertPet,
  insertProviderAccount,
  insertWeightMeasurementEvent,
} from '../helpers/fixtures.ts';
import { gramsPlateauAround } from '../helpers/litterboxAnalyzerFixtures.ts';
import { createTestIntegrationManager } from '../helpers/integrationManager.ts';
import { DURATION_CAT_RULES } from '../helpers/litterboxRules.ts';
import { visitTrace } from '../helpers/litterboxTraces.ts';
import { frameFor, visitWeights } from '../helpers/litterboxVisitFrames.ts';
import {
  createTestApp,
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

async function clearDeviceLitterboxVisits(
  ctx: TestDbContext,
  deviceId: number,
): Promise<void> {
  const visits = await ctx.db
    .selectFrom('event')
    .select('id')
    .where('device_id', '=', deviceId)
    .where('type', '=', 'litterbox_use')
    .execute();

  const visitIds = visits.map((visit) => visit.id);
  if (visitIds.length === 0) {
    return;
  }

  await ctx.db
    .deleteFrom('event')
    .where('parent_event_id', 'in', visitIds)
    .execute();
  await ctx.db.deleteFrom('event').where('id', 'in', visitIds).execute();
}

describe('devices API litterbox reidentify', () => {
  let ctx: TestDbContext;
  let app: FastifyInstance;
  let deviceId: number;
  let lightPetId: number;
  let heavyPetId: number;

  before(async () => {
    ctx = await createTestDb();
    const account = await insertProviderAccount(ctx.db, {
      provider: 'inference',
      name: 'Reidentify account',
    });
    const manager = createDeviceFriendlyAccountManager(account.id);
    app = await createTestApp(ctx, {
      integrationManager: createTestIntegrationManager(ctx.db, {
        accountManagers: new Map([[account.id, manager]]),
      }),
    });

    const device = await insertDevice(ctx.db, {
      provider_account_id: account.id,
      name: 'Reidentify litterbox',
      type: 'litterbox',
      external_id: 'lb-reidentify-1',
    });
    deviceId = device.id;

    const light = await insertPet(ctx.db, { name: 'Light Cat' });
    const heavy = await insertPet(ctx.db, { name: 'Heavy Cat' });
    lightPetId = light.id;
    heavyPetId = heavy.id;

    const beforeVisit = new Date('2026-05-01T09:00:00.000Z');
    await insertWeightMeasurementEvent(ctx.db, {
      pet_id: lightPetId,
      timestamp: beforeVisit,
      weight: 3500,
    });
    await insertWeightMeasurementEvent(ctx.db, {
      pet_id: heavyPetId,
      timestamp: beforeVisit,
      weight: 5200,
    });
  });

  beforeEach(async () => {
    await clearDeviceLitterboxVisits(ctx, deviceId);
    await ctx.db.deleteFrom('litterbox_box_rules').execute();
    await ctx.db.deleteFrom('litterbox_pet_rules').execute();
  });

  after(async () => {
    await app.close();
    await destroyTestDb(ctx);
  });

  /**
   * A 10 Hz visit blob whose plateau weighs `catGrams`. v2 keeps the
   * plateau's sub-gram ripple, which whole-gram v1 would flatten.
   */
  const visitBlob = (at: Date, catGrams: number) => {
    const weights = gramsPlateauAround(catGrams, 800);
    return Buffer.from(
      encodeLitterboxRawData({
        version: LITTERBOX_RAW_DATA_VERSION_2,
        startTimeMs: at.getTime(),
        weights,
        sampleOffsetsMs: weights.map((_, i) => i * 100),
      }),
    );
  };

  const reidentify = async (query = '') => {
    const res = await app.inject({
      method: 'POST',
      url: `/api/devices/${deviceId}/litterbox-visits/reidentify${query}`,
    });
    assert.equal(res.statusCode, 200);
    return res.json<ReidentifyLitterboxVisitsResponseDTO>();
  };

  const readVisit = async (id: number) => {
    const res = await app.inject({ method: 'GET', url: `/api/events/${id}` });
    assert.equal(res.statusCode, 200);
    return res.json<GetEventWithChildrenDTO>();
  };

  const litterboxData = (event: GetEventDTO) => {
    if (event.data.type !== 'litterbox_use') {
      assert.fail(`expected a litterbox_use event, got ${event.data.type}`);
    }
    return event.data;
  };

  const weightReading = (event: GetEventWithChildrenDTO) => {
    const child = event.children.find(
      (c) => c.data.type === 'weight_measurement',
    );
    if (child?.data.type !== 'weight_measurement') {
      assert.fail('expected a weight_measurement child on the visit');
    }
    return { pet_id: child.pet_id, weight: child.data.weight };
  };

  /** A visit filed under the light cat whose trace weighs like the heavy one. */
  const insertMislabeledVisit = async (
    at: Date,
    seed: { human_reviewed?: boolean; attributed_by?: 'manual' } = {},
  ) => {
    const visit = await insertLitterboxEvent(ctx.db, {
      pet_id: lightPetId,
      device_id: deviceId,
      timestamp: at,
      ...(seed.human_reviewed
        ? { elimination_type: 'urination', elimination_weight: 18 }
        : { elimination_type: 'unknown' }),
      attributed_by: seed.attributed_by,
      human_reviewed: seed.human_reviewed ?? false,
      raw_data: visitBlob(at, 5200),
    });
    await insertWeightMeasurementEvent(ctx.db, {
      pet_id: lightPetId,
      device_id: deviceId,
      parent_event_id: visit.id,
      timestamp: at,
      weight: 3500,
    });
    return visit;
  };

  it("re-scores only one pet's visits when asked to", async () => {
    const insert = (pet_id: number, hour: number, catGrams: number) => {
      const at = new Date(Date.UTC(2026, 4, 1, hour));
      return insertLitterboxEvent(ctx.db, {
        pet_id,
        device_id: deviceId,
        timestamp: at,
        elimination_type: 'unknown',
        raw_data: visitBlob(at, catGrams),
      });
    };
    const light = await insert(lightPetId, 12, 3500);
    const heavy = await insert(heavyPetId, 13, 5200);

    const { processed } = await reidentify(`?pet_id=${lightPetId}`);

    assert.equal(processed, 1);
    const typeOf = async (id: number) =>
      litterboxData(await readVisit(id)).elimination_type;
    assert.notEqual(await typeOf(light.id), 'unknown');
    assert.equal(await typeOf(heavy.id), 'unknown');
  });

  it('reassigns a misidentified visit to the cat its weight matches', async () => {
    const at = new Date('2026-05-01T12:00:00.000Z');
    const visit = await insertLitterboxEvent(ctx.db, {
      pet_id: lightPetId,
      device_id: deviceId,
      timestamp: at,
      elimination_type: 'unknown',
      raw_data: Buffer.from(
        encodeLitterboxRawData({
          version: LITTERBOX_RAW_DATA_VERSION_1,
          startTimeMs: at.getTime(),
          weights: gramsPlateauAround(5200, 800),
        }),
      ),
    });

    await reidentify();

    const after = await readVisit(visit.id);
    assert.equal(after.pet_id, heavyPetId);
    assert.notEqual(litterboxData(after).elimination_type, 'unknown');
  });

  it('moves the visit’s weight reading to the reidentified cat', async () => {
    const visit = await insertMislabeledVisit(
      new Date('2026-05-01T12:00:00.000Z'),
    );

    await reidentify();

    const reading = weightReading(await readVisit(visit.id));
    assert.equal(reading.pet_id, heavyPetId);
    assert.equal(reading.weight, 5200);
  });

  it('leaves a human-reviewed visit as it is', async () => {
    const visit = await insertMislabeledVisit(
      new Date('2026-05-01T14:00:00.000Z'),
      { human_reviewed: true },
    );

    const before = await readVisit(visit.id);

    await reidentify();

    const after = await readVisit(visit.id);
    assert.equal(after.pet_id, lightPetId);
    assert.deepEqual(after.data, before.data);
    assert.equal(litterboxData(after).elimination_type, 'urination');
    assert.equal(litterboxData(after).elimination_weight, 18);
    assert.deepEqual(weightReading(after), {
      pet_id: lightPetId,
      weight: 3500,
    });
  });

  it('keeps the cat a person confirmed and still re-analyzes the rest', async () => {
    const visit = await insertMislabeledVisit(
      new Date('2026-05-01T14:00:00.000Z'),
      { attributed_by: 'manual' },
    );

    const { updated_pet, updated_analysis } = await reidentify();

    const after = await readVisit(visit.id);
    assert.equal(after.pet_id, lightPetId);
    assert.deepEqual([updated_pet, updated_analysis], [0, 1]);
  });

  it('names no cat once a person said they cannot tell', async () => {
    const visit = await insertMislabeledVisit(
      new Date('2026-05-01T15:00:00.000Z'),
    );
    const answer = await app.inject({
      method: 'PATCH',
      url: `/api/events/${visit.id}`,
      payload: { pet_id: null, caused_by: 'unknown' },
    });
    assert.equal(answer.statusCode, 200);

    await reidentify();

    const after = await readVisit(visit.id);
    assert.deepEqual([after.pet_id, after.caused_by], [null, 'unknown']);
    assert.equal(weightReading(after).pet_id, null);
  });

  it('skips a visit without raw data', async () => {
    const visit = await insertLitterboxEvent(ctx.db, {
      pet_id: lightPetId,
      device_id: deviceId,
      timestamp: new Date('2026-05-01T16:00:00.000Z'),
      elimination_type: 'unknown',
    });

    const body = await reidentify();

    assert.equal(body.skipped, 1);
    const after = await readVisit(visit.id);
    assert.equal(after.pet_id, lightPetId);
    assert.equal(litterboxData(after).elimination_type, 'unknown');
  });

  it('reports what it processed, updated and skipped', async () => {
    await insertMislabeledVisit(new Date('2026-05-01T12:00:00.000Z'));
    await insertMislabeledVisit(new Date('2026-05-01T14:00:00.000Z'), {
      human_reviewed: true,
    });
    await insertLitterboxEvent(ctx.db, {
      pet_id: lightPetId,
      device_id: deviceId,
      timestamp: new Date('2026-05-01T16:00:00.000Z'),
      elimination_type: 'unknown',
    });

    assert.deepEqual(await reidentify(), {
      processed: 3,
      updated_pet: 1,
      updated_analysis: 1,
      updated_weight: 1,
      skipped: 1,
    });
  });

  it('persists the offsets-derived sample rate on v2 visits', async () => {
    const visitAt = new Date('2026-08-01T12:00:00.000Z');
    const weights = gramsPlateauAround(5200, 800);
    const raw = Buffer.from(
      encodeLitterboxRawData({
        version: LITTERBOX_RAW_DATA_VERSION_2,
        startTimeMs: visitAt.getTime(),
        weights,
        sampleOffsetsMs: weights.map((_, i) => i * 137),
      }),
    );

    const visit = await insertLitterboxEvent(ctx.db, {
      pet_id: heavyPetId,
      device_id: deviceId,
      timestamp: visitAt,
      elimination_type: 'unknown',
      raw_data: raw,
    });

    await reidentify();

    // 137 ms between samples is 7.299 Hz.
    assert.equal(
      litterboxData(await readVisit(visit.id)).sample_rate_hz,
      7.299,
    );
  });

  it('leaves visits with a non-pet cause alone', async () => {
    const at = new Date('2026-07-01T12:00:00.000Z');
    const visit = await insertLitterboxEvent(ctx.db, {
      pet_id: null,
      caused_by: 'robot_vacuum',
      attributed_by: 'manual',
      device_id: deviceId,
      timestamp: at,
      elimination_type: 'unknown',
      raw_data: visitBlob(at, 5200),
    });

    await reidentify();

    const after = await readVisit(visit.id);
    assert.deepEqual(
      [after.pet_id, after.caused_by, after.children],
      [null, 'robot_vacuum', []],
    );
    assert.notEqual(litterboxData(after).elimination_type, 'unknown');
  });

  it('respects the after query window', async () => {
    const early = await insertMislabeledVisit(
      new Date('2026-06-01T10:00:00.000Z'),
    );
    const late = await insertMislabeledVisit(
      new Date('2026-06-02T10:00:00.000Z'),
    );

    const report = await reidentify(
      `?after=${encodeURIComponent('2026-06-01T23:59:59.000Z')}`,
    );

    assert.equal(report.processed, 1);
    assert.equal((await readVisit(early.id)).pet_id, lightPetId);
    assert.equal((await readVisit(late.id)).pet_id, heavyPetId);
  });

  /** A visit filed by weight, its trace holding still for `stillS`. */
  const insertTraceVisit = async (
    at: Date,
    trace: { catG: number; stillS: number; wasteG?: number },
    seed: Partial<Parameters<typeof insertLitterboxEvent>[1]> = {},
  ) => {
    const weights = visitTrace({ wasteG: 30, ...trace, wobbleG: 2 });
    return insertLitterboxEvent(ctx.db, {
      pet_id: trace.catG === 3500 ? lightPetId : heavyPetId,
      attributed_by: 'weight',
      device_id: deviceId,
      timestamp: at,
      elimination_type: 'no_elimination',
      raw_data: Buffer.from(
        encodeLitterboxRawData({
          version: LITTERBOX_RAW_DATA_VERSION_2,
          startTimeMs: at.getTime(),
          weights,
          sampleOffsetsMs: weights.map((_, i) => i * 100),
        }),
      ),
      ...seed,
    });
  };

  const lightCatByDuration = () =>
    saveLitterboxRules(ctx.db, deviceId, {
      box: DEFAULT_LITTERBOX_BOX_RULES,
      pets: [{ pet_id: lightPetId, ...DURATION_CAT_RULES }],
    });

  const rescore = () =>
    reidentifyLitterboxVisits(ctx.db, deviceId, new Date(0));

  const shortAt = new Date('2026-05-01T12:00:00.000Z');
  const longAt = new Date('2026-05-01T13:00:00.000Z');

  it('marks a past record too brief to judge that held no cat', async () => {
    const samples = [0, ...Array<number>(60).fill(1200), 0];
    const { bytes } = frameFor(samples, { long_enough: false, visit: null });
    const record = await insertLitterboxEvent(ctx.db, {
      pet_id: null,
      device_id: deviceId,
      timestamp: shortAt,
      elimination_type: 'no_elimination',
      raw_data: Buffer.from(
        encodeLitterboxRawData({
          version: LITTERBOX_RAW_DATA_VERSION_3,
          startTimeMs: shortAt.getTime(),
          context: {},
          frame: bytes,
        }),
      ),
    });

    await rescore();

    const after = litterboxData(await readVisit(record.id));
    assert.equal(after.below_cat_weight, true);
  });

  it('marks a past visit with a still spell too brief to count, until rules count it', async () => {
    const visit = await insertTraceVisit(shortAt, {
      catG: 3500,
      stillS: 4,
      wasteG: 0,
    });
    await lightCatByDuration();

    await rescore();
    assert.equal(litterboxData(await readVisit(visit.id)).brief_still, true);

    await saveLitterboxRules(ctx.db, deviceId, {
      box: DEFAULT_LITTERBOX_BOX_RULES,
      pets: [{ pet_id: lightPetId, ...DURATION_CAT_RULES, min_still_s: 3 }],
    });
    await rescore();
    assert.equal(
      'brief_still' in litterboxData(await readVisit(visit.id)),
      false,
    );
  });

  it('leaves a continued record unassigned and unscored', async () => {
    const { bytes } = frameFor(visitWeights(), {
      continued: true,
      visit: null,
    });
    const visit = await insertLitterboxEvent(ctx.db, {
      pet_id: null,
      device_id: deviceId,
      timestamp: shortAt,
      elimination_type: 'no_elimination',
      raw_data: Buffer.from(
        encodeLitterboxRawData({
          version: LITTERBOX_RAW_DATA_VERSION_3,
          startTimeMs: shortAt.getTime(),
          context: {},
          frame: bytes,
        }),
      ),
    });

    const result = await rescore();

    assert.equal(result.skipped, 1);
    assert.deepEqual(result.changes, []);
    const after = await readVisit(visit.id);
    assert.equal(after.pet_id, null);
    assert.deepEqual(after.data, visit.data);
  });

  it('never changes the stored waste', async () => {
    const visit = await insertTraceVisit(
      shortAt,
      { catG: 3500, stillS: 25 },
      { elimination_weight: 18 },
    );

    await rescore();

    const data = litterboxData(await readVisit(visit.id));
    assert.equal(data.elimination_type, 'urination');
    assert.equal(data.elimination_weight, 18);
    assert.equal(data.straining, false);
  });

  it('judges past visits by rules saved since, and lists what changed', async () => {
    const short = await insertTraceVisit(shortAt, { catG: 3500, stillS: 6.5 });
    await insertTraceVisit(longAt, { catG: 5200, stillS: 25 });
    await rescore();
    await lightCatByDuration();

    const result = await rescore();

    assert.deepEqual(result.changes, [
      {
        event_id: short.id,
        timestamp: shortAt,
        from: { pet_id: lightPetId, elimination_type: 'no_elimination' },
        to: { pet_id: lightPetId, elimination_type: 'urination' },
      },
    ]);
    assert.equal(result.updated_analysis, 1);
    assert.equal(
      litterboxData(await readVisit(short.id)).elimination_type,
      'urination',
    );
  });

  it('stores the rules in effect without counting that as a change', async () => {
    const visit = await insertTraceVisit(longAt, { catG: 5200, stillS: 25 });
    await rescore();
    await saveLitterboxRules(ctx.db, deviceId, {
      box: { ...DEFAULT_LITTERBOX_BOX_RULES, max_movement_g: 100 },
      pets: [],
    });

    const result = await rescore();

    assert.equal(result.updated_analysis, 0);
    assert.deepEqual(result.changes, []);
    assert.equal(
      litterboxData(await readVisit(visit.id)).analysis?.box.max_movement_g,
      100,
    );
  });

  it('counts how many reviewed visits the rules agree with', async () => {
    await insertTraceVisit(
      shortAt,
      { catG: 5200, stillS: 25 },
      { elimination_type: 'urination', human_reviewed: true },
    );
    await insertTraceVisit(
      longAt,
      { catG: 5200, stillS: 25 },
      { elimination_type: 'defecation', human_reviewed: true },
    );

    const result = await rescore();

    assert.deepEqual(result.reviewed, { total: 2, matching: 1 });
    assert.deepEqual(result.changes, []);
    assert.equal(result.skipped, 0);
  });

  it('judges a pet set by hand by its own rule and keeps its reading', async () => {
    await lightCatByDuration();
    const visit = await insertTraceVisit(
      longAt,
      { catG: 5200, stillS: 25 },
      { pet_id: lightPetId, attributed_by: 'manual' },
    );
    await insertWeightMeasurementEvent(ctx.db, {
      pet_id: lightPetId,
      device_id: deviceId,
      parent_event_id: visit.id,
      timestamp: longAt,
      weight: 3500,
    });

    await rescore();

    const after = await readVisit(visit.id);
    assert.equal(after.pet_id, lightPetId);
    assert.equal(litterboxData(after).elimination_type, 'defecation');
    assert.deepEqual(weightReading(after), {
      pet_id: lightPetId,
      weight: 3500,
    });
  });

  it('uses the rule of a pet set by hand that has no weight yet', async () => {
    const unweighed = await insertPet(ctx.db, { name: 'New Cat' });
    await saveLitterboxRules(ctx.db, deviceId, {
      box: DEFAULT_LITTERBOX_BOX_RULES,
      pets: [
        {
          ...DEFAULT_LITTERBOX_PET_RULES,
          ...DURATION_CAT_RULES,
          pet_id: unweighed.id,
        },
      ],
    });
    const visit = await insertTraceVisit(
      longAt,
      { catG: 5200, stillS: 25 },
      { pet_id: unweighed.id, attributed_by: 'manual' },
    );

    await rescore();

    assert.equal(
      litterboxData(await readVisit(visit.id)).elimination_type,
      'defecation',
    );
  });

  it('judges oldest first, each visit by the weights the ones before it left', async () => {
    const trace = (catG: number) => ({ catG, stillS: 25 });
    // The later visit is stored first, so row order is not time order.
    const later = await insertTraceVisit(longAt, trace(4150), {
      pet_id: null,
    });
    // 3800 g is the light cat (3500 g); 4150 g is too only once it weighs that.
    const earlier = await insertTraceVisit(shortAt, trace(3800), {
      pet_id: null,
    });

    await rescore();

    assert.equal((await readVisit(earlier.id)).pet_id, lightPetId);
    assert.equal((await readVisit(later.id)).pet_id, lightPetId);
  });

  it('keeps a reviewed weight reading when no cat matches any more', async () => {
    const visit = await insertTraceVisit(longAt, { catG: 9000, stillS: 25 });
    const reading = await insertWeightMeasurementEvent(ctx.db, {
      pet_id: heavyPetId,
      device_id: deviceId,
      parent_event_id: visit.id,
      timestamp: longAt,
      weight: 5200,
    });
    await ctx.db
      .updateTable('event')
      .set({ human_reviewed: true })
      .where('id', '=', reading.id)
      .execute();

    const result = await rescore();

    assert.equal(result.updated_weight, 0);
    const after = await readVisit(visit.id);
    assert.equal(after.pet_id, null);
    assert.deepEqual(weightReading(after), {
      pet_id: heavyPetId,
      weight: 5200,
    });
  });

  /**
   * A visit filed under the light cat by `attributed_by`, its trace weighing
   * `catG`, with the reading that goes with it.
   */
  const insertIdentifiedVisit = async (
    attributed_by: 'microchip' | 'recognizer',
    catG: number,
  ) => {
    const visit = await insertTraceVisit(
      longAt,
      { catG, stillS: 25 },
      { pet_id: lightPetId, attributed_by, elimination_type: 'urination' },
    );
    await insertWeightMeasurementEvent(ctx.db, {
      pet_id: lightPetId,
      device_id: deviceId,
      parent_event_id: visit.id,
      timestamp: longAt,
      weight: 3500,
    });
    return visit;
  };

  /* At a weight that is no known cat's, the analyzer sees nobody hold still. */
  for (const [attributed_by, catG, type, when] of [
    ['microchip', 5200, 'defecation', 'though its weight matches another cat'],
    ['microchip', 9000, 'no_elimination', 'when its weight matches no cat'],
    ['recognizer', 9000, 'no_elimination', 'when its weight matches no cat'],
  ] as const) {
    it(`keeps a ${attributed_by} pet ${when}, judged by its rule`, async () => {
      await lightCatByDuration();
      const visit = await insertIdentifiedVisit(attributed_by, catG);

      const preview = await previewLitterboxRules(
        ctx.db,
        deviceId,
        await getLitterboxRules(ctx.db, deviceId),
      );
      const result = await rescore();

      for (const { from, to } of [...preview.changes, ...result.changes]) {
        assert.equal(to.pet_id, from.pet_id);
      }
      assert.equal(preview.changes.length, 1);
      assert.equal(preview.weight_changes, 0);
      assert.equal(result.updated_pet, 0);
      assert.equal(result.updated_weight, 0);
      const after = await readVisit(visit.id);
      assert.equal(after.pet_id, lightPetId);
      assert.equal(after.attributed_by, attributed_by);
      assert.equal(litterboxData(after).elimination_type, type);
      assert.equal(litterboxData(after).analysis?.pet?.rule, 'duration');
      assert.deepEqual(weightReading(after), {
        pet_id: lightPetId,
        weight: 3500,
      });
    });
  }

  it('lets a weight match overrule the camera, as at ingest', async () => {
    const visit = await insertIdentifiedVisit('recognizer', 5200);
    await insertVerdicts(ctx.db, visit.id, [
      {
        source: 'recognizer',
        analyzer: 'mock-model',
        result: { candidates: [lightPetId] },
      },
    ]);

    const result = await rescore();

    assert.equal(result.updated_pet, 1);
    const after = await readVisit(visit.id);
    assert.equal(after.pet_id, heavyPetId);
    assert.equal(after.attributed_by, 'weight');
    assert.equal(weightReading(after).pet_id, heavyPetId);
  });

  describe('with a third cat close to the heavy one', () => {
    let twinPetId: number;

    beforeEach(async () => {
      twinPetId = (await insertPet(ctx.db, { name: 'Twin' })).id;
      await insertWeightMeasurementEvent(ctx.db, {
        pet_id: twinPetId,
        timestamp: new Date('2026-05-01T09:00:00.000Z'),
        weight: 5260,
      });
    });

    afterEach(async () => {
      await ctx.db.deleteFrom('pet').where('id', '=', twinPetId).execute();
    });

    it('names nobody and keeps the weight under nobody', async () => {
      const visit = await insertTraceVisit(longAt, { catG: 5200, stillS: 25 });

      await rescore();

      const after = await readVisit(visit.id);
      assert.equal(after.pet_id, null);
      assert.deepEqual(weightReading(after), { pet_id: null, weight: 5200 });
    });

    for (const filed of ['recognizer', 'weight'] as const) {
      it(`lets the camera choose, and judges by that cat's rule, when filed by ${filed}`, async () => {
        const visit = await insertTraceVisit(
          longAt,
          { catG: 5200, stillS: 25 },
          {
            pet_id: filed === 'weight' ? heavyPetId : twinPetId,
            attributed_by: filed,
          },
        );
        await insertVerdicts(ctx.db, visit.id, [
          {
            source: 'recognizer',
            analyzer: 'mock-model',
            result: { candidates: [twinPetId] },
          },
        ]);
        await saveLitterboxRules(ctx.db, deviceId, {
          box: DEFAULT_LITTERBOX_BOX_RULES,
          pets: [{ pet_id: twinPetId, ...DURATION_CAT_RULES }],
        });

        await rescore();

        const after = await readVisit(visit.id);
        assert.equal(after.pet_id, twinPetId);
        assert.equal(after.attributed_by, 'recognizer');
        assert.ok(after.data.type === 'litterbox_use');
        assert.equal(after.data.analysis?.pet?.rule, 'duration');
        assert.equal(weightReading(after).pet_id, twinPetId);
      });
    }
  });

  it('stores nothing more when nothing changed', async () => {
    await insertTraceVisit(longAt, { catG: 5200, stillS: 25 });
    await rescore();
    const count = () =>
      ctx.db.selectFrom('event_verdict').select('id').execute();
    const first = await count();

    await rescore();

    assert.ok(first.length > 0);
    assert.equal((await count()).length, first.length);
  });

  it('leaves every visit as it was when a re-score fails halfway', async () => {
    await insertMislabeledVisit(shortAt);
    const second = await insertMislabeledVisit(longAt);
    const rows = () =>
      ctx.db.selectFrom('event').selectAll().orderBy('id').execute();
    const unchanged = await rows();
    await sql`CREATE TRIGGER refuse_second BEFORE UPDATE ON event
      WHEN OLD.id = ${sql.lit(second.id)}
      BEGIN SELECT RAISE(ABORT, 'update refused'); END`.execute(ctx.db);

    try {
      const res = await app.inject({
        method: 'POST',
        url: `/api/devices/${deviceId}/litterbox-visits/reidentify`,
      });
      assert.equal(res.statusCode, 500, res.body);
    } finally {
      await sql`DROP TRIGGER refuse_second`.execute(ctx.db);
    }

    assert.deepEqual(await rows(), unchanged);
  });

  it('writes only through the database it is given', async () => {
    const visit = await insertTraceVisit(longAt, { catG: 5200, stillS: 25 });
    const rollback = new Error('rollback');

    await assert.rejects(
      ctx.db.transaction().execute(async (trx) => {
        const result = await reidentifyLitterboxVisits(
          trx,
          deviceId,
          new Date(0),
        );
        assert.equal(result.changes.length, 1);
        throw rollback;
      }),
      rollback,
    );

    const after = await readVisit(visit.id);
    assert.deepEqual(after.data, visit.data);
    assert.deepEqual(after.children, []);
  });
});
