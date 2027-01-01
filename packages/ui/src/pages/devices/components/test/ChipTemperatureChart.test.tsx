import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createDefaultSettingsResponse,
  type BatteryPointDTO,
  type GetBatteryHistoryResponseDTO,
} from 'shared';

import { ChipTemperatureChart } from '../litterbox/ChipTemperatureChart.tsx';
import apiClient from '@/api/apiClient';
import RegionalPreferencesProvider from '@/contexts/RegionalPreferencesProvider';
import { renderWithProviders } from '@/test/render.tsx';

const point = (day: number, chipTempC: number | null): BatteryPointDTO => ({
  at: `2026-12-${String(day).padStart(2, '0')}T10:00:00.000Z`,
  volts: 4,
  percent: 80,
  chipTempC,
});

const history = (points: BatteryPointDTO[]): GetBatteryHistoryResponseDTO => ({
  from: '2026-12-01T10:00:00.000Z',
  to: '2026-12-21T10:00:00.000Z',
  points,
  gapMs: 10_800_000,
  silentSince: null,
  daysLeft: null,
  reservePercent: 10,
  latest: points.at(-1) ?? null,
  charges: [],
  drain: null,
  wakes: { lastDay: null, perDay: null },
});

/** A box that sends its temperature since 11 December. */
const WARM = [point(1, null), point(11, 22), point(21, 19.3)];

let client: QueryClient;

const show = (pointsOver: (days: number) => BatteryPointDTO[]) => {
  apiClient.defaults.adapter = (config) =>
    Promise.resolve({
      data:
        config.url === '/devices/2/battery'
          ? history(pointsOver(config.params.days))
          : createDefaultSettingsResponse(),
      status: 200,
      statusText: '',
      headers: {},
      config,
    });
  /* A kept query's clean-up timer would hold the test run open. */
  client = new QueryClient({
    defaultOptions: { queries: { gcTime: Infinity, retry: false } },
  });
  renderWithProviders(
    <QueryClientProvider client={client}>
      <RegionalPreferencesProvider>
        <ChipTemperatureChart deviceId={2} />
      </RegionalPreferencesProvider>
    </QueryClientProvider>,
  );
};

afterEach(() => {
  cleanup();
  client.clear();
});

describe('ChipTemperatureChart', () => {
  it('starts at the first temperature, not at the first reading', async () => {
    show(() => WARM);

    const chart = await screen.findByRole('img');
    assert.match(
      chart.ariaLabel ?? '',
      /^Chip temperature from Dec 11 to Dec 21: 22.0 °C to 19.3 °C$/,
    );
  });

  it('reads out the temperature the arrow keys land on', async () => {
    show(() => WARM);

    fireEvent.keyDown(await screen.findByRole('slider'), { key: 'Home' });
    assert.ok(screen.getByText(/Dec 11.* · 22\.0 °C$/));
  });

  it('is left out for a box or a server that gives no temperature', async () => {
    show(() => [point(1, null), point(21, null)]);

    await waitFor(() =>
      assert.ok(client.getQueryData(['batteryHistory', 2, 30])),
    );
    assert.equal(screen.queryByText(/chip/), null);
  });

  it('keeps the way back from a range without temperatures', async () => {
    show((days) => (days === 7 ? [] : WARM));

    fireEvent.click(await screen.findByRole('radio', { name: '7 days' }));
    await waitFor(() => assert.equal(screen.queryByRole('img'), null));

    fireEvent.click(screen.getByRole('radio', { name: '30 days' }));
    await screen.findByRole('img');
  });
});
