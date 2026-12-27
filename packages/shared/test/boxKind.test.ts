import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  BoxCheckInSchema,
  boxKind,
  BoxLiveReadingSchema,
  MqttLitterboxConfigSchema,
  parseWithSchema,
} from '../src/index.ts';

const CHECK_IN = {
  kind: 'litterbox',
  at: 1_798_000_000,
  heartbeat_s: 300,
  pending: 0,
  project: 'litterbox',
  chip: 0,
  slot: 1_507_328,
  fw: '0a1b2c3d',
  ota_send: null,
  ota_result: null,
  ota_reason: null,
};

describe('boxKind', () => {
  it('takes an ESPHome box for one the app reaches directly', () => {
    assert.equal(boxKind({ provider: 'esphome', config: {} }), 'direct');
  });

  it('takes an MQTT box that names no power for one that sleeps', () => {
    const config = { node: 'litterbox2' };
    assert.equal(boxKind({ provider: 'mqtt', config }), 'sleeping');
  });

  it('takes an MQTT box on mains power for one that stays connected', () => {
    const config = { node: 'litterbox', power: 'mains' };
    assert.equal(boxKind({ provider: 'mqtt', config }), 'connected');
  });

  it('has no kind for a box from elsewhere', () => {
    assert.equal(boxKind({ provider: 'petkit', config: {} }), null);
  });
});

describe('what a box on mains power says', () => {
  it('has a check-in with its power, scale and start', () => {
    const said = {
      ...CHECK_IN,
      power: 'mains',
      scale_problem: false,
      box_state: 'normal',
      zero_drift_g: -3.5,
      calibrated_at: 1_797_000_000,
      uptime_s: 86_400,
      reset_reason: 'Power On',
    };
    assert.deepEqual(parseWithSchema(BoxCheckInSchema, said), said);
  });

  it('may leave all of that out, as a battery box does', () => {
    assert.ok(parseWithSchema(BoxCheckInSchema, CHECK_IN));
  });

  it('has a live reading that may say who is in it and where it stands', () => {
    const battery = { kg: 4.6, litter_kg: 2.9 };
    const mains = { ...battery, cat_inside: true, box_state: 'normal' };
    for (const said of [battery, mains]) {
      assert.deepEqual(parseWithSchema(BoxLiveReadingSchema, said), said);
    }
  });

  it('keeps its power and waste limit in its settings', () => {
    const config = { node: 'litterbox', power: 'mains', wasteThresholdG: 250 };
    assert.deepEqual(
      parseWithSchema(MqttLitterboxConfigSchema, config),
      config,
    );
  });
});
