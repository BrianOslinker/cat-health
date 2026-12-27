import './clock.ts';

import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { subDays } from 'date-fns';
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';
import {
  BATTERY_HISTORY_DAYS,
  type FoodTrendsResponseDTO,
  type GetEventsResponseDTO,
  type LitterSummaryResponseDTO,
  type ProviderAccountDTO,
  type WeightStatusDTO,
} from 'shared';

import { MockEspHomeDevice } from '../../../test/helpers/mockEspHomeDevice.ts';
import { startMockBroker } from '../../services/devices/providers/mqtt/test/mockBroker.ts';
import { DEMO_NOW, DEMO_TIMEZONE } from './clock.ts';
import { assertWarnings, sceneNamed } from './scenes.ts';

/**
 * Runs the real server on a made-up household and saves its answers, for the
 * demo site to replay without one. Each scene is a recording of its own.
 * Usage: record-demo <scene> [folder].
 */

const [, , sceneName, folder = '../ui/.demo-recording'] = process.argv;
const scene = sceneNamed(sceneName);
const out = path.resolve(folder, sceneName);
const work = await fs.mkdtemp(path.join(tmpdir(), 'cat-health-demo-'));
process.env.MEDIA_PATH = path.join(work, 'media');
process.env.MEDIA_TEMP_PATH = path.join(work, 'temp');
process.env.FIRMWARE_PATH = path.join(work, 'firmware');

/* After the folders are set, which some of these read as they load. */
const { buildApp } = await import('../../app.ts');
const { createDb } = await import('../../database/index.ts');
const { migrateToLatest } = await import('../../database/migrate.ts');
const { EventBus } = await import('../../services/devices/EventBus.ts');
const { IntegrationManager } =
  await import('../../services/devices/IntegrationManager.ts');
const { DeviceControl } =
  await import('../../services/devices/control/DeviceControl.ts');
const { registerProviders } =
  await import('../../services/devices/providers/registerProviders.ts');
const { recordAppAlive } =
  await import('../../services/analytics/appUptime.ts');
const { setAppSetting } =
  await import('../../services/settings/appSettings.ts');
const { buildDemoHousehold } = await import('./household.ts');
const { BATTERY_NODE, batteryCheckIn, fountain, mainsBox } =
  await import('./boxes.ts');

/** Trend windows the litter box page can step back through, 30 days each. */
const TREND_WINDOW = { days: 30, count: 7 } as const;
const EVENTS_PAGE = 5000;
/** Event details are saved this many ids to a file, so opening one stays small. */
const DETAILS_PER_FILE = 50;

const db = createDb(path.join(work, 'demo.sqlite'));
await migrateToLatest(db);
await setAppSetting(db, 'timezone', DEMO_TIMEZONE);
await recordAppAlive(db, new Date());

const broker = await startMockBroker({ answer: () => 0 });
const boxes = await Promise.all(
  [mainsBox(DEMO_NOW, scene), fountain()].map((device) =>
    MockEspHomeDevice.listen(device),
  ),
);

