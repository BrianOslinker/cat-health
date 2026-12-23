import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { cleanup, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { EntitySensor } from '../entities/EntitySensor.tsx';
import RegionalPreferencesProvider from '@/contexts/RegionalPreferencesProvider';
import { renderWithProviders } from '@/test/render.tsx';

const client = new QueryClient({
  defaultOptions: {
    queries: { retry: false, gcTime: Infinity, staleTime: Infinity },
  },
});

afterEach(() => {
  cleanup();
  client.clear();
});

const renderGrams = (value: number) =>
  renderWithProviders(
    <QueryClientProvider client={client}>
      <RegionalPreferencesProvider>
        <EntitySensor label="Litter added" value={value} unit="g" />
      </RegionalPreferencesProvider>
    </QueryClientProvider>,
  );

describe('EntitySensor', () => {
  it('reads a kilo or more in kilos', async () => {
    await renderGrams(1856.249);
    assert.equal(screen.getByText('kg').parentElement?.textContent, '1.9kg');
  });

  it('keeps less than a kilo in grams', async () => {
    await renderGrams(112.4);
    assert.equal(screen.getByText('g').parentElement?.textContent, '112g');
  });
});
