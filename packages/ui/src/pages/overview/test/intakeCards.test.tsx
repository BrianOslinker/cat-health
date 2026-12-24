import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { cleanup, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createDefaultSettingsResponse } from 'shared';

import FoodIntakeCard from '../components/FoodIntakeCard.tsx';
import WaterConsumptionCard from '../components/WaterConsumptionCard.tsx';
import apiClient from '@/api/apiClient';
import RegionalPreferencesProvider from '@/contexts/RegionalPreferencesProvider';
import { renderWithProviders } from '@/test/render.tsx';

let answer: unknown[] = [];
let client: QueryClient;

/* Installed for the life of the process, so no request reaches the network. */
apiClient.defaults.adapter = (config) => {
  const url = config.url ?? '';
  let data: unknown = null;
  if (url === '/settings') data = createDefaultSettingsResponse();
  if (url.includes('-trends/')) data = answer;
  return Promise.resolve({
    data,
    status: 200,
    statusText: '',
    headers: {},
    config,
  });
};

afterEach(() => {
  cleanup();
  client.clear();
});

async function show(card: React.ReactElement) {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  await renderWithProviders(
    <QueryClientProvider client={client}>
      <RegionalPreferencesProvider>{card}</RegionalPreferencesProvider>
    </QueryClientProvider>,
  );
}

describe('the water and food cards', () => {
  const cards = [
    { unit: /ml/, card: <WaterConsumptionCard petId={1} /> },
    { unit: /kcal/, card: <FoodIntakeCard petId={1} /> },
  ];

  for (const { unit, card } of cards) {
    it(`are left out with nothing ever recorded (${unit.source})`, async () => {
      answer = [];
      await show(card);
      await waitFor(() => assert.equal(screen.queryByText(unit), null));
    });

    it(`show a day that was recorded (${unit.source})`, async () => {
      answer = [
        {
          date: '2026-12-24',
          amount: 120,
          tracked: true,
          lowerBound: null,
          upperBound: null,
        },
      ];
      await show(card);
      assert.match((await screen.findByText(/120/)).textContent ?? '', unit);
    });
  }
});
