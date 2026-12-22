import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';

import type { ProviderCapabilities } from 'shared';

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
import type {
  AccountManager,
  DeviceProvider,
} from '../../src/services/devices/types.ts';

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

/** A provider whose account does only what a test gives it. */
function stubProvider(
  name: string,
  {
    initialize = async () => {},
    shutdown = async () => {},
    ...capabilities
  }: Partial<Pick<AccountManager, 'initialize' | 'shutdown'>> &
    Partial<ProviderCapabilities>,
): DeviceProvider {
  return {
    name,
    category: 'devices',
    capabilities: { supported_device_types: [], ...capabilities },
    validateAccountConfig: () => true,
    createAccountManager: (account) => ({
      accountId: account.id,
      initialize,
      shutdown,
      ...(capabilities.offers_mqtt_transport
        ? { mqttTransport: () => undefined }
        : {}),
      discoverDevices: async () => [],
      instantiateDeviceController: () => {
        throw new Error('this account has no devices');
      },
    }),
  };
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
    integrationManager.registerProvider(
      stubProvider('surepet', { initialize: () => stuck }),
    );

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

describe('IntegrationManager shutdown order', () => {
  let ctx: TestDbContext;
  let broker: MockBroker;
  let integrationManager: IntegrationManager;
  let deviceId: number;

  beforeEach(async () => {
    ctx = await createTestDb();
    // Unacknowledged, so the broker account takes its full time to say goodbye.
    broker = await startMockBroker({ answer: () => 0, acknowledge: false });
    await insertProviderAccount(ctx.db, {
      provider: 'mqtt',
      config: { url: broker.url },
    });
    const esphome = await insertProviderAccount(ctx.db, {
      provider: 'esphome',
    });
    deviceId = (
      await insertDevice(ctx.db, {
        provider_account_id: esphome.id,
        config: { host: '127.0.0.1', port: 1, nodeName: 'test-box' },
      })
    ).id;
    integrationManager = createTestIntegrationManager(ctx.db);
  });

  afterEach(async () => {
    await broker.close();
    await destroyTestDb(ctx);
  });

  it('records a visit that arrives while the app is shutting down', async () => {
    await integrationManager.initialize();
    for (let i = 0; i < 100 && broker.subscriptions.length === 0; i += 1) {
      await sleep(20);
    }
    const saidGoodbye = () =>
      broker.received.some(
        (message) => message.payload.toString() === 'offline',
      );

    const stopped = integrationManager.shutdown();
    for (let i = 0; i < 100 && !saidGoodbye(); i += 1) await sleep(5);
    broker.publish(
      'cathealth/test-box/visit/last',
      Buffer.from(frameFor(visitWeights()).bytes),
    );
    await stopped;

    const visits = await ctx.db
      .selectFrom('event')
      .select('id')
      .where('device_id', '=', deviceId)
      .where('type', '=', 'litterbox_use')
      .execute();
    assert.equal(visits.length, 1);
  });

  for (const [which, stuckProvider] of [
    ['the broker account', 'mqtt'],
    ['another remote', 'surepet'],
  ]) {
    it(`stops the litter box account though ${which} will not stop`, async () => {
      if (stuckProvider === 'surepet') {
        await insertProviderAccount(ctx.db, { provider: 'surepet' });
      }
      let release = () => {};
      const stuck = new Promise<void>((resolve) => {
        release = resolve;
      });
      integrationManager.registerProvider(
        stubProvider(stuckProvider, {
          offers_mqtt_transport: stuckProvider === 'mqtt',
          shutdown: () => stuck,
        }),
      );
      let boxStopped = false;
      integrationManager.registerProvider(
        stubProvider('esphome', {
          supports_visit_rules: true,
          shutdown: async () => {
            boxStopped = true;
          },
        }),
      );
      await integrationManager.initialize();

      const stopped = integrationManager.shutdown();
      for (let i = 0; i < 200 && !boxStopped; i += 1) await sleep(20);
      const stoppedInTime = boxStopped;
      release();
      await stopped;

      assert.equal(stoppedInTime, true);
    });
  }
});
