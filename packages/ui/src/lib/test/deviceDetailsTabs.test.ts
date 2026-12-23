import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  deviceSettingsPath,
  getDeviceDetailsTabs,
} from '../deviceDetailsTabs.ts';

describe('getDeviceDetailsTabs', () => {
  for (const type of ['litterbox', 'water_fountain', 'feeder'] as const) {
    it(`offers a ${type} its activity tabs and settings`, () => {
      assert.deepEqual(getDeviceDetailsTabs({ type }), [
        'overview',
        'history',
        'camera',
        'recognition',
        'settings',
      ]);
    });
  }

  it('offers a camera no camera or recognition of its own', () => {
    assert.deepEqual(getDeviceDetailsTabs({ type: 'camera' }), [
      'overview',
      'history',
      'settings',
    ]);
  });
});

describe('deviceSettingsPath', () => {
  it("opens the device's page on its Settings tab", () => {
    assert.equal(deviceSettingsPath(7), '/devices/7?tab=settings');
  });
});
