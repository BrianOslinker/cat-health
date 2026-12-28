import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';

import type { FastifyInstance } from 'fastify';
import {
  DEFAULT_LITTERBOX_BOX_RULES,
  DEFAULT_LITTERBOX_PET_RULES,
  encodeLitterboxRawData,
  LITTERBOX_RAW_DATA_VERSION_2,
  type LitterboxRulesPreviewDTO,
  type PetLitterboxRulesDTO,
  type ReidentifyLitterboxVisitsResponseDTO,
} from 'shared';

import { saveLitterboxRules } from '../../src/services/litterbox/litterboxRules.ts';
import {
  insertDevice,
  insertLitterboxEvent,
  insertPet,
  insertProviderAccount,
  insertWeightMeasurementEvent,
} from '../helpers/fixtures.ts';
import { createTestIntegrationManager } from '../helpers/integrationManager.ts';
import { DURATION_CAT_RULES } from '../helpers/litterboxRules.ts';
import { visitTrace } from '../helpers/litterboxTraces.ts';
import {
  createTestApp,
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

const LIGHT_G = 3500;
const HEAVY_G = 5200;
const at = (hour: number) => new Date(Date.UTC(2026, 4, 1, hour));

describe("a pet's litter box rules API", () => {
  let ctx: TestDbContext;
  let app: FastifyInstance;
  let boxes: number[];
  let lightId: number;
  let heavyId: number;

  before(async () => {
    ctx = await createTestDb();
    app = await createTestApp(ctx, {
      integrationManager: createTestIntegrationManager(ctx.db),
    });
    const judging = await insertProviderAccount(ctx.db, {
      provider: 'esphome',
    });
    const other = await insertProviderAccount(ctx.db, {
      provider: 'inference',
    });
    const box = async (accountId: number, externalId: string) =>
      (
        await insertDevice(ctx.db, {
          provider_account_id: accountId,
          type: 'litterbox',
          external_id: externalId,
        })
      ).id;
    boxes = [await box(judging.id, 'one'), await box(judging.id, 'two')];
    await box(other.id, 'judges its own visits');

    lightId = (await insertPet(ctx.db, { name: 'Light Cat' })).id;
    heavyId = (await insertPet(ctx.db, { name: 'Heavy Cat' })).id;
    for (const [pet_id, weight] of [
      [lightId, LIGHT_G],
      [heavyId, HEAVY_G],
    ]) {
      await insertWeightMeasurementEvent(ctx.db, {
        pet_id,
        weight,
        timestamp: at(0),
      });
    }
  });

  beforeEach(async () => {
    await ctx.db.deleteFrom('event').where('device_id', 'in', boxes).execute();
    await ctx.db.deleteFrom('litterbox_box_rules').execute();
    await ctx.db.deleteFrom('litterbox_pet_rules').execute();
  });

  after(async () => {
    await app.close();
    await destroyTestDb(ctx);
  });

  const url = (id: number, suffix = '') =>
    `/api/pets/${id}/litterbox-rules${suffix}`;
  const get = (id = lightId) => app.inject({ method: 'GET', url: url(id) });
  const put = (payload: object, id = lightId) =>
    app.inject({ method: 'PUT', url: url(id), payload });
  const preview = (payload: object, id = lightId) =>
    app.inject({ method: 'POST', url: url(id, '/preview'), payload });
  const rescore = (id = lightId) =>
    app.inject({
      method: 'POST',
      url: `/api/pets/${id}/litterbox-visits/reidentify`,
    });

  /** Still too briefly for the default rules, long enough by duration. */
  const insertVisit = async (
    deviceId: number,
    hour: number,
    pet: { id: number; weightG: number } = { id: lightId, weightG: LIGHT_G },
    trace: { stillS?: number; movingS?: number } = {},
  ) => {
    const weights = visitTrace({
      catG: pet.weightG,
      stillS: 6.5,
      wobbleG: 2,
      wasteG: 30,
      ...trace,
    });
    return insertLitterboxEvent(ctx.db, {
      pet_id: pet.id,
      attributed_by: 'weight',
      device_id: deviceId,
      timestamp: at(hour),
      elimination_type: 'no_elimination',
      raw_data: Buffer.from(
        encodeLitterboxRawData({
          version: LITTERBOX_RAW_DATA_VERSION_2,
          startTimeMs: at(hour).getTime(),
          weights,
          sampleOffsetsMs: weights.map((_, i) => i * 100),
        }),
      ),
    });
  };

  const everything = async () => ({
    events: await ctx.db
      .selectFrom('event')
      .selectAll()
      .orderBy('id')
      .execute(),
    rules: await ctx.db.selectFrom('litterbox_pet_rules').selectAll().execute(),
  });

  it('serves the rules beside those of every box that judges by them', async () => {
    await saveLitterboxRules(ctx.db, boxes[1], {
      box: { ...DEFAULT_LITTERBOX_BOX_RULES, merge_gap_s: 3 },
      pets: [],
    });
    const body = {
      rules: DEFAULT_LITTERBOX_PET_RULES,
      boxes: [
        DEFAULT_LITTERBOX_BOX_RULES,
        { ...DEFAULT_LITTERBOX_BOX_RULES, merge_gap_s: 3 },
      ],
    };
    assert.deepEqual((await get()).json(), body);

    for (const kind of [
      { with_sway: true },
      { with_time_before: true },
      { with_time_before: true, close_call_s: 3, long_before_s: 40 },
    ]) {
      const rules = { ...DURATION_CAT_RULES, ...kind };
      assert.deepEqual((await put(rules)).json(), { ...body, rules });
      assert.deepEqual((await get()).json(), { ...body, rules });
    }
    assert.deepEqual(
      (await get(heavyId)).json<PetLitterboxRulesDTO>().rules,
      DEFAULT_LITTERBOX_PET_RULES,
    );
  });

  it('answers 404 for a pet that does not exist', async () => {
    assert.equal((await get(999_999)).statusCode, 404);
    assert.equal((await put(DURATION_CAT_RULES, 999_999)).statusCode, 404);
    assert.equal((await preview(DURATION_CAT_RULES, 999_999)).statusCode, 404);
    assert.equal((await rescore(999_999)).statusCode, 404);
  });

  it('refuses rules that any one box contradicts, and writes nothing', async () => {
    await saveLitterboxRules(ctx.db, boxes[1], {
      box: { ...DEFAULT_LITTERBOX_BOX_RULES, min_still_with_waste_s: 4 },
      pets: [],
    });
    const unchanged = await everything();
    /* Fits the second box, where its waste minimum is 4 s, not the first. */
    const rules = { ...DEFAULT_LITTERBOX_PET_RULES, min_still_s: 5 };

    for (const send of [put, preview]) {
      const res = await send(rules);
      assert.equal(res.statusCode, 400);
      assert.match(
        res.json<{ message: string }>().message,
        /min_still_with_waste_s/,
      );
    }

    assert.deepEqual(await everything(), unchanged);
  });

  it('refuses a close call that reaches the longest pee', async () => {
    const rules = {
      ...DURATION_CAT_RULES,
      with_time_before: true,
      close_call_s: DURATION_CAT_RULES.longest_pee_s,
    };
    const res = await put(rules);
    assert.equal(res.statusCode, 400);
    assert.match(res.json<{ message: string }>().message, /close_call_s/);
  });

  it("previews this pet's visits to every box, newest first, and changes nothing", async () => {
    const visits = [
      await insertVisit(boxes[0], 1),
      await insertVisit(boxes[1], 2),
      await insertVisit(boxes[0], 3),
    ];
    await insertVisit(boxes[0], 4, { id: heavyId, weightG: HEAVY_G });
    const unchanged = await everything();

    const result = (
      await preview(DURATION_CAT_RULES)
    ).json<LitterboxRulesPreviewDTO>();

    assert.equal(result.visits, 3);
    assert.deepEqual(
      result.changes.map((change) => change.event_id),
      visits.map((visit) => visit.id).reverse(),
    );
    assert.deepEqual(await everything(), unchanged);
  });

  it("judges a stored visit by the cat's own close call and time before", async () => {
    const light = { id: lightId, weightG: LIGHT_G };
    await insertVisit(boxes[0], 1, light, { stillS: 9, movingS: 35 });
    const type = async (own: object) =>
      (
        await preview({ ...DURATION_CAT_RULES, with_time_before: true, ...own })
      ).json<LitterboxRulesPreviewDTO>().changes[0]?.to.elimination_type;

    assert.equal(await type({}), 'defecation');
    assert.equal(await type({ long_before_s: 50 }), 'urination');
    assert.equal(await type({ close_call_s: 0.5 }), 'urination');
  });

  it("re-scores this pet's visits to every box by its saved rules", async () => {
    const own = [
      await insertVisit(boxes[0], 1),
      await insertVisit(boxes[1], 2),
    ];
    const others = await insertVisit(boxes[1], 3, {
      id: heavyId,
      weightG: HEAVY_G,
    });
    await put(DURATION_CAT_RULES);

    const res = await rescore();

    assert.equal(res.json<ReidentifyLitterboxVisitsResponseDTO>().processed, 2);
    const type = async (id: number) => {
      const { data } = await ctx.db
        .selectFrom('event')
        .select('data')
        .where('id', '=', id)
        .executeTakeFirstOrThrow();
      return data.type === 'litterbox_use' ? data.elimination_type : null;
    };
    for (const { id } of own) assert.equal(await type(id), 'urination');
    assert.equal(await type(others.id), 'no_elimination');
  });
});
