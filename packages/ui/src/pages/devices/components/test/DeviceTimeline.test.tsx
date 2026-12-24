import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from 'i18next';
import { createDefaultSettingsResponse } from 'shared';

import { DeviceTimeline } from '../DeviceTimeline.tsx';
import apiClient from '@/api/apiClient';
import RegionalPreferencesProvider from '@/contexts/RegionalPreferencesProvider';
import en from '@/locales/en.json';
import { ensureTestI18n, renderWithProviders } from '@/test/render.tsx';

let events: object[] = [];
let client: QueryClient;

/* Installed for the life of the process, so no request reaches the network. */
apiClient.defaults.adapter = async (config) => ({
  data:
    config.url === '/events'
      ? { data: events, total: events.length }
      : config.url === '/settings'
        ? createDefaultSettingsResponse()
        : [],
  status: 200,
  statusText: '',
  headers: {},
  config,
});

let nextId = 1;

/** A record at some minutes past noon, newest first as the server lists them. */
const record = (minute: number, data: object) => ({
  id: nextId++,
  parent_event_id: null,
  pet_id: null,
  caused_by: 'unknown',
  attributed_by: null,
  device_id: 7,
  timestamp: new Date(2026, 11, 24, 12, minute).toISOString(),
  timestamp_precision: null,
  recorded_at: null,
  human_reviewed: false,
  note: null,
  note_updated_at: null,
  raw_data: null,
  data: {
    type: 'litterbox_use',
    elimination_type: 'no_elimination',
    duration: 8,
    sample_rate_hz: 10,
    segments: null,
    ...data,
  },
});
const movement = (minute: number) => record(minute, { below_cat_weight: true });
const pee = (minute: number) =>
  record(minute, { elimination_type: 'urination', elimination_weight: 41 });

beforeEach(() => {
  events = [];
});

afterEach(() => {
  cleanup();
  client.clear();
});

async function showTimeline() {
  await ensureTestI18n();
  i18n.addResourceBundle('en', 'translation', en, true, true);
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  client.setQueryData(['settings'], createDefaultSettingsResponse());
  await renderWithProviders(
    <QueryClientProvider client={client}>
      <RegionalPreferencesProvider>
        <DeviceTimeline deviceId={7} />
      </RegionalPreferencesProvider>
    </QueryClientProvider>,
    { router: {} },
  );
}

describe("a box's history", () => {
  it('folds scale movements that follow each other', async () => {
    events = [movement(50), movement(40), pee(30), movement(20), movement(10)];
    await showTimeline();
    const groups = await screen.findAllByRole('button', {
      name: '2 movements',
    });
    assert.equal(groups.length, 2);
    assert.equal(screen.queryByText('Scale movement'), null);
    assert.ok(screen.getByText('41 g'));
  });

  it('opens and closes a fold', async () => {
    const user = userEvent.setup();
    events = [movement(50), movement(40), movement(30)];
    await showTimeline();
    const group = await screen.findByRole('button', { name: '3 movements' });
    assert.equal(group.getAttribute('aria-expanded'), 'false');

    await user.click(group);
    assert.equal(group.getAttribute('aria-expanded'), 'true');
    assert.equal(screen.getAllByText('Scale movement').length, 3);

    group.focus();
    await user.keyboard('{Enter}');
    assert.equal(screen.queryByText('Scale movement'), null);
  });

  it('leaves a single movement as it is', async () => {
    events = [movement(50), pee(30)];
    await showTimeline();
    assert.ok(await screen.findByText('Scale movement'));
    assert.equal(screen.queryByRole('button', { name: /movement/ }), null);
  });

  it('never folds a visit without a cat', async () => {
    events = [record(50, {}), record(40, {})];
    await showTimeline();
    await screen.findAllByRole('listitem');
    assert.equal(screen.queryByRole('button', { name: /movement/ }), null);
  });
});
