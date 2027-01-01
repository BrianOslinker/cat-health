import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { addDays, subDays, subHours, subMinutes } from 'date-fns';
import type { Kysely } from 'kysely';
import { decodeLitterboxRawData, encodeLitterboxRawData } from 'shared';
import sharp from 'sharp';

import type { Database } from '../../database/index.ts';
import { attributionColumns } from '../../domain/eventAttribution.ts';
import { getMediaPath } from '../../mediaPaths.ts';
import { generateDemoVisit } from '../seed-demo/generateVisit.ts';
import { runSeedDemo } from '../seed-demo/insert.ts';
import { HEALTHY_WEIGHT_GRAMS, pseudoRand } from '../seed-demo/metrics.ts';
import type { Scene } from './scenes.ts';

const DAYS = 150;
/**
 * The seed makes Biscuit ill over its last 7 days. Put off by this many, he stays
 * well, and both cats have been to a box today.
 */
const WELL_DAYS = 12;
/** The seed feeds more than the band allows; a day when all is well fits in it. */
const WELL_MEAL_SHARE = 0.82;
/** Pepper's slow loss: this share of her weight, over this many days up to now. */
const PEPPER_LOSS = { share: 0.075, days: 100 } as const;
/** Her extra pees began this many days ago. */
const PEPPER_MORE_PEES_DAYS = 56;
const BATTERY_DAYS = 45;
const DAY_MS = 86_400_000;

export interface DemoHousehold {
  biscuit: number;
  pepper: number;
  mainsBox: number;
  batteryBox: number;
}

/**
 * The seeded household, given a longer past and the things the litter box view
 * looks for: a second box on a battery and, where the scene wants them, Biscuit with
 * an acute problem on top of a diet, Pepper changing slowly over months, and the
 * battery box's scale misbehaving.
 */
export async function buildDemoHousehold(
  db: Kysely<Database>,
  { catsAreIll, scaleIsUnsteady }: Scene,
  addBatteryBox: () => Promise<number>,
): Promise<DemoHousehold> {
  const now = new Date();
  const days = catsAreIll ? DAYS : DAYS + WELL_DAYS;
  const seeded = await runSeedDemo(db, { days, prefix: '' });
  const idOf = (rows: Array<{ key: string; id: number }>, key: string) => {
    const row = rows.find((candidate) => candidate.key === key);
    if (!row) throw new Error(`The demo seed made no ${key}`);
    return row.id;
  };
  const household: DemoHousehold = {
    biscuit: idOf(seeded.pets, 'uti'),
    pepper: idOf(seeded.pets, 'healthy'),
    mainsBox: idOf(seeded.devices, 'litterbox'),
    batteryBox: await addBatteryBox(),
  };

  if (!catsAreIll) {
    await postponeIllness(db, household);
    await trimMeals(db);
  }
  await tidySeed(db, now);
  await nameCats(db, household);
  await nameDevices(db, household, now);
  if (catsAreIll) await addPeppersExtraPees(db, household, now);
  await slimPepper(db, household, now, catsAreIll ? PEPPER_LOSS.share : 0);
  await shareVisits(db, household);
  if (catsAreIll) await addUnmatchedVisit(db, household, now);
  if (scaleIsUnsteady) await shakeScale(db, household, now);
  await fillBatteryHistory(db, household, now);
  return household;
}

/**
 * Everything of Biscuit's happens days later, so his illness is still to come
 * and `tidySeed` drops it. It also takes him off Pepper's days, which the seed
 * plans alike.
 */
async function postponeIllness(
  db: Kysely<Database>,
  { biscuit }: DemoHousehold,
): Promise<void> {
  const rows = await db
    .selectFrom('event')
    .select(['id', 'timestamp', 'raw_data'])
    .where('pet_id', '=', biscuit)
    .execute();
  for (const { id, timestamp: planned, raw_data } of rows) {
    const timestamp = addDays(planned, WELL_DAYS);
    const trace = decodeLitterboxRawData(raw_data);
    await db
      .updateTable('event')
      .set({
        timestamp,
        raw_data:
          trace &&
          Buffer.from(
            encodeLitterboxRawData({
              ...trace,
              version: 2,
              sampleOffsetsMs: trace.sampleOffsetsMs ?? [],
              startTimeMs: timestamp.getTime(),
            }),
          ),
      })
      .where('id', '=', id)
      .execute();
  }
}

