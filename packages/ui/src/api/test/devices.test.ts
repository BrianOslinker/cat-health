import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import apiClient from '../apiClient.ts';
import { getDeviceEvents } from '../devices.ts';

describe('getDeviceEvents', () => {
  it('asks for more than the 100 events the API gives by default', async () => {
    let params: Record<string, unknown> = {};
    apiClient.defaults.adapter = async (config) => {
      params = config.params;
      return {
        data: { data: [] },
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      };
    };

    await getDeviceEvents(1, '2026-12-20T00:00:00Z', '2026-12-21T00:00:00Z');

    assert.equal(params.limit, 5000);
  });
});
