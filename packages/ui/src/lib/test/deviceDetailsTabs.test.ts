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
        'settings',
      ]);
    });
  }

  it('offers the camera tabs of a device with a camera linked', () => {
    const device = {
      type: 'litterbox',
      camera_link: { camera_id: 3 },
    } as const;
    assert.deepEqual(getDeviceDetailsTabs(device), [
      'overview',
      'history',
      'camera',
      'recognition',
      'settings',
    ]);
  });

  it('offers the camera tabs of a device with a camera built in', () => {
    const device = { type: 'feeder', config: { hasCamera: true } } as const;
    assert.ok(getDeviceDetailsTabs(device).includes('recognition'));
  });

  it('opens the Camera tab of a device without one when asked to', () => {
    const tabs = getDeviceDetailsTabs({ type: 'litterbox' }, 'camera');
    assert.deepEqual(tabs, ['overview', 'history', 'camera', 'settings']);
  });

  it('keeps the Recognition tab open when its camera goes', () => {
    const tabs = getDeviceDetailsTabs({ type: 'litterbox' }, 'recognition');
    assert.ok(tabs.includes('recognition'));
  });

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
