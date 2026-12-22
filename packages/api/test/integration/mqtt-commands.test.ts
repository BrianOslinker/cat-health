import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';

import { insertProviderAccount } from '../helpers/fixtures.ts';
import { createTestIntegrationManager } from '../helpers/integrationManager.ts';
import {
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';
import { EventBus } from '../../src/services/devices/EventBus.ts';
import type { DeviceCommands } from '../../src/services/devices/types.ts';
import { MqttAccountManager } from '../../src/services/devices/providers/mqtt/MqttAccountManager.ts';
import {
  startMockBroker,
  type MockBroker,
} from '../../src/services/devices/providers/mqtt/test/mockBroker.ts';

type Written =
  | { kind: 'setting'; deviceId: number; patch: Record<string, unknown> }
  | {
      kind: 'action';
      deviceId: number;
      key: string;
      args: Record<string, unknown>;
    };

describe('MqttAccountManager commands', () => {
  let ctx: TestDbContext;
  let broker: MockBroker;
  let integrationManager: ReturnType<typeof createTestIntegrationManager>;
  const eventBus = new EventBus();
  const managers: MqttAccountManager[] = [];
  const written: Written[] = [];
  let changes = 0;

  const controls: DeviceCommands = {
    view: () => undefined,
    applySettings: async (deviceId, patch) => {
      written.push({ kind: 'setting', deviceId, patch });
      return {
        ok: true,
        value: Object.fromEntries(
          Object.keys(patch).map((key) => [key, { status: 'applied' }]),
        ),
      };
    },
    runAction: async (deviceId, key, args) => {
      written.push({ kind: 'action', deviceId, key, args });
      return { ok: true, value: { status: 'applied' } };
    },
  };

  const waitFor = async (condition: () => boolean, what: string) => {
    for (let i = 0; i < 100 && !condition(); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.ok(condition(), `${what} did not happen in time`);
  };

  // One account per test, each under its own prefix, since the mock broker
  // delivers every message to every client.
  const startAccount = async (
    prefix: string,
    acceptCommands = true,
  ): Promise<MqttAccountManager> => {
    const account = await insertProviderAccount(ctx.db, {
      provider: 'mqtt',
      config: {
        url: broker.url,
        topic_prefix: prefix,
        client_id: prefix,
        accept_commands: acceptCommands,
      },
    });
    await integrationManager.initializeAccount(account.id);
    const manager = integrationManager.getAccountManager(account.id);
    assert.ok(manager instanceof MqttAccountManager);
    managers.push(manager);
    await waitFor(
      () => manager.mqttTransport()?.connected === true,
      `${prefix} connecting`,
    );
    return manager;
  };

  const isMarker = (entry: Written) =>
    entry.kind === 'action' && entry.key === 'marker';

  /**
   * A message sent after the command, so hearing it shows the command was
   * handled. The command's own write can still land after this is called, so
   * it waits for the marker entry and removes only that.
   */
  const settle = async (prefix: string) => {
    broker.publish(`${prefix}/hub/devices/99/actions/marker/run`, '');
    await waitFor(() => written.some(isMarker), `${prefix} marker`);
    written.splice(written.findIndex(isMarker), 1);
  };

  beforeEach(() => {
    written.length = 0;
  });

  before(async () => {
    ctx = await createTestDb();
    broker = await startMockBroker({ answer: () => 0 });
    integrationManager = createTestIntegrationManager(ctx.db, { eventBus });
    integrationManager.bindDeviceControl(controls);
    eventBus.subscribe('record.changed', () => {
      changes += 1;
    });
  });

  after(async () => {
    for (const manager of managers) await manager.shutdown();
    await broker.close();
    await destroyTestDb(ctx);
  });

  it('writes the value sent to a setting command topic', async () => {
    await startAccount('set');
    broker.publish('set/hub/devices/4/settings/dev:switch.pump/set', 'false');
    await waitFor(() => written.length > 0, 'the setting write');
    assert.deepEqual(written.pop(), {
      kind: 'setting',
      deviceId: 4,
      patch: { 'dev:switch.pump': false },
    });
  });

  it('reads a bare word as the word', async () => {
    await startAccount('word');
    broker.publish('word/hub/devices/4/settings/lid_close_delay/set', 'slow');
    await settle('word');
    assert.deepEqual(written.pop(), {
      kind: 'setting',
      deviceId: 4,
      patch: { lid_close_delay: 'slow' },
    });
  });

  it('runs an action with the arguments sent', async () => {
    await startAccount('act');
    broker.publish('act/hub/devices/5/actions/tare/run', '{"side":"left"}');
    await settle('act');
    assert.deepEqual(written.pop(), {
      kind: 'action',
      deviceId: 5,
      key: 'tare',
      args: { side: 'left' },
    });
  });

  it('says a record changed once a command has landed', async () => {
    await startAccount('changed');
    const before = changes;
    broker.publish('changed/hub/devices/5/actions/dev:button.reset/run', '');
    await waitFor(() => changes > before, 'record.changed');
  });

  it('ignores commands while the account does not accept them', async () => {
    await startAccount('closed', false);
    await startAccount('open');
    broker.publish('closed/hub/devices/4/actions/tare/run', '{}');
    await settle('open');
    assert.deepEqual(written, []);
  });

  it('ignores a retained command, which would run again on every reconnect', async () => {
    await startAccount('kept');
    broker.publish('kept/hub/devices/4/actions/tare/run', '{}', true);
    await settle('kept');
    assert.deepEqual(written, []);
  });

  it('lends command topics only while it accepts commands', async () => {
    const open = await startAccount('lendopen');
    const closed = await startAccount('lendclosed', false);
    assert.equal(
      open.mqttTransport()?.commands?.action(4, 'tare'),
      'lendopen/hub/devices/4/actions/tare/run',
    );
    assert.equal(closed.mqttTransport()?.commands, undefined);
  });

  describe('with messages kept while the app is off', () => {
    const run = (prefix: string, key: string) => ({
      topic: `${prefix}/hub/devices/4/actions/${key}/run`,
      payload: Buffer.alloc(0),
    });

    /** An account on a broker of its own, which hands it `queued` on connect. */
    const startKeeping = async (
      prefix: string,
      queued: { topic: string; payload: Buffer }[] = [],
    ) => {
      const own = await startMockBroker({ answer: () => 0, queued });
      const account = await insertProviderAccount(ctx.db, {
        provider: 'mqtt',
        config: {
          url: own.url,
          topic_prefix: prefix,
          client_id: prefix,
          accept_commands: true,
          keep_messages: true,
        },
      });
      await integrationManager.initializeAccount(account.id);
      const manager = integrationManager.getAccountManager(account.id);
      assert.ok(manager instanceof MqttAccountManager);
      managers.push(manager);
      brokers.push(own);
      const token = () =>
        own.received.find((message) => message.topic.endsWith('/caught-up'));
      await waitFor(() => token() !== undefined, `${prefix} catch-up token`);
      const published = token();
      assert.ok(published);
      return { own, token: published };
    };
    const brokers: MockBroker[] = [];
    const ran = () =>
      written.map((entry) => entry.kind === 'action' && entry.key);

    after(async () => {
      for (const manager of managers) await manager.shutdown();
      for (const own of brokers) await own.close();
    });

    it('runs none of the commands held for it, and every one sent after', async (t) => {
      const log = t.mock.method(console, 'log');
      const { own, token } = await startKeeping('held', [
        run('held', 'feed'),
        run('held', 'tare'),
      ]);

      own.publish(token.topic, token.payload);
      own.publish(run('held', 'live').topic, '');
      await waitFor(() => written.length > 0, 'the live command');

      assert.deepEqual(ran(), ['live']);
      const dropped = log.mock.calls
        .map((call) => String(call.arguments[0]))
        .filter((line) => line.includes('dropped'));
      assert.equal(dropped.length, 1);
      assert.match(dropped[0], /dropped 2 /);
    });

    it('asks with a token the broker will not hold or replay', async () => {
      const { token } = await startKeeping('ask');

      assert.equal(token.qos, 1);
      assert.equal(token.retain, false);
    });

    it('is not caught up by the token of an earlier connection', async () => {
      const { own, token } = await startKeeping('stale');

      own.publish(token.topic, 'an-earlier-token');
      own.publish(run('stale', 'held').topic, '');
      own.publish(token.topic, token.payload);
      own.publish(run('stale', 'live').topic, '');
      await waitFor(() => written.length > 0, 'the live command');

      assert.deepEqual(ran(), ['live']);
    });

    it('goes on refusing commands, and warns once, if the token never returns', async (t) => {
      const warn = t.mock.method(console, 'warn', () => {});
      const warnings = () =>
        warn.mock.calls.filter((call) =>
          String(call.arguments[0]).includes('commands are refused'),
        ).length;
      t.mock.timers.enable({ apis: ['setTimeout'] });
      const own = await startMockBroker({ answer: () => 0 });
      brokers.push(own);
      const account = await insertProviderAccount(ctx.db, {
        provider: 'mqtt',
        config: {
          url: own.url,
          topic_prefix: 'lost',
          accept_commands: true,
          keep_messages: true,
        },
      });
      await integrationManager.initializeAccount(account.id);
      const manager = integrationManager.getAccountManager(account.id);
      assert.ok(manager instanceof MqttAccountManager);
      managers.push(manager);
      // setTimeout is mocked, so the wait is bounded in turns of the loop.
      const spinUntil = async (condition: () => boolean) => {
        for (let i = 0; i < 100_000 && !condition(); i += 1) {
          await new Promise(setImmediate);
        }
        assert.ok(condition(), 'the broker was not heard from');
      };
      await spinUntil(() =>
        own.received.some((message) => message.topic.endsWith('/caught-up')),
      );

      t.mock.timers.tick(10 * 60_000);
      own.publish(run('lost', 'late').topic, '');
      own.publish('lost/other', 'marker');
      let heard = false;
      eventBus.subscribe('mqtt.message', () => (heard = true));
      own.publish('lost/other', 'marker');
      await spinUntil(() => heard);

      assert.equal(warnings(), 1);
      assert.deepEqual(written, []);
    });
  });
});
