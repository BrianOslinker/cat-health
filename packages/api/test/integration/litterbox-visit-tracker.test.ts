import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';

import { sql } from 'kysely';
import { decodeLitterboxRawData } from 'shared';

import { createTestIntegrationManager } from '../helpers/integrationManager.ts';
import { parseStoredEventProviderData } from '../../src/database/types/storedEventData.ts';
import { EventBus } from '../../src/services/devices/EventBus.ts';
import {
  deviceVerdictOf,
  LitterboxVisitTracker,
} from '../../src/services/litterbox/LitterboxVisitTracker.ts';
import { savePetRules } from '../../src/services/litterbox/litterboxRules.ts';
import { reidentifyLitterboxVisits } from '../../src/services/litterbox/reidentifyLitterboxVisits.ts';
import { recordIdentification } from '../../src/services/recognition/identification.ts';
import {
  insertDevice,
  insertLitterboxEvent,
  insertPet,
  insertProviderAccount,
  insertWeightMeasurementEvent,
} from '../helpers/fixtures.ts';
import {
  CAT_G,
  frameFor,
  trailerFor,
  VISIT_ID,
  visitWeights,
} from '../helpers/litterboxVisitFrames.ts';
import { DURATION_CAT_RULES } from '../helpers/litterboxRules.ts';
import {
  createTestApp,
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

const FRAME_WAIT_MS = 60;

const quiet = {
  ...console,
  log: () => {},
  warn: () => {},
} as Console;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('LitterboxVisitTracker', () => {
  let ctx: TestDbContext;
  let deviceId: number;
  let petId: number;
  let tracker: LitterboxVisitTracker;
  const eventBus = new EventBus();
  const weights = visitWeights();

  const deviceEvents = () =>
    ctx.db
      .selectFrom('event')
      .selectAll()
      .where('device_id', '=', deviceId)
      .where('parent_event_id', 'is', null)
      .orderBy('timestamp', 'asc')
      .execute();

  /** A native session that mirrors the frame's visit at ~7 Hz. */
  const runNativeSession = (startMs: number) => {
    tracker.activityChanged(true, new Date(startMs));
    weights.forEach((w, i) => {
      if (i % 3 === 2) return;
      tracker.sample(w, new Date(startMs + i * 100));
    });
    tracker.activityChanged(
      false,
      new Date(startMs + weights.length * 100 + 4000),
    );
  };

  before(async () => {
    ctx = await createTestDb();
    const account = await insertProviderAccount(ctx.db, {
      provider: 'esphome',
    });
    deviceId = (await insertDevice(ctx.db, { provider_account_id: account.id }))
      .id;
    petId = (await insertPet(ctx.db)).id;
    await insertWeightMeasurementEvent(ctx.db, {
      pet_id: petId,
      weight: CAT_G,
      timestamp: new Date((VISIT_ID - 86_400) * 1000),
    });
  });

  beforeEach(async () => {
    tracker?.dispose();
    await ctx.db
      .deleteFrom('event')
      .where('device_id', '=', deviceId)
      .execute();
    tracker = new LitterboxVisitTracker(
      deviceId,
      {
        db: ctx.db,
        eventBus,
        logger: quiet,
        readCounters: () => ({ wasteWeightG: 55, visitsSinceScoop: 2 }),
      },
      { frameWaitMs: FRAME_WAIT_MS },
    );
  });

  after(async () => {
    tracker.dispose();
    await destroyTestDb(ctx);
  });

  it('keeps a visit that starts right after a scoop told by hand', async () => {
    await tracker.recordToldScoop(new Date(VISIT_ID * 1000 - 5000));
    const { bytes, frame } = frameFor(weights);

    assert.equal(await tracker.ingestFrame(frame, bytes), 'recorded_visit');
    assert.deepEqual(
      (await deviceEvents()).map(({ data }) => data.type),
      ['litterbox_maintenance', 'litterbox_use'],
    );
  });

  it('scores the native session when no device record arrives in time', async () => {
    runNativeSession(VISIT_ID * 1000 + 500);
    assert.equal((await deviceEvents()).length, 0);
    await sleep(FRAME_WAIT_MS * 3);

    const events = await deviceEvents();
    assert.equal(events.length, 1);
    assert.equal(events[0].data.type, 'litterbox_use');
    assert.equal(events[0].pet_id, petId);
    assert.equal(events[0].raw_data?.[0], 2);
    assert.equal(
      events[0].data.type === 'litterbox_use' && events[0].data.device_verdict,
      undefined,
    );
  });

  describe('a record no cat was matched to', () => {
    const NO_CAT = {
      cat_weight: 0,
      waste_weight: 0,
      type: 'no_elimination',
      cat: -1,
      periods: [],
    };
    const held = (grams: number, seconds: number) => [
      0,
      ...Array<number>(seconds * 10).fill(grams),
      0,
    ];
    const marked = async (
      samples: number[],
      overrides: Parameters<typeof frameFor>[1],
    ) => {
      const { bytes, frame } = frameFor(samples, overrides);
      await tracker.ingestFrame(frame, bytes);
      const [event] = await deviceEvents();
      assert.equal(event.pet_id, null);
      return 'below_cat_weight' in event.data && event.data.below_cat_weight;
    };
    const brief = { long_enough: false, visit: null };

    it('is marked when the scale only shifted', async () => {
      assert.equal(await marked(held(1300, 14), { visit: NO_CAT }), true);
    });

    it('is marked when it was too brief to judge', async () => {
      assert.equal(await marked(held(1300, 6), brief), true);
    });

    it('is not marked when a cat could have been there', async () => {
      assert.equal(await marked(held(CAT_G, 6), brief), false);
    });

    it('is not marked when it is the tail of a longer sit', async () => {
      const tail = { ...brief, continued: true };
      assert.equal(await marked(held(300, 6), tail), false);
    });

    it('is not marked when some of its samples were lost', async () => {
      const samples = held(300, 6);
      const lossy = { ...brief, stored: samples.length - 1 };
      assert.equal(await marked(samples, lossy), false);
    });
  });

  describe('a record from a device that has no clock', () => {
    /** The `data` of the one event a record was stored as. */
    const stored = async (
      samples: number[],
      overrides: Parameters<typeof frameFor>[1],
    ) => {
      const { bytes, frame } = frameFor(samples, overrides);
      await tracker.ingestFrame(frame, bytes);
      const events = await deviceEvents();
      assert.equal(events.length, 1);
      return events[0].data;
    };
    const undated = { id: 0, clock_valid: false };
    const scoop = { ...trailerFor(weights).box, kind: 'scoop' };

    it('marks the time of a visit as uncertain', async () => {
      const data = await stored(weights, undated);
      assert.equal('time_uncertain' in data && data.time_uncertain, true);
    });

    it('marks the time of unscored activity as uncertain', async () => {
      const data = await stored(weights, {
        ...undated,
        long_enough: false,
        visit: null,
      });
      assert.equal(data.type, 'litterbox_use');
      assert.equal('time_uncertain' in data && data.time_uncertain, true);
    });

    it('marks the time of maintenance as uncertain', async () => {
      const data = await stored(weights, {
        ...undated,
        visit: null,
        box: scoop,
      });
      assert.equal(data.type, 'litterbox_maintenance');
      assert.equal('time_uncertain' in data && data.time_uncertain, true);
    });

    it('says nothing about a record that carries its time', async () => {
      const data = await stored(weights, {});
      assert.equal('time_uncertain' in data, false);
    });
  });

  describe('records from a device that has no clock, delivered together', () => {
    const undated = { id: 0, clock_valid: false };
    const HOURS_LATER = () => new Date(Date.now() + 6 * 3_600_000);
    /** Visits a few seconds apart in length, as a broker's queue hands them over. */
    const burst = [0, 10, 100].map((extra) =>
      frameFor([...weights, ...Array<number>(extra).fill(30)], undated),
    );
    const deliver = async (
      records: ReturnType<typeof frameFor>[],
      receivedAt?: Date,
    ) => {
      const outcomes: string[] = [];
      for (const { bytes, frame } of records) {
        outcomes.push(await tracker.ingestFrame(frame, bytes, receivedAt));
      }
      return outcomes;
    };

    it('records each of them', async () => {
      await deliver(burst);

      assert.equal((await deviceEvents()).length, 3);
    });

    it('records each once when they are delivered again', async () => {
      await deliver(burst);

      const again = await deliver(burst);
      const later = await deliver(burst, HOURS_LATER());

      assert.deepEqual([...again, ...later], Array(6).fill('duplicate'));
      assert.equal((await deviceEvents()).length, 3);
    });

    it('records the dated visit that began as the held one arrived', async () => {
      const receivedAt = new Date((VISIT_ID + 20) * 1000);
      await deliver([burst[0]], receivedAt);
      const next = frameFor(weights);

      assert.deepEqual(await deliver([next, next]), [
        'recorded_visit',
        'duplicate',
      ]);
      assert.equal((await deviceEvents()).length, 2);
    });

    it('records a visit another box has the same verdict for', async () => {
      const lossy = frameFor(weights, {
        ...undated,
        samples: weights.length,
        long_enough: false,
        stored: weights.length - 1,
      });
      await scoredElsewhere(lossy);

      assert.deepEqual(await deliver([lossy]), ['recorded_activity']);
    });

    /** Another box's event that took only this record's verdict. */
    const scoredElsewhere = async ({ frame }: ReturnType<typeof frameFor>) => {
      const account = await insertProviderAccount(ctx.db, {
        provider: 'esphome',
      });
      const other = await insertDevice(ctx.db, {
        provider_account_id: account.id,
        external_id: 'other box',
      });
      await ctx.db
        .insertInto('event')
        .values({
          device_id: other.id,
          caused_by: 'unknown',
          timestamp: new Date(),
          recorded_at: new Date(),
          data: {
            type: 'litterbox_use',
            elimination_type: 'urination',
            duration: 20,
            device_verdict: deviceVerdictOf(frame),
          },
          raw_data: Buffer.from([2]),
          human_reviewed: false,
        })
        .execute();
    };

    it('records maintenance once when it is delivered again', async () => {
      const scoop = frameFor(weights, {
        ...undated,
        visit: null,
        box: { ...trailerFor(weights).box, kind: 'scoop' },
      });
      await deliver([scoop]);

      await deliver([scoop], HOURS_LATER());

      assert.equal((await deviceEvents()).length, 1);
    });

    it('leaves a later visit alone when a continuing record comes back', async () => {
      const continuing = frameFor([...weights.slice(0, -1), 75], {
        ...undated,
        continued: true,
      });
      const minutesLater = (minutes: number) =>
        new Date(Date.now() + minutes * 60_000);
      const waste = async () =>
        (await deviceEvents()).map(
          ({ data }) =>
            data.type === 'litterbox_use' && data.elimination_weight,
        );
      await deliver([continuing]);
      await deliver([burst[0]], minutesLater(10));
      const before = await waste();

      const outcomes = await deliver([continuing], minutesLater(20));

      assert.deepEqual(outcomes, ['duplicate']);
      assert.deepEqual(await waste(), before);
    });

    /** A long sit in parts, and an ordinary visit a minute long. */
    const onBox = (samples: number) => Array<number>(samples).fill(CAT_G);
    const finished = frameFor(
      [...weights, ...Array<number>(600 - weights.length).fill(30)],
      undated,
    );
    const firstHalf = frameFor([0, 0, ...onBox(2998)], undated);
    const stillSitting = frameFor(onBox(1200), {
      ...undated,
      continued: true,
    });
    const lastPart = frameFor([...onBox(200), ...Array<number>(100).fill(75)], {
      ...undated,
      continued: true,
    });
    /** The waste of each recorded visit, in the order they were stored. */
    const visitWaste = async () =>
      (
        await ctx.db
          .selectFrom('event')
          .select('data')
          .where('device_id', '=', deviceId)
          .where(
            sql<boolean>`json_extract(data, '$.device_verdict') is not null`,
          )
          .orderBy('id', 'asc')
          .execute()
      ).map(
        ({ data }) => data.type === 'litterbox_use' && data.elimination_weight,
      );

    it('gives a long sit its waste, and leaves the visit before it alone', async () => {
      await deliver([finished]);
      const [before] = await visitWaste();

      await deliver([firstHalf, lastPart]);

      assert.deepEqual(await visitWaste(), [before, 75]);
    });

    it('follows a sit of three parts back to its first', async () => {
      await deliver([finished]);
      const [before] = await visitWaste();

      await deliver([firstHalf, stillSitting, lastPart]);

      assert.deepEqual(await visitWaste(), [before, 75]);
    });

    it('patches nothing when the first part of a sit never arrived', async () => {
      await deliver([finished]);
      const before = await visitWaste();

      await deliver([lastPart]);

      assert.deepEqual(await visitWaste(), before);
    });

    /** A native session that has just ended and been scored. */
    const scoredNativeSession = async () => {
      runNativeSession(Date.now() - weights.length * 100);
      await sleep(FRAME_WAIT_MS * 3);
      assert.equal((await deviceEvents()).length, 1);
    };

    for (const [samples, overrides] of [
      ['all of its samples', {}],
      ['lost samples', { long_enough: false, stored: weights.length - 1 }],
    ] as const) {
      it(`attaches a record with ${samples} to the native session, once`, async () => {
        await scoredNativeSession();
        const record = frameFor(weights, {
          ...undated,
          samples: weights.length,
          ...overrides,
        });

        const first = await deliver([record]);
        const later = await deliver([record], HOURS_LATER());

        assert.deepEqual(
          [...first, ...later],
          ['attached_to_existing', 'duplicate'],
        );
        assert.equal((await deviceEvents()).length, 1);
      });
    }
  });

  it('prefers the device record over native scoring', async () => {
    runNativeSession(VISIT_ID * 1000 + 500);
    const { bytes, frame } = frameFor(weights);
    assert.equal(await tracker.ingestFrame(frame, bytes), 'recorded_visit');
    await sleep(FRAME_WAIT_MS * 3);

    const events = await deviceEvents();
    assert.equal(events.length, 1);
    const [visit] = events;
    assert.equal(visit.timestamp.getTime(), VISIT_ID * 1000);
    assert.equal(visit.pet_id, petId);
    assert.equal(visit.data.type, 'litterbox_use');
    if (visit.data.type !== 'litterbox_use') return;
    assert.equal(visit.data.elimination_type, 'urination');
    assert.equal(visit.data.elimination_weight, 30);
    assert.equal(visit.data.sample_rate_hz, 10);
    assert.deepEqual(visit.data.device_verdict, {
      visit_id: VISIT_ID,
      elimination_type: 'urination',
      cat_index: 0,
      cat_weight: CAT_G,
      waste_weight: 30,
      segments: [
        { state: 'entering', start: 0, end: 24 },
        {
          state: 'eliminating',
          start: 25,
          end: 145,
          elimination_type: 'urination',
        },
      ],
      firmware: 'CristianChelu.LitterboxMonitor esp32s3.hx711',
    });

    const raw = decodeLitterboxRawData(visit.raw_data!);
    assert.equal(raw?.version, 3);
    assert.equal(raw?.deviceVisit?.trailer.id, VISIT_ID);
    assert.equal(raw?.weights.length, weights.length);
  });

  describe('the state of the litter saved with a visit', () => {
    const DAY_S = 86_400;
    const nowS = () => Math.floor(Date.now() / 1000);
    /** Records a visit that ended `agoS` ago and returns what was saved with it. */
    const contextOf = async (agoS: number, clock_valid = true) => {
      const ended = nowS() - agoS;
      const { bytes, frame } = frameFor(weights, {
        id: ended,
        ended,
        clock_valid,
      });
      assert.equal(await tracker.ingestFrame(frame, bytes), 'recorded_visit');
      const raws = (await deviceEvents()).flatMap(({ raw_data }) => {
        const raw = raw_data && decodeLitterboxRawData(raw_data);
        return raw && raw.deviceVisit?.trailer.id === ended ? [raw] : [];
      });
      assert.equal(raws.length, 1);
      return raws[0].context;
    };
    const maintenance = (
      maintenance_type: 'scoop' | 'deep_clean',
      atS: number,
    ) =>
      ctx.db
        .insertInto('event')
        .values({
          pet_id: null,
          device_id: deviceId,
          parent_event_id: null,
          timestamp: new Date(atS * 1000),
          recorded_at: new Date(),
          data: { type: 'litterbox_maintenance', maintenance_type },
          raw_data: null,
          human_reviewed: false,
        })
        .execute();

    it('has what the box says now when the visit has just ended', async () => {
      const context = await contextOf(10);
      assert.equal(context.wasteWeight, 55);
      assert.equal(context.visitsSinceScoop, 2);
    });

    it('has nothing the box says now when the visit arrives late or undated', async () => {
      for (const context of [
        await contextOf(3600),
        await contextOf(10, false),
      ]) {
        assert.equal(context.wasteWeight, undefined);
        assert.equal(context.visitsSinceScoop, undefined);
      }
    });

    it('does not count what happened after a visit that arrives late', async () => {
      await insertLitterboxEvent(ctx.db, {
        pet_id: petId,
        device_id: deviceId,
        timestamp: new Date((nowS() - 7200) * 1000),
      });
      await maintenance('deep_clean', nowS() - 3 * DAY_S);
      await maintenance('scoop', nowS() - 1800);
      await maintenance('deep_clean', nowS() - 1700);
      await insertLitterboxEvent(ctx.db, {
        pet_id: petId,
        device_id: deviceId,
        timestamp: new Date((nowS() - 600) * 1000),
      });

      const context = await contextOf(3600);
      assert.equal(context.urinationsSinceScoop, 1);
      assert.equal(context.daysSinceDeepClean, 2);
    });
  });

  it('records the visit from a record alone, with no native session', async () => {
    const { bytes, frame } = frameFor(weights);
    assert.equal(await tracker.ingestFrame(frame, bytes), 'recorded_visit');
    assert.equal((await deviceEvents()).length, 1);
  });

  it('dates a record by its end, not by an id that is not a timestamp', async () => {
    // Firmware before the fix sent millis() since boot as the id.
    runNativeSession(VISIT_ID * 1000 + 500);
    const { bytes, frame } = frameFor(weights, { id: 516_995 });
    assert.equal(await tracker.ingestFrame(frame, bytes), 'recorded_visit');
    await sleep(FRAME_WAIT_MS * 3);

    const events = await deviceEvents();
    assert.equal(events.length, 1);
    assert.equal(events[0].timestamp.getTime(), VISIT_ID * 1000);
  });

  it('attaches a late record to the natively scored visit', async () => {
    runNativeSession(VISIT_ID * 1000 + 500);
    await sleep(FRAME_WAIT_MS * 3);
    const before = await deviceEvents();
    assert.equal(before.length, 1);

    const { bytes, frame } = frameFor(weights);
    assert.equal(
      await tracker.ingestFrame(frame, bytes),
      'attached_to_existing',
    );

    const events = await deviceEvents();
    assert.equal(events.length, 1);
    assert.equal(events[0].id, before[0].id);
    assert.equal(events[0].raw_data?.[0], 3);
    assert.equal(
      events[0].data.type === 'litterbox_use' &&
        events[0].data.device_verdict?.visit_id,
      VISIT_ID,
    );
  });

  it('keeps the figures saved with the visit a late record attaches to', async () => {
    runNativeSession(VISIT_ID * 1000 + 500);
    await sleep(FRAME_WAIT_MS * 3);
    const { bytes, frame } = frameFor(weights);
    await tracker.ingestFrame(frame, bytes);

    const [{ raw_data }] = await deviceEvents();
    const saved = decodeLitterboxRawData(raw_data);
    assert.equal(saved?.version, 3);
    assert.equal(saved?.context.wasteWeight, 55);
    assert.equal(saved?.context.visitsSinceScoop, 2);
  });

  describe('what the box says it was measured with', () => {
    const calibration = {
      coefficient: -52830,
      tare: 100942,
      at: VISIT_ID - 86_400,
      zero_drift: null,
      trims: [1, 0.98, 1.02, 1],
    };
    const fw = {
      project: 'CristianChelu.LitterboxMonitor',
      version: 'esp32.hx711',
      build: '0123abcd',
    };
    const said = {
      provider: 'esphome',
      firmware: fw,
      calibration,
      settings: trailerFor(weights).config,
    };
    const { box } = trailerFor(weights);

    for (const [record, overrides, outcome] of [
      ['a visit', {}, 'recorded_visit'],
      ['a scoop', { box: { ...box, kind: 'scoop' } }, 'recorded_maintenance'],
      [
        'an unscored record',
        { long_enough: false, visit: null },
        'recorded_activity',
      ],
    ] as const) {
      it(`is kept with ${record}`, async () => {
        const { bytes, frame } = frameFor(weights, {
          calibration,
          fw,
          ...overrides,
        });
        assert.equal(await tracker.ingestFrame(frame, bytes), outcome);
        const [event] = await deviceEvents();
        assert.deepEqual(event.provider_data, said);
        assert.deepEqual(
          parseStoredEventProviderData(
            event.data.type as 'litterbox_use' | 'litterbox_maintenance',
            event.provider_data,
          ),
          said,
        );
      });
    }

    it('is added when a late record attaches to a scored visit', async () => {
      runNativeSession(VISIT_ID * 1000 + 500);
      await sleep(FRAME_WAIT_MS * 3);
      assert.equal((await deviceEvents())[0].provider_data, null);

      const { bytes, frame } = frameFor(weights, { calibration, fw });
      assert.equal(
        await tracker.ingestFrame(frame, bytes),
        'attached_to_existing',
      );
      assert.deepEqual((await deviceEvents())[0].provider_data, said);
    });

    it('leaves out what older firmware does not say', async () => {
      const { bytes, frame } = frameFor(weights);
      await tracker.ingestFrame(frame, bytes);
      assert.deepEqual((await deviceEvents())[0].provider_data, {
        provider: 'esphome',
        firmware: trailerFor(weights).fw,
        settings: trailerFor(weights).config,
      });
    });
  });

  it('attaches a late record to the nearest of two close visits', async () => {
    runNativeSession(VISIT_ID * 1000 - 29_000);
    await sleep(FRAME_WAIT_MS * 3);
    runNativeSession(VISIT_ID * 1000 + 500);
    await sleep(FRAME_WAIT_MS * 3);
    const before = await deviceEvents();
    assert.equal(before.length, 2);

    const { bytes, frame } = frameFor(weights);
    assert.equal(
      await tracker.ingestFrame(frame, bytes),
      'attached_to_existing',
    );

    const [earlier, later] = await deviceEvents();
    assert.equal(earlier.raw_data?.[0], 2);
    assert.equal(later.id, before[1].id);
    assert.equal(later.raw_data?.[0], 3);
  });

  it('a record arriving mid native scoring attaches instead of doubling', async () => {
    runNativeSession(VISIT_ID * 1000 + 500);
    await sleep(FRAME_WAIT_MS + 20);
    const { bytes, frame } = frameFor(weights);
    assert.equal(
      await tracker.ingestFrame(frame, bytes),
      'attached_to_existing',
    );
    assert.equal((await deviceEvents()).length, 1);
  });

  it('ignores a record it has already stored', async () => {
    const { bytes, frame } = frameFor(weights);
    await tracker.ingestFrame(frame, bytes);
    assert.equal(await tracker.ingestFrame(frame, bytes), 'duplicate');
    assert.equal((await deviceEvents()).length, 1);
  });

  it('records a visit that starts within the slack of one already recorded', async () => {
    const first = frameFor(weights.slice(0, 110), {
      visit: { ...trailerFor(weights).visit!, type: 'no_elimination' },
    });
    assert.equal(
      await tracker.ingestFrame(first.frame, first.bytes),
      'recorded_visit',
    );

    const secondId = VISIT_ID + 27;
    runNativeSession(secondId * 1000 + 500);
    const second = frameFor(weights, {
      id: secondId,
      ended: secondId + Math.round(weights.length / 10),
    });
    assert.equal(
      await tracker.ingestFrame(second.frame, second.bytes),
      'recorded_visit',
    );
    await sleep(FRAME_WAIT_MS * 3);

    const events = await deviceEvents();
    assert.deepEqual(
      events.map(
        (event) =>
          event.data.type === 'litterbox_use' &&
          event.data.device_verdict?.visit_id,
      ),
      [VISIT_ID, secondId],
    );
  });

  it('records maintenance that follows a recorded visit within the slack', async () => {
    const visit = frameFor(weights);
    await tracker.ingestFrame(visit.frame, visit.bytes);

    const scoopId = VISIT_ID + 20;
    const scoop = frameFor(
      weights.map((w) => w - 100),
      {
        id: scoopId,
        ended: scoopId + Math.round(weights.length / 10),
        visit: null,
        box: {
          ...trailerFor(weights).box,
          kind: 'scoop',
          level: 3000,
          box: 1500,
          scooped: true,
        },
      },
    );
    assert.equal(
      await tracker.ingestFrame(scoop.frame, scoop.bytes),
      'recorded_maintenance',
    );
    assert.equal((await deviceEvents()).length, 2);
  });

  it('a record from a device without a clock still matches by time', async () => {
    const { bytes, frame } = frameFor(weights, { id: 0 });
    await tracker.ingestFrame(frame, bytes);
    assert.equal(await tracker.ingestFrame(frame, bytes), 'duplicate');
    assert.equal((await deviceEvents()).length, 1);
  });

  it('records box maintenance from the device box verdict', async () => {
    const scoop = frameFor(
      weights.map((w) => w - 100),
      {
        visit: null,
        box: {
          kind: 'scoop',
          level: 3000,
          added: 0,
          box: 1500,
          zero_valid: true,
          zero: 2,
          absent: false,
          scooped: true,
        },
      },
    );
    assert.equal(
      await tracker.ingestFrame(scoop.frame, scoop.bytes),
      'recorded_maintenance',
    );

    const topUp = frameFor(weights, {
      id: VISIT_ID + 3600,
      ended: VISIT_ID + 3660,
      visit: null,
      box: {
        kind: 'top_up',
        level: 3400,
        added: 412.4,
        box: 1500,
        zero_valid: false,
        zero: 0,
        absent: false,
        scooped: false,
      },
    });
    assert.equal(
      await tracker.ingestFrame(topUp.frame, topUp.bytes),
      'recorded_maintenance',
    );

    const events = await deviceEvents();
    assert.deepEqual(
      events.map((event) => event.data),
      [
        { type: 'litterbox_maintenance', maintenance_type: 'scoop' },
        {
          type: 'litterbox_maintenance',
          maintenance_type: 'litter_addition',
          litter_amount: 412,
        },
      ],
    );
  });

  it('records a lifted box as maintenance with its samples', async () => {
    const { bytes, frame } = frameFor(
      weights.map(() => -9300),
      {
        visit: null,
        box: {
          kind: 'lifted',
          level: 4600,
          added: 0,
          box: 0,
          zero_valid: false,
          zero: 0,
          absent: true,
          scooped: false,
        },
      },
    );
    assert.equal(
      await tracker.ingestFrame(frame, bytes),
      'recorded_maintenance',
    );

    const [event] = await deviceEvents();
    assert.deepEqual(event.data, {
      type: 'litterbox_maintenance',
      maintenance_type: 'lifted',
    });
    assert.equal(
      decodeLitterboxRawData(event.raw_data)?.weights.length,
      weights.length,
    );
  });

  it('keeps a record too short to be a visit, unscored and unattributed', async () => {
    const { bytes, frame } = frameFor(weights.slice(0, 40), {
      visit: null,
      long_enough: false,
    });
    assert.equal(await tracker.ingestFrame(frame, bytes), 'recorded_activity');

    const [event] = await deviceEvents();
    assert.equal(event.pet_id, null);
    assert.equal(
      event.data.type === 'litterbox_use' && event.data.elimination_type,
      'no_elimination',
    );
    assert.equal(decodeLitterboxRawData(event.raw_data)?.weights.length, 40);
  });

  it('ignores a short record it has already stored', async () => {
    const { bytes, frame } = frameFor(weights.slice(0, 40), {
      visit: null,
      long_enough: false,
    });
    await tracker.ingestFrame(frame, bytes);
    assert.equal(await tracker.ingestFrame(frame, bytes), 'duplicate');
    assert.equal((await deviceEvents()).length, 1);
  });

  it('a continued record supplies the waste of the visit it continues', async () => {
    // The cat sat through the device timeout: the record closes with it
    // still on the scale.
    const sitting = frameFor([...weights.slice(0, 150), CAT_G, CAT_G, CAT_G]);
    assert.equal(
      await tracker.ingestFrame(sitting.frame, sitting.bytes),
      'recorded_visit',
    );
    let [visit] = await deviceEvents();
    assert.equal(
      visit.data.type === 'litterbox_use' && visit.data.elimination_weight,
      0,
    );

    const leaving = frameFor([CAT_G, CAT_G, 2000, 400, 31, 31, 31], {
      id: VISIT_ID + 130,
      ended: VISIT_ID + 145,
      duration: 15,
      continued: true,
      visit: null,
    });
    assert.equal(
      await tracker.ingestFrame(leaving.frame, leaving.bytes),
      'patched_continued',
    );

    [visit] = await deviceEvents();
    assert.equal(
      visit.data.type === 'litterbox_use' && visit.data.elimination_weight,
      31,
    );
  });

  it('keeps the samples of a continued record beside the visit it patches', async () => {
    const sitting = frameFor([...weights.slice(0, 150), CAT_G, CAT_G, CAT_G]);
    await tracker.ingestFrame(sitting.frame, sitting.bytes);
    const leaving = frameFor([CAT_G, CAT_G, 2000, 400, 31, 31, 31], {
      id: VISIT_ID + 130,
      ended: VISIT_ID + 145,
      duration: 15,
      continued: true,
      visit: null,
    });
    await tracker.ingestFrame(leaving.frame, leaving.bytes);

    const events = await deviceEvents();
    assert.equal(events.length, 2);
    assert.equal(events[1].pet_id, null);
    assert.deepEqual(decodeLitterboxRawData(events[1].raw_data)?.weights, [
      CAT_G,
      CAT_G,
      2000,
      400,
      31,
      31,
      31,
    ]);
  });

  it('cancels native scoring only for the session the record covers', async () => {
    // An old record, replayed from the device journal, must not silence a
    // session that started an hour later.
    runNativeSession((VISIT_ID + 3600) * 1000);
    const stale = frameFor(weights);
    await tracker.ingestFrame(stale.frame, stale.bytes);
    await sleep(FRAME_WAIT_MS * 3);

    const events = await deviceEvents();
    assert.equal(events.length, 2);
    assert.deepEqual(
      events.map((event) => event.timestamp.getTime()),
      [VISIT_ID * 1000, (VISIT_ID + 3600) * 1000],
    );
  });

  it('keeps the weight measurement it derives under the visit', async () => {
    const { bytes, frame } = frameFor(weights);
    await tracker.ingestFrame(frame, bytes);
    const children = await ctx.db
      .selectFrom('event')
      .select(['pet_id', 'data'])
      .where('device_id', '=', deviceId)
      .where('parent_event_id', 'is not', null)
      .where('type', '=', 'weight_measurement')
      .execute();
    assert.equal(children.length, 1);
    assert.equal(children[0].pet_id, petId);
  });

  /** A record with a device verdict that is still no visit to judge. */
  const refusedFrame = (grams: number[], id = VISIT_ID) =>
    frameFor(grams, {
      id,
      ended: id + Math.round(grams.length / 10),
      box: { ...trailerFor(grams).box, low_end: true },
    });

  it('attaches a late refused record with a verdict to the natively scored visit', async () => {
    runNativeSession(VISIT_ID * 1000 + 500);
    await sleep(FRAME_WAIT_MS * 3);
    const [scored] = await deviceEvents();

    const { bytes, frame } = refusedFrame(weights);
    assert.equal(
      await tracker.ingestFrame(frame, bytes),
      'attached_to_existing',
    );
    assert.equal(await tracker.ingestFrame(frame, bytes), 'duplicate');

    const events = await deviceEvents();
    assert.equal(events.length, 1);
    assert.equal(events[0].raw_data?.[0], 3);
    assert.ok(events[0].data.type === 'litterbox_use');
    const { device_verdict, ...judged } = events[0].data;
    assert.equal(device_verdict?.visit_id, VISIT_ID);
    assert.deepEqual(judged, scored.data);
  });

  it('keeps a complete native trace when the refused record lost samples', async () => {
    runNativeSession(VISIT_ID * 1000 + 500);
    await sleep(FRAME_WAIT_MS * 3);
    const [scored] = await deviceEvents();

    const { bytes, frame } = frameFor(weights, {
      samples: weights.length + 100,
    });
    assert.equal(
      await tracker.ingestFrame(frame, bytes),
      'attached_to_existing',
    );
    assert.equal(await tracker.ingestFrame(frame, bytes), 'duplicate');

    const [event, ...rest] = await deviceEvents();
    assert.equal(rest.length, 0);
    assert.deepEqual(event.raw_data, scored.raw_data);
    assert.ok(event.data.type === 'litterbox_use');
    assert.equal(event.data.device_verdict?.visit_id, VISIT_ID);

    // The verdict still names the record, so another one close by is its own.
    const next = frameFor(weights, {
      id: VISIT_ID + 20,
      ended: VISIT_ID + 20 + Math.round(weights.length / 10),
    });
    assert.equal(
      await tracker.ingestFrame(next.frame, next.bytes),
      'recorded_visit',
    );
  });

  it('ignores a refused record with a verdict that it has kept unscored', async () => {
    const { bytes, frame } = refusedFrame(weights);
    assert.equal(await tracker.ingestFrame(frame, bytes), 'recorded_activity');
    assert.equal(await tracker.ingestFrame(frame, bytes), 'duplicate');

    const [event, ...rest] = await deviceEvents();
    assert.equal(rest.length, 0);
    assert.equal(
      event.data.type === 'litterbox_use' && event.data.device_verdict,
      undefined,
    );
  });

  it('stores no waste for an unscored record that ends with the cat inside', async () => {
    const { bytes, frame } = refusedFrame([...weights.slice(0, 150), CAT_G]);
    await tracker.ingestFrame(frame, bytes);

    const [event] = await deviceEvents();
    assert.equal(
      event.data.type === 'litterbox_use' && event.data.elimination_weight,
      0,
    );
  });

  const continuation = (id: number, grams: number[]) =>
    frameFor(grams, {
      id,
      ended: id + 15,
      duration: 15,
      continued: true,
      visit: null,
    });

  const storedWaste = async () =>
    (await deviceEvents()).map(
      (event) =>
        event.data.type === 'litterbox_use' && event.data.elimination_weight,
    );

  it('does not patch an earlier visit when the continued one was kept unscored', async () => {
    const visit = frameFor(weights);
    await tracker.ingestFrame(visit.frame, visit.bytes);
    const firstHalf = refusedFrame(
      [...weights.slice(0, 150), CAT_G],
      VISIT_ID + 600,
    );
    await tracker.ingestFrame(firstHalf.frame, firstHalf.bytes);

    const leaving = continuation(VISIT_ID + 730, [CAT_G, 400, 55, 55, 55]);
    assert.equal(
      await tracker.ingestFrame(leaving.frame, leaving.bytes),
      'recorded_activity',
    );
    assert.deepEqual(await storedWaste(), [30, 0, 55]);
  });

  it('patches the visit through a chain of continued records', async () => {
    const sitting = frameFor([...weights.slice(0, 150), CAT_G, CAT_G, CAT_G]);
    await tracker.ingestFrame(sitting.frame, sitting.bytes);
    const stillSitting = continuation(VISIT_ID + 130, [CAT_G, CAT_G, CAT_G]);
    await tracker.ingestFrame(stillSitting.frame, stillSitting.bytes);

    const leaving = continuation(VISIT_ID + 260, [CAT_G, 400, 31, 31, 31]);
    assert.equal(
      await tracker.ingestFrame(leaving.frame, leaving.bytes),
      'patched_continued',
    );
    assert.equal((await storedWaste())[0], 31);
  });

  /** A visit whose record closed with the cat still inside. */
  const sitThroughTimeout = async () => {
    const sitting = frameFor([...weights.slice(0, 150), CAT_G, CAT_G, CAT_G]);
    await tracker.ingestFrame(sitting.frame, sitting.bytes);
  };

  describe('a split visit of a cat judged by length', () => {
    before(() => savePetRules(ctx.db, petId, DURATION_CAT_RULES));
    after(() =>
      ctx.db
        .deleteFrom('litterbox_pet_rules')
        .where('pet_id', '=', petId)
        .execute(),
    );

    /** Squatted, then sat on until the device closed the record. */
    const squatAndStay = async () => {
      const inside = weights.slice(0, 230);
      const { bytes, frame } = frameFor([...inside, CAT_G, CAT_G, CAT_G]);
      await tracker.ingestFrame(frame, bytes);
    };

    const firstHalf = async () => {
      const [{ data, pet_id }] = await deviceEvents();
      assert.ok(data.type === 'litterbox_use');
      assert.equal(pet_id, petId);
      return [data.elimination_type, data.elimination_weight];
    };

    it('is judged once its waste is known, and the same when scored again', async () => {
      await squatAndStay();
      assert.deepEqual(await firstHalf(), ['no_elimination', 0]);
      const leaving = continuation(VISIT_ID + 130, [CAT_G, 400, 31, 31, 31]);
      await tracker.ingestFrame(leaving.frame, leaving.bytes);
      assert.deepEqual(await firstHalf(), ['urination', 31]);

      await reidentifyLitterboxVisits(ctx.db, deviceId, new Date(0));
      assert.deepEqual(await firstHalf(), ['urination', 31]);
    });

    it('stays no elimination when nothing was left', async () => {
      await squatAndStay();
      const leaving = continuation(VISIT_ID + 130, [CAT_G, 400, 0, 0, 0]);
      await tracker.ingestFrame(leaving.frame, leaving.bytes);
      assert.deepEqual(await firstHalf(), ['no_elimination', 0]);
    });

    it('keeps the type a person gave it', async () => {
      await squatAndStay();
      const [visit] = await deviceEvents();
      assert.ok(visit.data.type === 'litterbox_use');
      await ctx.db
        .updateTable('event')
        .set({
          data: { ...visit.data, elimination_type: 'defecation' },
          human_reviewed: true,
        })
        .where('id', '=', visit.id)
        .execute();
      const leaving = continuation(VISIT_ID + 130, [CAT_G, 400, 31, 31, 31]);
      await tracker.ingestFrame(leaving.frame, leaving.bytes);
      assert.deepEqual(await firstHalf(), ['defecation', 31]);
    });
  });

  it('never takes the weight of a cat that is still inside for waste', async () => {
    await sitThroughTimeout();
    const stillSitting = continuation(VISIT_ID + 130, [CAT_G, CAT_G, CAT_G]);
    await tracker.ingestFrame(stillSitting.frame, stillSitting.bytes);

    assert.deepEqual(await storedWaste(), [0, 0]);
  });

  it('leaves the lid and a recovered level out of the waste a continued record brings', async () => {
    await sitThroughTimeout();
    const box = {
      ...trailerFor(weights).box,
      lid_delta: 491,
      recovered_g: 200,
    };
    const leaving = frameFor([CAT_G, 900, 722, 722, 722], {
      id: VISIT_ID + 130,
      ended: VISIT_ID + 145,
      duration: 15,
      continued: true,
      visit: null,
      box,
    });
    await tracker.ingestFrame(leaving.frame, leaving.bytes);

    assert.deepEqual(await storedWaste(), [31, 31]);
  });

  it('keeps what a person corrected when a continued record is delivered again', async () => {
    await sitThroughTimeout();
    const leaving = continuation(VISIT_ID + 130, [CAT_G, 400, 31, 31, 31]);
    await tracker.ingestFrame(leaving.frame, leaving.bytes);
    const [visit] = await deviceEvents();
    assert.ok(visit.data.type === 'litterbox_use');
    await ctx.db
      .updateTable('event')
      .set({
        data: { ...visit.data, elimination_weight: 45 },
        human_reviewed: true,
      })
      .where('id', '=', visit.id)
      .execute();

    await tracker.ingestFrame(leaving.frame, leaving.bytes);

    assert.deepEqual(await storedWaste(), [45, 31]);
  });

  it('stores a visit and its weight together or not at all', async () => {
    await sql`create trigger refuse_weight before insert on event
      when json_extract(new.data, '$.type') = 'weight_measurement'
      begin select raise(abort, 'disk full'); end`.execute(ctx.db);
    const { bytes, frame } = frameFor(weights);
    await assert.rejects(tracker.ingestFrame(frame, bytes));
    await sql`drop trigger refuse_weight`.execute(ctx.db);

    assert.equal(await tracker.ingestFrame(frame, bytes), 'recorded_visit');

    const weighIns = await ctx.db
      .selectFrom('event')
      .select('id')
      .where('type', '=', 'weight_measurement')
      .where('parent_event_id', 'is not', null)
      .execute();
    assert.equal(weighIns.length, 1);
  });

  it('serves a visit judged under limits that were later tightened', async () => {
    const { bytes, frame } = frameFor(weights);
    await tracker.ingestFrame(frame, bytes);
    const [visit] = await deviceEvents();
    assert.ok(visit.data.type === 'litterbox_use' && visit.data.analysis);
    const { analysis } = visit.data;
    await ctx.db
      .updateTable('event')
      .set({
        data: {
          ...visit.data,
          analysis: {
            ...analysis,
            box: { ...analysis.box, wobble_threshold_g: 500, min_still_s: 90 },
          },
        },
      })
      .where('id', '=', visit.id)
      .execute();

    const app = await createTestApp(ctx, {
      integrationManager: createTestIntegrationManager(ctx.db),
    });
    try {
      const res = await app.inject({ url: `/api/events/${visit.id}` });
      assert.equal(res.statusCode, 200, res.body);
    } finally {
      await app.close();
    }
  });

  describe('with a second cat of nearly the same weight', () => {
    let twinId: number;

    before(async () => {
      twinId = (await insertPet(ctx.db, { name: 'Twin' })).id;
    });

    const weighTwin = (weight: number) =>
      insertWeightMeasurementEvent(ctx.db, {
        pet_id: twinId,
        weight,
        timestamp: new Date((VISIT_ID - 86_400) * 1000),
      });

    const recordedVisit = async () => {
      const { bytes, frame } = frameFor(weights);
      await tracker.ingestFrame(frame, bytes);
      const [visit] = await deviceEvents();
      assert.ok(visit);
      const weight = await ctx.db
        .selectFrom('event')
        .select(['pet_id', 'data'])
        .where('parent_event_id', '=', visit.id)
        .executeTakeFirst();
      return { visit, weight };
    };

    it('names nobody, and files the weight under nobody', async () => {
      await weighTwin(CAT_G + 60);
      const { visit, weight } = await recordedVisit();

      assert.equal(visit.pet_id, null);
      assert.equal(visit.caused_by, 'unknown');
      assert.ok(weight);
      assert.equal(weight.pet_id, null);
    });

    it('gives the visit and its weight to the cat the camera names', async () => {
      await weighTwin(CAT_G + 60);
      const { visit } = await recordedVisit();
      await recordIdentification(
        ctx.db,
        visit.id,
        {
          pet_id: twinId,
          caused_by: 'pet',
          pet_name: 'Twin',
          raw_response: 'Twin',
        },
        'mock-model',
      );

      const named = await ctx.db
        .selectFrom('event')
        .select(['type', 'pet_id', 'attributed_by'])
        .where('device_id', '=', deviceId)
        .orderBy('id')
        .execute();
      assert.deepEqual(named, [
        { type: 'litterbox_use', pet_id: twinId, attributed_by: 'recognizer' },
        {
          type: 'weight_measurement',
          pet_id: twinId,
          attributed_by: 'recognizer',
        },
      ]);
    });

    it('still names the cat when the other is further than a day’s swing', async () => {
      await weighTwin(CAT_G + 400);
      const { visit } = await recordedVisit();

      assert.equal(visit.pet_id, petId);
    });
  });
});
