import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { subDays } from 'date-fns';
import type { FastifyInstance } from 'fastify';
import type { WeightStatusDTO } from 'shared';

import {
  insertPet,
  insertWeightMeasurementEvent,
} from '../helpers/fixtures.ts';
import {
  createTestApp,
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

describe('pet weight status', () => {
  let ctx: TestDbContext;
  let app: FastifyInstance;

  before(async () => {
    ctx = await createTestDb();
    app = await createTestApp(ctx);
  });

  after(async () => {
    await app.close();
    await destroyTestDb(ctx);
  });

  /** A cat weighed once a day, the last value today. */
  async function petWeighed(name: string, grams: number[]): Promise<number> {
    const pet = await insertPet(ctx.db, { name });
    for (const [index, weight] of grams.entries()) {
      await insertWeightMeasurementEvent(ctx.db, {
        pet_id: pet.id,
        weight,
        timestamp: subDays(new Date(), grams.length - 1 - index),
      });
    }
    return pet.id;
  }

  async function statusOf(petId: number): Promise<WeightStatusDTO> {
    const res = await app.inject({
      method: 'GET',
      url: '/api/pets/weight-status',
    });
    assert.equal(res.statusCode, 200, res.body);
    const status = res
      .json<WeightStatusDTO[]>()
      .find((candidate) => candidate.pet_id === petId);
    assert.ok(status);
    return status;
  }

  async function setGoal(petId: number, kg: number | null): Promise<void> {
    const res = await app.inject({
      method: 'PUT',
      url: `/api/pets/${petId}/dietary-needs`,
      payload: { target_weight_kg: kg },
    });
    assert.equal(res.statusCode, 200);
  }

  const DROPPED = [...new Array<number>(10).fill(5000), 4650, 4650, 4650];

  it('has nothing to say about a cat nobody weighed', async () => {
    const petId = await petWeighed('Unweighed', []);
    assert.deepEqual(await statusOf(petId), {
      pet_id: petId,
      latest: null,
      goal_g: null,
      at_goal: false,
      alert: null,
      slow_loss: null,
    });
  });

  it('follows the target weight as it is set and cleared', async () => {
    const petId = await petWeighed('Goal', [5050]);
    await setGoal(petId, 5);
    const set = await statusOf(petId);
    assert.equal(set.latest?.weight_g, 5050);
    assert.equal(set.goal_g, 5000);
    assert.equal(set.at_goal, true);

    await setGoal(petId, null);
    const cleared = await statusOf(petId);
    assert.equal(cleared.goal_g, null);
    assert.equal(cleared.at_goal, false);
  });

  it('warns about a fast loss with no goal set, until it is dismissed', async () => {
    const petId = await petWeighed('Dropped', DROPPED);
    const otherId = await petWeighed('Also dropped', DROPPED);
    const { alert } = await statusOf(petId);
    assert.equal(alert?.loss_g, 350);
    assert.equal(alert?.loss_percent, 7);

    const res = await app.inject({
      method: 'POST',
      url: `/api/pets/${petId}/weight-alert/dismiss`,
    });
    assert.equal(res.statusCode, 204);
    assert.equal((await statusOf(petId)).alert, null);
    assert.notEqual((await statusOf(otherId)).alert, null);
  });

  /** Down 5 %, a little a day, and level for the last six weeks. */
  const DRIFTED = [
    ...new Array<number>(100).fill(5000),
    ...Array.from({ length: 50 }, (_, day) => 5000 - 5 * (day + 1)),
    ...new Array<number>(45).fill(4750),
  ];

  function dismissSlow(petId: number | string) {
    return app.inject({
      method: 'POST',
      url: `/api/pets/${petId}/slow-weight-loss/dismiss`,
    });
  }

  it('mentions a slow loss until it is dismissed', async () => {
    const petId = await petWeighed('Drifted', DRIFTED);
    const otherId = await petWeighed('Also drifted', DRIFTED);
    const { alert, slow_loss } = await statusOf(petId);
    assert.equal(alert, null);
    assert.equal(slow_loss?.loss_g, 250);
    assert.equal(slow_loss?.loss_percent, 5);

    assert.equal((await dismissSlow(petId)).statusCode, 204);
    assert.equal((await statusOf(petId)).slow_loss, null);
    assert.notEqual((await statusOf(otherId)).slow_loss, null);
  });

  it('reads back past half a year for it', async () => {
    const petId = await petWeighed('Long ago', [
      ...new Array<number>(30).fill(5000),
      ...Array.from({ length: 200 }, (_, day) => 5000 - 1.25 * (day + 1)),
    ]);
    assert.ok((await statusOf(petId)).slow_loss);
  });

  it('gives a fast loss alone while there is one', async () => {
    const petId = await petWeighed('Both', [
      ...DRIFTED,
      ...new Array<number>(4).fill(4400),
    ]);
    const both = await statusOf(petId);
    assert.notEqual(both.alert, null);
    assert.equal(both.slow_loss, null);

    await app.inject({
      method: 'POST',
      url: `/api/pets/${petId}/weight-alert/dismiss`,
    });
    const dismissed = await statusOf(petId);
    assert.equal(dismissed.alert, null);
    assert.notEqual(dismissed.slow_loss, null);
  });

  it('answers 404 when dismissing a slow loss for a cat that does not exist', async () => {
    assert.equal((await dismissSlow(999999)).statusCode, 404);
  });

  it('answers 404 when dismissing for a cat that does not exist', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/pets/999999/weight-alert/dismiss',
    });
    assert.equal(res.statusCode, 404);
  });
});
