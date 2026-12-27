import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { withoutKnownBoxes } from '../../src/services/devices/knownBoxes.ts';
import type { DiscoveredDevice } from '../../src/services/devices/types.ts';
import { insertDevice, insertProviderAccount } from '../helpers/fixtures.ts';
import {
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

const overMqtt = (node: string): DiscoveredDevice => ({
  externalId: node,
  name: node,
  type: 'litterbox',
  config: { node, power: 'mains' },
});

const overEspHome = (name: string): DiscoveredDevice => ({
  externalId: '00:11:22:33:44:55',
  name,
  type: 'litterbox',
  config: { host: '192.168.1.50' },
});

describe('a litter box already added over its other connection', () => {
  let ctx: TestDbContext;
  let esphome: number;
  let mqtt: number;

  const add = (accountId: number, config: object, type = 'litterbox') =>
    insertDevice(ctx.db, {
      provider_account_id: accountId,
      external_id: JSON.stringify(config),
      type: type as 'litterbox',
      config: { ...config },
    });
  const offered = async (accountId: number, found: DiscoveredDevice[]) =>
    (await withoutKnownBoxes(ctx.db, accountId, found)).map(({ name }) => name);

  beforeEach(async () => {
    ctx = await createTestDb();
    esphome = (await insertProviderAccount(ctx.db, { provider: 'esphome' })).id;
    mqtt = (await insertProviderAccount(ctx.db, { provider: 'mqtt' })).id;
  });
  afterEach(() => destroyTestDb(ctx));

  it('is not offered on the broker when it is connected directly', async () => {
    await add(esphome, { host: '192.168.1.50', nodeName: 'litterbox' });
    assert.deepEqual(
      await offered(mqtt, [overMqtt('litterbox'), overMqtt('litterbox2')]),
      ['litterbox2'],
    );
  });

  it('is not offered on the network when it is on the broker', async () => {
    await add(mqtt, { node: 'litterbox', power: 'mains' });
    assert.deepEqual(
      await offered(esphome, [overEspHome('litterbox'), overEspHome('new')]),
      ['new'],
    );
  });

  it('is still listed on the account it is on', async () => {
    await add(mqtt, { node: 'litterbox' });
    assert.deepEqual(await offered(mqtt, [overMqtt('litterbox')]), [
      'litterbox',
    ]);
  });

  it('is no reason to hide a box of the same name on another broker', async () => {
    await add(mqtt, { node: 'litterbox' });
    const { id } = await insertProviderAccount(ctx.db, { provider: 'mqtt' });
    assert.deepEqual(await offered(id, [overMqtt('litterbox')]), ['litterbox']);
  });

  it('hides nothing but litter boxes', async () => {
    await add(esphome, { nodeName: 'fountain' }, 'water_fountain');
    await add(esphome, {});
    assert.deepEqual(await offered(mqtt, [overMqtt('fountain')]), ['fountain']);
    await add(mqtt, { node: 'fountain' });
    assert.deepEqual(
      await offered(esphome, [
        { ...overEspHome('fountain'), type: 'water_fountain' },
      ]),
      ['fountain'],
    );
  });
});
