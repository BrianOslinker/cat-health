import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import axios, { AxiosError, type AxiosAdapter } from 'axios';

import { reportUnanswered } from '../apiClient.ts';

function clientFailingWith(error: unknown) {
  const adapter: AxiosAdapter = () => Promise.reject(error);
  const client = axios.create({ adapter });
  let reports = 0;
  reportUnanswered(client, () => {
    reports += 1;
  });
  return { client, reports: () => reports };
}

describe('reportUnanswered', () => {
  it('reports a request that got no response, and still rejects', async () => {
    const error = new AxiosError('Network Error', AxiosError.ERR_NETWORK);
    const { client, reports } = clientFailingWith(error);
    await assert.rejects(client.get('/pets'), error);
    assert.equal(reports(), 1);
  });

  it('does not report an error the server answered with', async () => {
    const error = new AxiosError('Not found', AxiosError.ERR_BAD_REQUEST);
    error.response = { status: 404 } as AxiosError['response'];
    const { client, reports } = clientFailingWith(error);
    await assert.rejects(client.get('/pets/9'));
    assert.equal(reports(), 0);
  });

  it('does not report a cancelled request', async () => {
    const { client, reports } = clientFailingWith(new axios.CanceledError());
    await assert.rejects(client.get('/pets'));
    assert.equal(reports(), 0);
  });
});