const household = await buildDemoHousehold(db, scene, async () => {
  const account = await db
    .insertInto('provider_account')
    .values({
      provider: 'mqtt',
      name: 'MQTT broker',
      config: { url: broker.url },
      runtime_state: {},
      enabled: 1,
      internal: 0,
      created_at: Date.now(),
      updated_at: Date.now(),
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  const device = await db
    .insertInto('device')
    .values({
      provider_account_id: account.id,
      external_id: BATTERY_NODE,
      name: 'Battery box',
      type: 'litterbox',
      config: { node: BATTERY_NODE },
      enabled: 1,
      last_seen: null,
      status: 'offline',
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return device.id;
});

const fountainRow = await db
  .selectFrom('device')
  .select('id')
  .where('type', '=', 'water_fountain')
  .executeTakeFirstOrThrow();
for (const [id, box] of [
  [household.mainsBox, boxes[0]],
  [fountainRow.id, boxes[1]],
] as const) {
  await db
    .updateTable('device')
    .set({ config: { host: box.host, port: box.port } })
    .where('id', '=', id)
    .execute();
}

const eventBus = new EventBus();
const integrationManager = new IntegrationManager(db, eventBus);
registerProviders(integrationManager);
const deviceControl = new DeviceControl({ context: integrationManager });
integrationManager.bindDeviceControl(deviceControl);
await integrationManager.initialize();
const app = await buildApp({
  db,
  integrationManager,
  deviceControl,
  eventBus,
  logger: false,
});

await Promise.all(boxes.map((box) => box.ready()));
while (broker.subscriptions.length === 0) await pause(20);
const checkIn = JSON.stringify(batteryCheckIn(DEMO_NOW, scene));
broker.publish(`cathealth/${BATTERY_NODE}/stats`, checkIn, true);
broker.publish(`cathealth/${BATTERY_NODE}/status`, 'asleep', true);
await pause(1000);

/* The boxes came online just now only because the recording began. */
await db
  .deleteFrom('event')
  .where('type', '=', 'device_connectivity')
  .execute();

/* A change the box has not come to fetch yet, to show how one waits. */
await write('PATCH', `/devices/${household.batteryBox}/box-orders/settings`, {
  deep_clean_days: 21,
});

/* With a main food, Health says how much of it makes a day. */
const { id: mainFood } = await db
  .selectFrom('food')
  .select('id')
  .where('food_type', '=', 'complete_dry')
  .executeTakeFirstOrThrow();
for (const pet of [household.biscuit, household.pepper]) {
  await write('PUT', `/pets/${pet}/dietary-needs`, { main_food_id: mainFood });
}

await setGoal(household.biscuit, scene.catsAreIll ? 5600 : 6200, 60);
await setGoal(household.pepper, 4500, 120);

/** Nothing of the machine that recorded this belongs in the demo. */
const disguises: Array<[string, string]> = [
  [broker.url, 'mqtt://broker.local:1883'],
  ...boxes.map((box, index): [string, string] => [
    `"host":"${box.host}","port":${box.port}`,
    `"host":"${['litterbox', 'fountain'][index]}.local","port":6053`,
  ]),
];
const disguised = (body: string) =>
  disguises.reduce((text, [from, to]) => text.replaceAll(from, to), body);

const answers: Record<string, unknown> = {};

async function read<T>(url: string): Promise<T> {
  const res = await app.inject({ method: 'GET', url: `/api${url}` });
  assert.equal(res.statusCode, 200, `${url}: ${res.body.slice(0, 300)}`);
  return JSON.parse(disguised(res.body));
}

/** Saves one answer under the address the pages ask for, less the time zone. */
async function record(url: string, asked = url): Promise<void> {
  answers[url] = await read(asked);
}

const zoned = (url: string) =>
  `${url}${url.includes('?') ? '&' : '?'}timezone=${encodeURIComponent(DEMO_TIMEZONE)}`;
const recordZoned = (url: string) => record(url, zoned(url));

await record('/settings');
await record('/pets');
await record('/foods');
for (const { id } of await read<Array<{ id: number }>>('/foods')) {
  await record(`/foods/${id}`);
}
await recordZoned('/fountain');
await recordZoned('/pets/weight-status');
for (const id of [household.biscuit, household.pepper]) {
  await record(`/pets/${id}`);
  await recordZoned(`/pets/${id}/dietary-needs`);
  await record(`/pets/${id}/litterbox-rules`);
  await recordZoned(`/pets/${id}/litter-summary`);
  for (const days of ['?days=30', '?days=90', '']) {
    await recordZoned(`/pets/${id}/weigh-ins${days}`);
  }
  await recordZoned(`/events/weight-trends/${id}?days=15`);
  await recordZoned(`/events/water-trends/${id}?days=7`);
  await recordZoned(`/events/food-trends/${id}?days=7`);
  for (let index = 0; index < TREND_WINDOW.count; index += 1) {
    const day = (back: number) =>
      formatInTimeZone(subDays(DEMO_NOW, back), DEMO_TIMEZONE, 'yyyy-MM-dd');
    const end = index * TREND_WINDOW.days;
    const from = fromZonedTime(
      `${day(end + TREND_WINDOW.days - 1)}T00:00:00.000`,
      DEMO_TIMEZONE,
    );
    const to = fromZonedTime(`${day(end)}T23:59:59.999`, DEMO_TIMEZONE);
    await record(
      `/events/litterbox-trends/${id}?window=${index}`,
      zoned(
        `/events/litterbox-trends/${id}?startTime=${from.toISOString()}&endTime=${to.toISOString()}`,
      ),
    );
  }
}

await record('/devices');
await record('/devices/previews');
await record('/devices/providers');
await record('/devices/accounts');
for (const { id } of await read<ProviderAccountDTO[]>('/devices/accounts')) {
  await record(`/devices/accounts/${id}`);
}
for (const { id } of await read<Array<{ id: number }>>('/devices')) {
  await record(`/devices/${id}`);
}
for (const id of [household.mainsBox, household.batteryBox]) {
  await record(`/devices/${id}/litterbox-rules`);
  await record(`/devices/${id}/scale-repair`);
}
for (const days of BATTERY_HISTORY_DAYS) {
  await record(`/devices/${household.batteryBox}/battery?days=${days}`);
}
await record(`/devices/${household.batteryBox}/stay-awake`);
await record(`/devices/${household.batteryBox}/box-orders`);
await record(`/devices/${household.batteryBox}/firmware`);

const weights = await read<WeightStatusDTO[]>(zoned('/pets/weight-status'));
const warningsOf = async (petId: number) => {
  const weight = weights.find(({ pet_id }) => pet_id === petId);
  assert.ok(weight, `No weight for cat ${petId}`);
  const litter = await read<LitterSummaryResponseDTO>(
    zoned(`/pets/${petId}/litter-summary`),
  );
  const food = await read<FoodTrendsResponseDTO>(
    zoned(`/events/food-trends/${petId}?days=7`),
  );
  return { weight, litter, food };
};
assertWarnings(scene, {
  biscuit: await warningsOf(household.biscuit),
  pepper: await warningsOf(household.pepper),
});

const events: GetEventsResponseDTO['data'] = [];
for (;;) {
  const page = await read<GetEventsResponseDTO>(
    `/events?includeChildren=true&limit=${EVENTS_PAGE}&offset=${events.length}`,
  );
  events.push(...page.data);
  if (!page.hasMore) break;
}

await fs.rm(out, { recursive: true, force: true });
await fs.mkdir(path.join(out, 'details'), { recursive: true });
const details = new Map<number, Record<string, unknown>>();
for (const event of events) {
  if (event.parent_event_id != null) continue;
  const file = Math.floor(event.id / DETAILS_PER_FILE);
  const saved = details.get(file) ?? {};
  saved[event.id] = await read(`/events/${event.id}`);
  details.set(file, saved);
}
for (const [file, saved] of details) {
  await save(`details/${file}.json`, saved);
}
await save('answers.json', {
  now: DEMO_NOW.toISOString(),
  timezone: DEMO_TIMEZONE,
  detailsPerFile: DETAILS_PER_FILE,
  trendWindow: TREND_WINDOW,
  answers,
});
await save('events.json', events);
await fs.cp(process.env.MEDIA_PATH, path.join(out, 'media'), {
  recursive: true,
});

console.log(
  `Recorded ${Object.keys(answers).length} answers and ${events.length} events in ${out}`,
);
await app.close();
await integrationManager.shutdown();
await Promise.all([broker.close(), ...boxes.map((box) => box.close())]);
await db.destroy();
await fs.rm(work, { recursive: true, force: true });
process.exit(0);

function save(name: string, value: unknown): Promise<void> {
  return fs.writeFile(path.join(out, name), JSON.stringify(value));
}

async function write(
  method: 'PATCH' | 'PUT',
  url: string,
  payload: object,
): Promise<void> {
  const res = await app.inject({ method, url: `/api${url}`, payload });
  assert.equal(res.statusCode, 200, `${url}: ${res.body.slice(0, 300)}`);
}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function setGoal(petId: number, grams: number, daysAgo: number) {
  await db
    .insertInto('event')
    .values({
      pet_id: petId,
      caused_by: 'pet',
      device_id: null,
      timestamp: subDays(DEMO_NOW, daysAgo),
      recorded_at: subDays(DEMO_NOW, daysAgo),
      data: { type: 'weight_target', target_g: grams },
      raw_data: null,
      human_reviewed: true,
    })
    .execute();
}
