import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { createTestIntegrationManager } from '../helpers/integrationManager.ts';
import { insertDevice, insertProviderAccount } from '../helpers/fixtures.ts';
import { frameFor, visitWeights } from '../helpers/litterboxVisitFrames.ts';
import {
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';
import { ESPHomeProvider } from '../../src/services/devices/providers/esphome/ESPHomeProvider.ts';
import { MqttProvider } from '../../src/services/devices/providers/mqtt/MqttProvider.ts';
import {
  startMockBroker,
  type MockBroker,
} from '../../src/services/devices/providers/mqtt/test/mockBroker.ts';
import type { IntegrationManager } from '../../src/services/devices/IntegrationManager.ts';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** An ESPHome provider whose account takes `ms` to read its devices. */
function slowEspHome(ms: number): ESPHomeProvider {
  const provider = new ESPHomeProvider();
  const create = provider.createAccountManager.bind(provider);
  provider.createAccountManager = (account, deps) => {
    const manager = create(account, deps);
    const initialize = manager.initialize.bind(manager);
    manager.initialize = async () => {
      await sleep(ms);
      await initialize();
    };
    return manager;
  };
  return provider;
}

describe('IntegrationManager start order', () => {
  let ctx: TestDbContext;
  let broker: MockBroker;
  let integrationManager: IntegrationManager;
  let deviceId: number;

  const visits = () =>
    ctx.db
      .selectFrom('event')
      .select('id')
      .where('device_id', '=', deviceId)
      .where('type', '=', 'litterbox_use')
      .execute();

  const waitForVisit = async () => {
    for (let i = 0; i < 100 && (await visits()).length === 0; i += 1) {
      await sleep(20);
    }
    return (await visits()).length;
  };

  beforeEach(async () => {
    ctx = await createTestDb();
    broker = await startMockBroker({
      answer: () => 0,
      queued: [
        {
          topic: 'cathealth/test-box/visit/last',
          payload: Buffer.from(frameFor(visitWeights()).bytes),
        },
      ],
    });
    // The broker account has the lower id, so it is the first one loaded.
    await insertProviderAccount(ctx.db, {
      provider: 'mqtt',
      config: { url: broker.url, keep_messages: true },
    });
    const esphome = await insertProviderAccount(ctx.db, {
      provider: 'esphome',
    });
    deviceId = (
      await insertDevice(ctx.db, {
        provider_account_id: esphome.id,
        // Nothing listens on port 1, so the native connection never comes up.
        config: { host: '127.0.0.1', port: 1, nodeName: 'test-box' },
      })
    ).id;
    integrationManager = createTestIntegrationManager(ctx.db);
  });

  afterEach(async () => {
    await integrationManager.shutdown();
    await broker.close();
    await destroyTestDb(ctx);
  });

  it('records a visit the broker had queued', async () => {
    await integrationManager.initialize();

    assert.equal(await waitForVisit(), 1);
  });

  it('records it when the litter box account is slow to load', async () => {
    integrationManager.registerProvider(slowEspHome(200));

    await integrationManager.initialize();

    assert.equal(await waitForVisit(), 1);
  });

  it('records it when the broker account judges visits too', async () => {
    const mqtt = new MqttProvider();
    mqtt.capabilities.supports_visit_rules = true;
    integrationManager.registerProvider(mqtt);
    integrationManager.registerProvider(slowEspHome(200));

    await integrationManager.initialize();

    assert.equal(await waitForVisit(), 1);
  });

  it('connects the broker while another remote is still starting', async () => {
    let release = () => {};
    const stuck = new Promise<void>((resolve) => {
      release = resolve;
    });
    await insertProviderAccount(ctx.db, { provider: 'surepet' });
    integrationManager.registerProvider({
      name: 'surepet',
      category: 'devices',
      capabilities: { supported_device_types: [] },
      validateAccountConfig: () => true,
      createAccountManager: (account) => ({
        accountId: account.id,
        initialize: () => stuck,
        shutdown: async () => {},
        discoverDevices: async () => [],
        instantiateDeviceController: () => {
          throw new Error('this account has no devices');
        },
      }),
    });

    const initialized = integrationManager.initialize();
    for (let i = 0; i < 100 && broker.connects.length === 0; i += 1) {
      await sleep(20);
    }
    const connects = broker.connects.length;
    release();
    await initialized;

    assert.equal(connects, 1);
  });
});
