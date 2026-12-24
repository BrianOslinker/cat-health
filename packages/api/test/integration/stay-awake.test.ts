import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';

import type { FastifyInstance } from 'fastify';
import type { StayAwakeDTO } from 'shared';

import type { IntegrationManager } from '../../src/services/devices/IntegrationManager.ts';
import {
  startMockBroker,
  type MockBroker,
} from '../../src/services/devices/providers/mqtt/test/mockBroker.ts';
import { insertDevice, insertProviderAccount } from '../helpers/fixtures.ts';
import { createTestIntegrationManager } from '../helpers/integrationManager.ts';
import {
  createTestApp,
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

const NODE = 'cathealth/litterbox2';
const COMMAND = `${NODE}/cmd/maintenance`;

const checkIn = (project = 'litterbox-2') =>
  JSON.stringify({
    kind: 'litterbox',
    at: Math.floor(Date.now() / 1000),
    heartbeat_s: 3600,
    pending: 0,
    project,
    chip: 9,
    slot: 2_031_616,
    fw: '0a1b2c3d',
    ota_send: null,
    ota_result: null,
    ota_reason: null,
    mode: 'heartbeat',
  });

describe('the stay awake switch of a battery box', () => {
  let ctx: TestDbContext;
  let broker: MockBroker;
  let integrationManager: IntegrationManager;
  let app: FastifyInstance;
  let deviceId: number;

  const waitFor = async (condition: () => boolean | Promise<boolean>) => {
    for (let i = 0; i < 500; i += 1) {
      if (await condition()) return;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.fail('timed out');
  };
  const url = () => `/api/devices/${deviceId}/stay-awake`;
  const read = async () =>
    (await app.inject({ method: 'GET', url: url() })).json<StayAwakeDTO>();
  const put = (on: boolean) =>
    app.inject({ method: 'PUT', url: url(), payload: { on } });
  const kept = () =>
    broker.received
      .filter(({ topic, retain }) => topic === COMMAND && retain)
      .map(({ payload }) => payload.toString());
  /** Switches it on, with the broker sending the app its own message back. */
  const switchOn = async () => {
    const answer = put(true);
    await waitFor(() => kept().length > 0);
    broker.publish(COMMAND, 'on');
    return answer;
  };

  beforeEach(async () => {
    ctx = await createTestDb();
    broker = await startMockBroker({ answer: () => 0 });
    const { id: accountId } = await insertProviderAccount(ctx.db, {
      provider: 'mqtt',
      config: { url: broker.url },
    });
    deviceId = (
      await insertDevice(ctx.db, {
        provider_account_id: accountId,
        external_id: 'litterbox2',
        config: { node: 'litterbox2' },
      })
    ).id;
    integrationManager = createTestIntegrationManager(ctx.db);
    await integrationManager.initialize();
    await waitFor(() => broker.subscriptions.length > 0);
    app = await createTestApp(ctx, { integrationManager });
    broker.publish(`${NODE}/stats`, checkIn());
    broker.publish(`${NODE}/status`, 'asleep');
    await waitFor(async () => (await read()).nextCheckIn !== null);
  });

  afterEach(async () => {
    await app.close();
    await integrationManager.shutdown();
    await broker.close();
    await destroyTestDb(ctx);
  });

  it('waits for a sleeping box and says when it is due', async () => {
    const answer = await switchOn();

    assert.equal(answer.statusCode, 200);
    const { state, until, nextCheckIn, webPage } = answer.json<StayAwakeDTO>();
    assert.deepEqual([state, until, webPage], ['waiting', null, null]);
    assert.ok(nextCheckIn);
    assert.deepEqual(kept(), ['on']);
  });

  it('gives the web page and an end once the box is awake', async () => {
    await switchOn();
    broker.publish(`${NODE}/status`, 'online');
    broker.publish(`${NODE}/stats`, checkIn());
    await waitFor(async () => (await read()).state === 'awake');

    const { until, nextCheckIn, webPage } = await read();
    assert.ok(until);
    assert.equal(nextCheckIn, null);
    assert.equal(webPage, 'http://litterbox-2.local/');
    assert.deepEqual(kept(), ['on', 'off']);
  });

  it('gives no link for a box whose name is no host name', async () => {
    broker.publish(`${NODE}/stats`, checkIn('evil.example/x'));
    await waitFor(async () => (await read()).nextCheckIn === null);

    assert.equal((await read()).webPage, null);
  });

  it('still takes the request off the broker after the device was switched off', async () => {
    await switchOn();
    await app.inject({
      method: 'PUT',
      url: `/api/devices/${deviceId}`,
      payload: { enabled: false },
    });
    broker.publish(`${NODE}/stats`, checkIn());
    await waitFor(() => kept().includes('off'));

    assert.deepEqual(kept(), ['on', 'off']);
  });

  it('withdraws the request', async () => {
    await switchOn();
    const answer = await put(false);

    assert.equal(answer.json<StayAwakeDTO>().state, 'off');
    assert.deepEqual(kept(), ['on', 'off']);
  });

  it('reports a request the broker did not take', async () => {
    const answer = await put(true);

    assert.equal(answer.statusCode, 502);
    assert.match(answer.json<{ message: string }>().message, /permissions/);
    assert.equal((await read()).state, 'off');
  });

  it('is not there for an unknown device', async () => {
    const answer = await app.inject({
      method: 'GET',
      url: '/api/devices/9999/stay-awake',
    });

    assert.equal(answer.statusCode, 404);
  });
});
