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
  daysLeft: 35.9,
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
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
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
  it('draws the level and the voltage, and says how long is left', async () => {
    show(history());

    await screen.findByText('About 36 days left at this pace');
    const charts = screen.getAllByRole('img').map((chart) => chart.ariaLabel);
    assert.equal(charts.length, 2);
    assert.match(charts[0] ?? '', /95% to 61%$/);
    assert.match(charts[1] ?? '', /4\.10 V to 3\.85 V$/);
  });

  it('promises no number of days before there is a pace', async () => {
    show(history({ daysLeft: null }));

    await screen.findByText('Days left will show after a few days of use');
  });

  it('says so when nothing has been recorded', async () => {
    show(history({ points: [], daysLeft: null }));

    await screen.findByText('No battery readings yet');
    assert.equal(screen.queryAllByRole('img').length, 0);
  });

  it('asks for the span that is picked', async () => {
    show(history());
    await screen.findByText('About 36 days left at this pace');

    fireEvent.click(screen.getByRole('radio', { name: '7 days' }));

    await waitFor(() => assert.deepEqual(spans, [30, 7]));
  });
});
