import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { QueryClient } from '@tanstack/react-query';

import apiClient from '@/api/apiClient';
import { eventListQuery } from '../eventListQueries.ts';

describe('eventListQuery', () => {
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

    const client = new QueryClient();
    await client.fetchQuery(
      eventListQuery(
        { owner: 'device', id: 1, needsAttention: false },
        { startDate: '2026-12-20', endDate: '2026-12-20', type: 'day' },
        'UTC',
      ),
    );

    client.clear();

    assert.equal(params.limit, 5000);
  });
});
