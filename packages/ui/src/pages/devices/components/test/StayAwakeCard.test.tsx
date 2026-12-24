import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AxiosError } from 'axios';
import { createDefaultSettingsResponse, type StayAwakeDTO } from 'shared';

import { StayAwakeCard } from '../StayAwakeCard.tsx';
import apiClient from '@/api/apiClient';
import RegionalPreferencesProvider from '@/contexts/RegionalPreferencesProvider';
import { renderWithProviders } from '@/test/render.tsx';

const OFF: StayAwakeDTO = {
  state: 'off',
  until: null,
  nextCheckIn: '2100-01-01T02:06:00.000Z',
  webPage: null,
};
const WAITING: StayAwakeDTO = { ...OFF, state: 'waiting' };
const AWAKE: StayAwakeDTO = {
  state: 'awake',
  until: '2100-01-01T02:36:00.000Z',
  nextCheckIn: null,
  webPage: 'http://litterbox-2.local/',
};
const SETTINGS = {
  ...createDefaultSettingsResponse(),
  timezone: 'Asia/Tokyo',
  time_format: 'h24',
};

describe('StayAwakeCard', () => {
  let state: StayAwakeDTO;
  let refusal: string | null;
  let asked: unknown[];
  let client: QueryClient;

  beforeEach(() => {
    state = OFF;
    refusal = null;
    asked = [];
    client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { gcTime: 0 } },
    });
    apiClient.defaults.adapter = async (config) => {
      const respond = (data: unknown, status = 200) => ({
        data,
        status,
        statusText: '',
        headers: {},
        config,
      });
      if (config.url === '/settings') return respond(SETTINGS);
      if (config.method === 'put') {
        const body: unknown = JSON.parse(String(config.data));
        asked.push(body);
        if (refusal) {
          throw new AxiosError(
            'refused',
            undefined,
            config,
            null,
            respond({ message: refusal }, 502),
          );
        }
        state = asked.length === 1 ? WAITING : OFF;
      }
      return respond(state);
    };
  });

  afterEach(() => {
    cleanup();
    client.clear();
  });

  const renderCard = async () => {
    await renderWithProviders(
      <QueryClientProvider client={client}>
        <RegionalPreferencesProvider>
          <StayAwakeCard deviceId={5} />
        </RegionalPreferencesProvider>
      </QueryClientProvider>,
    );
    await waitFor(() => assert.equal(toggle().disabled, false));
  };
  const toggle = () =>
    screen.getByRole<HTMLInputElement>('switch', { name: 'Stay awake' });
  const link = () =>
    screen.queryByRole('link', { name: "Open the box's web page" });

  it('is off, with no link, while the box sleeps', async () => {
    await renderCard();

    assert.equal(toggle().checked, false);
    assert.equal(link(), null);
  });

  it('waits for the box once switched on', async () => {
    await renderCard();
    await userEvent.click(toggle());

    await screen.findByText('Waiting for the box, due at 11:06');
    assert.deepEqual(asked, [{ on: true }]);
    assert.equal(toggle().checked, true);
  });

  it('switches off a request that waits', async () => {
    await renderCard();
    await userEvent.click(toggle());
    await screen.findByText('Waiting for the box, due at 11:06');
    await userEvent.click(toggle());

    await waitFor(() => assert.equal(toggle().checked, false));
    assert.deepEqual(asked.at(-1), { on: false });
  });

  it('names no time for a box that is late', async () => {
    state = { ...WAITING, nextCheckIn: null };
    await renderCard();

    assert.notEqual(screen.queryByText('Waiting for the box'), null);
  });

  it('says until when, and links to the web page, while it is awake', async () => {
    state = AWAKE;
    await renderCard();

    assert.notEqual(screen.queryByText('Awake until about 11:36'), null);
    assert.equal(link()?.getAttribute('href'), 'http://litterbox-2.local/');
  });

  it('says why it could not be switched on', async () => {
    refusal = 'The broker did not take the message.';
    await renderCard();
    await userEvent.click(toggle());

    await screen.findByText('The broker did not take the message.');
    assert.equal(toggle().checked, false);
  });
});
