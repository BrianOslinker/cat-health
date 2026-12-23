import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createDefaultSettingsResponse,
  type GetBatteryHistoryResponseDTO,
} from 'shared';

import { BatteryHistoryCard } from '../BatteryHistoryCard.tsx';
import apiClient from '@/api/apiClient';
import RegionalPreferencesProvider from '@/contexts/RegionalPreferencesProvider';
import { renderWithProviders } from '@/test/render.tsx';

const history = (
  overrides: Partial<GetBatteryHistoryResponseDTO> = {},
): GetBatteryHistoryResponseDTO => ({
  from: '2026-12-01T10:00:00.000Z',
  to: '2026-12-21T10:00:00.000Z',
  points: [
    { at: '2026-12-01T10:00:00.000Z', volts: 4.1, percent: 95 },
    { at: '2026-12-21T10:00:00.000Z', volts: 3.85, percent: 61 },
  ],
  gapMs: 10_800_000,
  silentSince: null,
  daysLeft: 35.9,
  reservePercent: 10,
  latest: { at: '2026-12-21T10:00:00.000Z', volts: 3.85, percent: 61 },
  charges: [],
  ...overrides,
});

let client: QueryClient;
let spans: unknown[] = [];

const show = (answer: GetBatteryHistoryResponseDTO) => {
  apiClient.defaults.adapter = (config) => {
    const isBattery = config.url === '/devices/2/battery';
    if (isBattery) spans.push(config.params?.days);
    return Promise.resolve({
      data: isBattery ? answer : createDefaultSettingsResponse(),
      status: 200,
      statusText: '',
      headers: {},
      config,
    });
  };
  /* A kept query's clean-up timer would hold the test run open. */
  client = new QueryClient({
    defaultOptions: { queries: { gcTime: Infinity, retry: false } },
  });
  renderWithProviders(
    <QueryClientProvider client={client}>
      <RegionalPreferencesProvider>
        <BatteryHistoryCard deviceId={2} />
      </RegionalPreferencesProvider>
    </QueryClientProvider>,
  );
};

afterEach(() => {
  cleanup();
  client.clear();
  spans = [];
});

describe('BatteryHistoryCard', () => {
  it('leads with the level now, and how long is left', async () => {
    show(history());

    await screen.findByText('Needs charging in about 36 days at this pace');
    assert.ok(screen.getByText('61%', { selector: 'strong' }));
    assert.match(
      screen.getByRole('img', { name: /^Level/ }).ariaLabel ?? '',
      /95% to 61%$/,
    );
  });

  it('keeps the voltage under the details', async () => {
    show(history());

    const details = (await screen.findByText('Details')).closest('details');
    assert.equal(details?.open, false);
    assert.ok(details?.querySelector('[aria-label$="4.10 V to 3.85 V"]'));
  });

  it('reads out the point the arrow keys land on', async () => {
    show(history());

    const reader = await screen.findByRole('slider');
    fireEvent.keyDown(reader, { key: 'Home' });
    assert.ok(screen.getByText(/Dec 1.* · 95% · 4\.10 V$/));
  });

  it('says when it was last charged', async () => {
    show(history({ charges: ['2026-12-05T10:00:00.000Z'] }));

    await screen.findByText(/^Last charged .*Dec 5/);
    assert.ok(screen.getByText('Charged'));
  });

  it('draws no estimate before there is a pace', async () => {
    show(history({ daysLeft: null }));

    await screen.findByText('61%', { selector: 'strong' });
    assert.equal(screen.queryByText(/^Estimate/), null);
  });

  it('promises no number of days before there is a pace', async () => {
    show(history({ daysLeft: null }));

    await screen.findByText(
      'Days left will show after a few days and a 5% drop',
    );
  });

  it('says when a silent box was last read, and when to charge now', async () => {
    show(history({ daysLeft: null, silentSince: '2026-12-10T10:00:00.000Z' }));
    await screen.findByText(/^No reading since .*Dec/);
    cleanup();

    show(history({ daysLeft: 0.2 }));
    await screen.findByText('Charge it now');
  });

  it('gives times while the whole history fits in two days', async () => {
    show(history({ from: '2026-12-21T06:00:00.000Z' }));

    await screen.findByText('Needs charging in about 36 days at this pace');
    assert.match(
      screen.getByRole('img', { name: /^Level/ }).ariaLabel ?? '',
      /from Dec 21, \d.* to Dec 21, \d/,
    );
  });

  it('says so when nothing has been recorded', async () => {
    show(history({ points: [], daysLeft: null }));

    await screen.findByText('No battery readings yet');
    assert.equal(screen.queryAllByRole('img').length, 0);
  });

  it('asks for the span that is picked', async () => {
    show(history());
    await screen.findByText('Needs charging in about 36 days at this pace');

    fireEvent.click(screen.getByRole('radio', { name: '7 days' }));

    await waitFor(() => assert.deepEqual(spans, [30, 7]));
  });
});