async function trimMeals(db: Kysely<Database>): Promise<void> {
  const meals = await db
    .selectFrom('event')
    .select(['id', 'data'])
    .where('type', '=', 'food_intake')
    .execute();
  for (const { id, data } of meals) {
    if (data.type !== 'food_intake' || !data.amount) continue;
    const amount = Math.round(data.amount * WELL_MEAL_SHARE);
    const share = amount / data.amount;
    const nutrients = Object.fromEntries(
      Object.entries(data.nutrients ?? {}).map(([name, value]) => [
        name,
        value * share,
      ]),
    );
    await db
      .updateTable('event')
      .set({ data: { ...data, amount, nutrients } })
      .where('id', '=', id)
      .execute();
  }
}

/**
 * The seed moves whatever the day has not reached yet to half an hour ago, all
 * at once, and has a feeder no provider drives; its meals stay without it.
 */
async function tidySeed(db: Kysely<Database>, now: Date): Promise<void> {
  await db
    .deleteFrom('event')
    .where('timestamp', '>', subMinutes(now, 32))
    .execute();
  const feeder = await db
    .selectFrom('device')
    .select('id')
    .where('type', '=', 'feeder')
    .executeTakeFirstOrThrow();
  await db
    .updateTable('event')
    .set({ device_id: null })
    .where('device_id', '=', feeder.id)
    .execute();
  await db.deleteFrom('device').where('id', '=', feeder.id).execute();
}

const PORTRAITS = fileURLToPath(new URL('./portraits/', import.meta.url));

/** The seed's cats look like somebody's own, so these get other names and drawn portraits. */
async function nameCats(
  db: Kysely<Database>,
  { biscuit, pepper }: DemoHousehold,
): Promise<void> {
  for (const [id, name] of [
    [biscuit, 'Biscuit'],
    [pepper, 'Pepper'],
  ] as const) {
    await db
      .updateTable('pet')
      .set({ name, breed: 'European Shorthair' })
      .where('id', '=', id)
      .execute();
    await sharp(path.join(PORTRAITS, `${name.toLowerCase()}.svg`))
      .webp()
      .toFile(path.join(getMediaPath(), 'pets', String(id), 'avatar_256.webp'));
  }
}

async function nameDevices(
  db: Kysely<Database>,
  { mainsBox, batteryBox }: DemoHousehold,
  now: Date,
): Promise<void> {
  const since = subDays(now, DAYS + 1).getTime();
  await db.updateTable('device').set({ created_at: since }).execute();
  await db
    .updateTable('provider_account')
    .set({ created_at: since, updated_at: since })
    .execute();
  for (const [id, name] of [
    [mainsBox, 'Hallway box'],
    [batteryBox, 'Bedroom box'],
  ] as const) {
    await db.updateTable('device').set({ name }).where('id', '=', id).execute();
  }
}

function pepperWeightG(at: Date, now: Date, share: number): number {
  const daysAgo = (now.getTime() - at.getTime()) / DAY_MS;
  const lost = Math.max(0, 1 - daysAgo / PEPPER_LOSS.days) * share;
  const wobble = (pseudoRand(at.getTime() / 60_000) - 0.5) * 50;
  return Math.round(HEALTHY_WEIGHT_GRAMS * (1 - lost) + wobble);
}

/** The seed sends both cats at the same minute; she goes this much sooner. */
const pepperTime = (planned: Date) =>
  subMinutes(
    planned,
    25 + Math.round(pseudoRand(planned.getTime() / 60_000) * 40),
  );

/** Every visit and weight of Pepper's, and the trace it was read from, follows the slow loss. */
async function slimPepper(
  db: Kysely<Database>,
  { pepper }: DemoHousehold,
  now: Date,
  share: number,
): Promise<void> {
  const rows = await db
    .selectFrom('event')
    .selectAll()
    .where('pet_id', '=', pepper)
    .where('type', 'in', ['litterbox_use', 'weight_measurement'])
    .execute();
  const visitWeights = new Map<number, number>();
  for (const { id, data, timestamp: planned } of rows) {
    if (data.type !== 'litterbox_use') continue;
    const timestamp = pepperTime(planned);
    const visit = pepperVisit(timestamp, pepperWeightG(timestamp, now, share), {
      eliminationType: data.elimination_type ?? 'no_elimination',
      grams: data.elimination_weight ?? 0,
      seconds: Math.max(4, (data.duration ?? 30) - 18),
    });
    visitWeights.set(id, visit.detectedCatWeightGrams);
    await db
      .updateTable('event')
      .set({ timestamp, data: visit.data, raw_data: visit.rawData })
      .where('id', '=', id)
      .execute();
  }
  for (const { id, data, timestamp: planned, ...row } of rows) {
    if (data.type !== 'weight_measurement') continue;
    const { parent_event_id: parent } = row;
    const timestamp = pepperTime(planned);
    const weight =
      (parent === null ? undefined : visitWeights.get(parent)) ??
      pepperWeightG(timestamp, now, share);
    await db
      .updateTable('event')
      .set({ timestamp, data: { ...data, weight } })
      .where('id', '=', id)
      .execute();
  }
}

