import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';

import { StayAwake } from '../stayAwake.ts';

const ROOT = 'cathealth/litterbox2';
const TOPIC = `${ROOT}/cmd/maintenance`;
const MINUTE = 60_000;

const checkIn = (mode: string) =>
  JSON.stringify({
    kind: 'litterbox',
    at: null,
    heartbeat_s: 3600,
    pending: 0,
    project: 'litterbox-2',
    chip: 9,
    slot: 2_031_616,
    fw: '0a1b2c3d',
    ota_send: null,
    ota_result: null,
    ota_reason: null,
    mode,
  });

describe('keeping a sleeping box awake', () => {
  let stayAwake: StayAwake;
  let said: string[];
  /** What the broker holds on the topic. */
  let retained: string;
  let isAllowed: boolean;
  let isDown: boolean;

  const hear = (topic: string, payload: string, retain = false) =>
    stayAwake.hear({
      accountId: 1,
      topic,
      payload: Buffer.from(payload),
      retain,
    });
  const wake = () => {
    hear(`${ROOT}/status`, 'online');
    hear(`${ROOT}/stats`, checkIn('heartbeat'));
  };
  /** A box checks in once more on its way to sleep. */
  const sleep = (mode: string) => {
    hear(`${ROOT}/stats`, checkIn(mode));
    hear(`${ROOT}/status`, 'asleep');
  };
  const settle = () => new Promise(setImmediate);
  const pass = async (ms: number) => {
    mock.timers.tick(ms);
    await settle();
  };

  beforeEach(() => {
    mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
    said = [];
    retained = '';
    isAllowed = true;
    isDown = false;
    stayAwake = new StayAwake({
      topicRoot: ROOT,
      warn: () => {},
      publish: async (topic, payload, { retain }) => {
        assert.equal(topic, TOPIC);
        if (isDown) throw new Error('not connected');
        said.push(retain ? `${payload} (kept)` : payload);
        if (!isAllowed) return;
        if (retain) retained = payload;
        hear(topic, payload);
      },
    });
  });

  afterEach(() => {
    stayAwake.stop();
    mock.timers.reset();
  });

  it('waits on the broker for a box that sleeps', async () => {
    await stayAwake.start();

    assert.deepEqual(stayAwake.phase(), { kind: 'waiting' });
    assert.equal(retained, 'on');
  });

  it('takes the request off the broker once the box has checked in', async () => {
    await stayAwake.start();
    wake();
    await settle();

    assert.equal(stayAwake.phase().kind, 'awake');
    assert.equal(retained, 'off');
  });

  it('leaves the request while the box has only said it is online', async () => {
    await stayAwake.start();
    hear(`${ROOT}/status`, 'online');
    await settle();

    assert.equal(retained, 'on');
  });

  it('repeats itself until the box can see out the 30 minutes alone', async () => {
    await stayAwake.start();
    wake();
    said = [];
    for (let minute = 0; minute < 29; minute += 1) await pass(MINUTE);
    const last = stayAwake.phase().kind;
    await pass(MINUTE);

    assert.deepEqual(said, Array(4).fill(['on', 'off']).flat());
    assert.equal(last, 'awake');
    assert.equal(stayAwake.phase().kind, 'off');
  });

  it('starts at once for a box that is awake', async () => {
    wake();
    await stayAwake.start();

    assert.equal(stayAwake.phase().kind, 'awake');
    assert.equal(retained, 'off');
  });

  it('waits again when the box fell asleep before it read the request', async () => {
    wake();
    await stayAwake.start();
    sleep('heartbeat');
    await settle();

    assert.equal(stayAwake.phase().kind, 'waiting');
    assert.equal(retained, 'on');
  });

  it('is over when the box goes back to sleep from staying awake', async () => {
    await stayAwake.start();
    wake();
    sleep('maintenance');
    said = [];
    await pass(30 * MINUTE);

    assert.equal(stayAwake.phase().kind, 'off');
    assert.deepEqual(said, []);
  });

  it('goes on while the box loses its connection', async () => {
    await stayAwake.start();
    wake();
    hear(`${ROOT}/status`, 'offline');

    assert.equal(stayAwake.phase().kind, 'awake');
  });

  it('withdraws a request the box has not read', async () => {
    await stayAwake.start();
    await stayAwake.cancel();

    assert.equal(stayAwake.phase().kind, 'off');
    assert.equal(retained, 'off');
  });

  it('stops repeating when switched off', async () => {
    await stayAwake.start();
    wake();
    await stayAwake.cancel();
    said = [];
    await pass(30 * MINUTE);

    assert.deepEqual(said, []);
  });

  it('keeps waiting when it could not be withdrawn', async () => {
    await stayAwake.start();
    isDown = true;

    await assert.rejects(stayAwake.cancel());
    assert.equal(stayAwake.phase().kind, 'waiting');
  });

  it('takes up a request it finds on the broker', async () => {
    hear(TOPIC, 'on', true);
    const found = stayAwake.phase().kind;
    wake();
    await settle();

    assert.equal(found, 'waiting');
    assert.equal(stayAwake.phase().kind, 'awake');
    assert.equal(retained, 'off');
  });

  for (const isStatusFirst of [true, false]) {
    it(`relieves a box held awake while the app was off, status ${isStatusFirst ? 'first' : 'last'}`, async () => {
      const replay = [
        () => hear(`${ROOT}/status`, 'online', true),
        () => hear(TOPIC, 'on', true),
      ];
      for (const step of isStatusFirst ? replay : replay.reverse()) step();
      await settle();

      assert.equal(stayAwake.phase().kind, 'awake');
      assert.equal(retained, 'off');
    });
  }

  it('tries again when the request could not be taken off the broker', async () => {
    await stayAwake.start();
    isDown = true;
    wake();
    await settle();
    isDown = false;
    await pass(30_000);

    assert.equal(stayAwake.phase().kind, 'awake');
    assert.equal(retained, 'off');
  });

  it('says so when the broker does not take the request', async () => {
    isAllowed = false;
    const refused = assert.rejects(stayAwake.start(), /broker permissions/);
    await settle();
    await pass(3_000);

    await refused;
    assert.equal(stayAwake.phase().kind, 'off');
  });
});
