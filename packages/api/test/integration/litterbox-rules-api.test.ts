import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';

import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import {
  DEFAULT_LITTERBOX_BOX_RULES,
  DEFAULT_LITTERBOX_PET_RULES,
  encodeLitterboxRawData,
  LITTERBOX_RAW_DATA_VERSION_2,
  type LitterboxRulesDTO,
  type LitterboxRulesPreviewDTO,
} from 'shared';

import { EventBus } from '../../src/services/devices/EventBus.ts';
import type { IntegrationManager } from '../../src/services/devices/IntegrationManager.ts';
import { saveLitterboxRules } from '../../src/services/litterbox/litterboxRules.ts';
import { LitterboxVisitTracker } from '../../src/services/litterbox/LitterboxVisitTracker.ts';
import { previewLitterboxRules } from '../../src/services/litterbox/previewLitterboxRules.ts';
import { createDeviceFriendlyAccountManager } from '../helpers/accountManagerDoubles.ts';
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
import { frameFor, VISIT_ID } from '../helpers/litterboxVisitFrames.ts';
import {
  createTestApp,
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

const LIGHT_G = 3500;
const HEAVY_G = 5200;
const HOUR_MS = 3_600_000;

const quiet = { ...console, log: () => {}, warn: () => {} } as Console;

const hoursBeforeVisit = (hours: number) =>
  new Date(VISIT_ID * 1000 - hours * HOUR_MS);

/** A still stretch too short for the default rules, long enough by duration. */
const shortStill = (catG: number) =>
  visitTrace({ catG, stillS: 6.5, wobbleG: 2, wasteG: 30 });

describe('litter box rules API', () => {
  let ctx: TestDbContext;
  let app: FastifyInstance;
  let integrationManager: IntegrationManager;
  let deviceId: number;
  let fountainId: number;
  let lightId: number;
  let heavyId: number;

  before(async () => {
    ctx = await createTestDb();
    const account = await insertProviderAccount(ctx.db, {
      provider: 'inference',
    });
    integrationManager = createTestIntegrationManager(ctx.db, {
      accountManagers: new Map([
        [account.id, createDeviceFriendlyAccountManager(account.id)],
      ]),
    });
    app = await createTestApp(ctx, { integrationManager });

    const device = (type: 'litterbox' | 'water_fountain') =>
      insertDevice(ctx.db, {
        provider_account_id: account.id,
        type,
        external_id: type,
      });
    deviceId = (await device('litterbox')).id;
    fountainId = (await device('water_fountain')).id;

    lightId = (await insertPet(ctx.db, { name: 'Light Cat' })).id;
    heavyId = (await insertPet(ctx.db, { name: 'Heavy Cat' })).id;
    for (const [pet_id, weight] of [
      [lightId, LIGHT_G],
      [heavyId, HEAVY_G],
    ]) {
      await insertWeightMeasurementEvent(ctx.db, {
        pet_id,
        weight,
        timestamp: hoursBeforeVisit(48),
      });
    }
  });

  beforeEach(async () => {
    await ctx.db
      .deleteFrom('event')
      .where('device_id', '=', deviceId)
      .execute();
    await ctx.db.deleteFrom('litterbox_box_rules').execute();
    await ctx.db.deleteFrom('litterbox_pet_rules').execute();
  });

  after(async () => {
    await app.close();
    await destroyTestDb(ctx);
  });

  const rules = (
    pets: LitterboxRulesDTO['pets'] = [],
    box: Partial<LitterboxRulesDTO['box']> = {},
  ): LitterboxRulesDTO => ({
    box: { ...DEFAULT_LITTERBOX_BOX_RULES, ...box },
    pets,
  });

  const lightByDuration = () =>
    rules([{ pet_id: lightId, ...DURATION_CAT_RULES }]);

  const url = (id = deviceId, suffix = '') =>
    `/api/devices/${id}/litterbox-rules${suffix}`;

  const get = (id?: number) => app.inject({ method: 'GET', url: url(id) });
  const put = (payload: object, id?: number) =>
    app.inject({ method: 'PUT', url: url(id), payload });
  const preview = (payload: object, id?: number) =>
    app.inject({ method: 'POST', url: url(id, '/preview'), payload });

  const insertVisit = async (
    hoursBefore: number,
    seed: Partial<Parameters<typeof insertLitterboxEvent>[1]> = {},
  ) => {
    const timestamp = hoursBeforeVisit(hoursBefore);
    const weights = shortStill(LIGHT_G);
    return insertLitterboxEvent(ctx.db, {
      pet_id: lightId,
      attributed_by: 'weight',
      device_id: deviceId,
      timestamp,
      elimination_type: 'no_elimination',
      raw_data: Buffer.from(
        encodeLitterboxRawData({
          version: LITTERBOX_RAW_DATA_VERSION_2,
          startTimeMs: timestamp.getTime(),
          weights,
          sampleOffsetsMs: weights.map((_, i) => i * 100),
        }),
      ),
      ...seed,
    });
  };

  const tables = async () => ({
    events: await ctx.db
      .selectFrom('event')
      .selectAll()
      .orderBy('id')
      .execute(),
    box: await ctx.db
      .selectFrom('litterbox_box_rules')
      .selectAll()
      .orderBy('device_id')
      .execute(),
    pets: await ctx.db
      .selectFrom('litterbox_pet_rules')
      .selectAll()
      .orderBy('pet_id')
      .execute(),
  });

  it('serves the defaults, and after a save the saved rules', async () => {
    const defaults = rules([
      { pet_id: lightId, ...DEFAULT_LITTERBOX_PET_RULES },
      { pet_id: heavyId, ...DEFAULT_LITTERBOX_PET_RULES },
    ]);
    assert.deepEqual((await get()).json(), defaults);

    const saved = rules(
      [
        { pet_id: lightId, ...DURATION_CAT_RULES },
        { pet_id: heavyId, ...DEFAULT_LITTERBOX_PET_RULES },
      ],
      { merge_gap_s: 3, max_movement_g: 20 },
    );
    const res = await put(saved);

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json(), saved);
    assert.deepEqual((await get()).json(), saved);
  });

  it('keeps the saved rules of a pet left out of a save', async () => {
    await put(lightByDuration());

    const res = await put(rules([], { merge_gap_s: 3 }));

    assert.deepEqual(res.json<LitterboxRulesDTO>().pets[0], {
      pet_id: lightId,
      ...DURATION_CAT_RULES,
    });
  });

  it('refuses box values the saved rules of a pet left out do not fit', async () => {
    await put(
      rules(
        [{ pet_id: lightId, ...DEFAULT_LITTERBOX_PET_RULES, min_still_s: 9 }],
        {
          min_still_s: 10,
        },
      ),
    );

    const res = await put(
      rules([], { min_still_s: 10, min_still_with_waste_s: 9.5 }),
    );

    assert.equal(res.statusCode, 400);
    assert.match(
      res.json<{ message: string }>().message,
      new RegExp(`pet ${lightId}\\b`),
    );
  });

  it('saves without reconnecting the device', async (t) => {
    const reconcile = t.mock.method(
      integrationManager,
      'reconcileDeviceController',
    );

    assert.equal((await put(lightByDuration())).statusCode, 200);

    assert.equal(reconcile.mock.callCount(), 0);
  });

  it('answers 404 for a device that is not a litter box', async () => {
    for (const id of [fountainId, 999_999]) {
      assert.equal((await get(id)).statusCode, 404);
      // Even with rules that are wrong too.
      const bad = rules([], { min_still_with_waste_s: 9 });
      assert.equal((await put(bad, id)).statusCode, 404);
      assert.equal((await preview(bad, id)).statusCode, 404);
    }
  });

  const refusals: [string, () => object, () => RegExp][] = [
    [
      'a number outside its limits',
      () => rules([], { merge_gap_s: 11 }),
      () => /merge_gap_s/,
    ],
    [
      'a movement limit of zero, which is not "no limit"',
      () => rules([], { max_movement_g: 0 }),
      () => /max_movement_g/,
    ],
    [
      'box minimums that contradict',
      () => rules([], { min_still_with_waste_s: 9 }),
      () => /min_still_with_waste_s/,
    ],
    [
      'pet rules that contradict',
      () =>
        rules([{ pet_id: heavyId, ...DURATION_CAT_RULES, longest_pee_s: 2 }]),
      () => new RegExp(`pet ${heavyId}\\b.*longest_pee_s`),
    ],
    [
      'an unknown pet beside a known one',
      () =>
        rules([
          { pet_id: lightId, ...DURATION_CAT_RULES },
          { pet_id: 999_999, ...DURATION_CAT_RULES },
        ]),
      () => /999999/,
    ],
    [
      'the same pet twice',
      () =>
        rules([
          { pet_id: lightId, ...DURATION_CAT_RULES },
          { pet_id: lightId, ...DEFAULT_LITTERBOX_PET_RULES },
        ]),
      () => new RegExp(`pet ${lightId}\\b`),
    ],
  ];

  for (const [what, body, message] of refusals) {
    it(`refuses ${what} and writes nothing`, async () => {
      await saveLitterboxRules(ctx.db, deviceId, lightByDuration());
      await insertVisit(3);
      const unchanged = await tables();

      for (const send of [put, preview]) {
        const res = await send(body());
        assert.equal(res.statusCode, 400);
        assert.match(res.json<{ message: string }>().message, message());
      }

      assert.deepEqual(await tables(), unchanged);
    });
  }

  it('previews what would change, newest first, and changes nothing', async () => {
    await saveLitterboxRules(ctx.db, deviceId, rules([], { merge_gap_s: 2 }));
    const older = await insertVisit(5);
    const newer = await insertVisit(3);
    await insertVisit(4, {
      human_reviewed: true,
      elimination_type: 'urination',
    });
    await insertLitterboxEvent(ctx.db, {
      pet_id: lightId,
      device_id: deviceId,
      timestamp: hoursBeforeVisit(2),
    });
    const unchanged = await tables();

    const res = await preview(lightByDuration());

    assert.equal(res.statusCode, 200);
    const verdict = (elimination_type: string) => ({
      pet_id: lightId,
      elimination_type,
    });
    assert.deepEqual(res.json<LitterboxRulesPreviewDTO>(), {
      visits: 3,
      changes: [newer, older].map((visit) => ({
        event_id: visit.id,
        timestamp: visit.timestamp.toISOString(),
        from: verdict('no_elimination'),
        to: verdict('urination'),
      })),
      weight_changes: 2,
      reviewed: { total: 1, matching: 1 },
    });
    assert.deepEqual(await tables(), unchanged);
  });

  it('leaves everything as it was when the re-score fails', async () => {
    await saveLitterboxRules(ctx.db, deviceId, rules([], { merge_gap_s: 2 }));
    await insertVisit(3);
    const unchanged = await tables();
    await sql`CREATE TRIGGER refuse_update BEFORE UPDATE ON event
      BEGIN SELECT RAISE(ABORT, 'update refused'); END`.execute(ctx.db);

    try {
      await assert.rejects(
        previewLitterboxRules(ctx.db, deviceId, lightByDuration()),
        /update refused/,
      );
    } finally {
      await sql`DROP TRIGGER refuse_update`.execute(ctx.db);
    }

    assert.deepEqual(await tables(), unchanged);
  });

  it('records a visit that arrives during a preview by the saved rules', async () => {
    await saveLitterboxRules(
      ctx.db,
      deviceId,
      rules([{ pet_id: lightId, ...DEFAULT_LITTERBOX_PET_RULES }]),
    );
    await insertVisit(3);
    const saved = await tables();
    const tracker = new LitterboxVisitTracker(deviceId, {
      db: ctx.db,
      eventBus: new EventBus(),
      logger: quiet,
      readCounters: () => ({}),
    });
    const { bytes, frame } = frameFor(shortStill(LIGHT_G));

    const [previewed, outcome] = await Promise.all([
      previewLitterboxRules(ctx.db, deviceId, lightByDuration()),
      tracker.ingestFrame(frame, bytes),
    ]);
    tracker.dispose();

    assert.equal(previewed.changes.length, 1);
    assert.equal(outcome, 'recorded_visit');
    const now = await tables();
    assert.deepEqual(now.box, saved.box);
    assert.deepEqual(now.pets, saved.pets);
    const visit = now.events.find(
      (event) => event.timestamp.getTime() === VISIT_ID * 1000,
    );
    assert.ok(visit?.data.type === 'litterbox_use');
    assert.equal(visit.data.elimination_type, 'no_elimination');
    assert.equal(visit.data.analysis?.pet?.rule, 'wobble');
  });

  it('says which providers have visit rules', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/devices/providers',
    });

    const flagged = res
      .json<{ name: string; capabilities: { supports_visit_rules?: true } }[]>()
      .filter((provider) => provider.capabilities.supports_visit_rules)
      .map((provider) => provider.name)
      .sort();
    assert.deepEqual(flagged, ['esphome', 'mqtt']);
  });
});