function pepperVisit(
  at: Date,
  catWeightGrams: number,
  left: {
    eliminationType: Parameters<typeof generateDemoVisit>[1]['eliminationType'];
    grams: number;
    seconds: number;
  },
) {
  return generateDemoVisit(at, {
    eliminationType: left.eliminationType,
    catWeightGrams,
    eliminationWeightGrams: left.grams,
    eliminationActiveSeconds: left.seconds,
    straining: false,
    knownCatWeightsGrams: [catWeightGrams, 6300],
  });
}

async function addPeppersExtraPees(
  db: Kysely<Database>,
  { pepper, mainsBox }: DemoHousehold,
  now: Date,
): Promise<void> {
  for (let daysAgo = 1; daysAgo <= PEPPER_MORE_PEES_DAYS; daysAgo += 1) {
    if (pseudoRand(daysAgo * 7) > 0.9) continue;
    const at = subMinutes(
      subDays(now, daysAgo),
      Math.round(pseudoRand(daysAgo * 3) * 300),
    );
    const grams = 28 + Math.round(pseudoRand(daysAgo * 5) * 24);
    const visit = pepperVisit(at, pepperWeightG(at, now, PEPPER_LOSS.share), {
      eliminationType: 'urination',
      grams,
      seconds: 15 + Math.round(pseudoRand(daysAgo) * 8),
    });
    const { id } = await db
      .insertInto('event')
      .values({
        ...attributionColumns('pet', pepper, 'weight'),
        device_id: mainsBox,
        timestamp: at,
        recorded_at: at,
        data: visit.data,
        raw_data: visit.rawData,
        human_reviewed: false,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await db
      .insertInto('event')
      .values({
        parent_event_id: id,
        ...attributionColumns('pet', pepper, 'weight'),
        device_id: mainsBox,
        timestamp: at,
        recorded_at: at,
        data: {
          type: 'weight_measurement',
          weight: visit.detectedCatWeightGrams,
        },
        raw_data: null,
        human_reviewed: false,
      })
      .execute();
  }
}

/** Two visits in five go to the battery box, with the weights read there. */
async function shareVisits(
  db: Kysely<Database>,
  { mainsBox, batteryBox }: DemoHousehold,
): Promise<void> {
  const visits = await db
    .selectFrom('event')
    .select('id')
    .where('device_id', '=', mainsBox)
    .where('type', '=', 'litterbox_use')
    .execute();
  const moved = visits
    .map(({ id }) => id)
    .filter((id) => pseudoRand(id * 11) < 0.4);
  for (const id of moved) {
    await db
      .updateTable('event')
      .set({ device_id: batteryBox })
      .where((eb) => eb.or([eb('id', '=', id), eb('parent_event_id', '=', id)]))
      .execute();
  }
  const scoops = await db
    .selectFrom('event')
    .selectAll()
    .where('device_id', '=', mainsBox)
    .where('type', '=', 'litterbox_maintenance')
    .execute();
  for (const { timestamp, data } of scoops) {
    const at = new Date(timestamp.getTime() + 6 * 60_000);
    await db
      .insertInto('event')
      .values({
        pet_id: null,
        device_id: batteryBox,
        timestamp: at,
        recorded_at: at,
        data,
        raw_data: null,
        human_reviewed: false,
      })
      .execute();
  }
}

/** One pee between the two cats' weights, for the app to ask about. */
async function addUnmatchedVisit(
  db: Kysely<Database>,
  { mainsBox }: DemoHousehold,
  now: Date,
): Promise<void> {
  /* Old enough to be only on the details page, not on the Overview too. */
  const at = subHours(subDays(now, 9), 5);
  const visit = generateDemoVisit(at, {
    eliminationType: 'urination',
    catWeightGrams: 5250,
    eliminationWeightGrams: 41,
    eliminationActiveSeconds: 19,
    straining: false,
    knownCatWeightsGrams: [HEALTHY_WEIGHT_GRAMS, 6300],
  });
  await db
    .insertInto('event')
    .values({
      ...attributionColumns('unknown', null, null),
      device_id: mainsBox,
      timestamp: at,
      recorded_at: at,
      data: visit.data,
      raw_data: visit.rawData,
      human_reviewed: false,
    })
    .execute();
}

/** A loose wire: the battery box's scale jumps a dozen times with no cat on it. */
async function shakeScale(
  db: Kysely<Database>,
  { batteryBox }: DemoHousehold,
  now: Date,
): Promise<void> {
  for (let i = 0; i < 12; i += 1) {
    const at = subMinutes(subHours(now, 5), i * 4);
    await db
      .insertInto('event')
      .values({
        ...attributionColumns('unknown', null, null),
        device_id: batteryBox,
        timestamp: at,
        recorded_at: at,
        data: {
          type: 'litterbox_use',
          elimination_type: 'no_elimination',
          elimination_weight: 0,
          duration: 3 + (i % 4),
          below_cat_weight: true,
        },
        raw_data: null,
        human_reviewed: false,
      })
      .execute();
  }
}

const CHARGED_DAYS_AGO = 26;

/** Charged once; what is before that is the end of the last charge. */
export const batteryAt = (daysAgo: number) => {
  const isAfter = daysAgo <= CHARGED_DAYS_AGO;
  const sinceCharge = (isAfter ? CHARGED_DAYS_AGO : BATTERY_DAYS) - daysAgo;
  const from = isAfter ? 99 : 41;
  const percent = from - sinceCharge * 1.25;
  return { percent, volts: 3.45 + (percent / 100) * 0.7 };
};

/** The chip runs warmer than the room, which is warmest in the evening. */
export function chipTemperatureAt(at: Date): number {
  const hours = at.getTime() / 3_600_000;
  const ofDay = Math.cos(((hours - 18) / 24) * 2 * Math.PI) * 1.8;
  const weather = Math.sin(hours / 70) * 1.2;
  const wobble = (pseudoRand(Math.floor(hours)) - 0.5) * 0.8;
  return Math.round((25.5 + ofDay + weather + wobble) * 10) / 10;
}

/** What the box counts while it sleeps: a check of the scale every 2.5 s. */
export const WAKE_TOTALS = {
  hours: BATTERY_DAYS * 24,
  checksAnHour: 1430,
  visitsADay: 3,
  secondsAwakeAnHour: 47,
} as const;

/** Its running totals after `hours` of the history. */
export function wakeTotalsAt(hours: number) {
  const visits = Math.floor((hours / 24) * WAKE_TOTALS.visitsADay);
  return {
    checks: Math.round(hours * WAKE_TOTALS.checksAnHour),
    visit_wakes: visits,
    false_wakes: Math.floor(hours / 60),
    full_awake_s: Math.round(hours * WAKE_TOTALS.secondsAwakeAnHour),
  };
}

async function fillBatteryHistory(
  db: Kysely<Database>,
  { batteryBox }: DemoHousehold,
  now: Date,
): Promise<void> {
  const start = subDays(now, BATTERY_DAYS);
  const rows = Array.from({ length: BATTERY_DAYS * 24 }, (_, hour) => {
    const atMs = start.getTime() + hour * 3_600_000;
    const { percent, volts } = batteryAt((now.getTime() - atMs) / DAY_MS);
    const { full_awake_s: awake_s, ...totals } = wakeTotalsAt(hour);
    return {
      device_id: batteryBox,
      at: atMs,
      volts: Math.round(volts * 1000) / 1000,
      percent: Math.round(percent * 10) / 10,
      heartbeat_s: 3600,
      ...totals,
      awake_s,
      base_g: null,
      warm_g: null,
      cold_offset_g: null,
      rate: 0,
      chip_temp_c: chipTemperatureAt(new Date(atMs)),
    };
  });
  for (let i = 0; i < rows.length; i += 50) {
    await db
      .insertInto('battery_reading')
      .values(rows.slice(i, i + 50))
      .onConflict((conflict) => conflict.doNothing())
      .execute();
  }
}
