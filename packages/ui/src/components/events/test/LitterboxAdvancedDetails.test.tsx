import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { cleanup, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createDefaultSettingsResponse } from 'shared';

import LitterboxAdvancedDetails from '../LitterboxAdvancedDetails.tsx';
import RegionalPreferencesProvider from '@/contexts/RegionalPreferencesProvider';
import { renderWithProviders } from '@/test/render.tsx';

let client: QueryClient;

async function renderTrace(weights: number[]) {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  client.setQueryData(['settings'], createDefaultSettingsResponse());
  await renderWithProviders(
    <QueryClientProvider client={client}>
      <RegionalPreferencesProvider>
        <LitterboxAdvancedDetails
          data={{
            type: 'litterbox_use',
            elimination_type: 'urination',
            elimination_weight: 30,
            duration: 10,
          }}
          decoded={{ version: 2, startTime: null, context: {}, weights }}
        />
      </RegionalPreferencesProvider>
    </QueryClientProvider>,
  );
}

describe('the weight trace of a visit', () => {
  afterEach(() => {
    cleanup();
    client.clear();
  });

  it('marks the level before the visit when it starts with the cat in', async () => {
    await renderTrace([4400, 4400, 4400, 30]);
    assert.ok(screen.getByText('Level before the visit'));
  });

  it('leaves the mark out when the trace shows the cat get in', async () => {
    await renderTrace([0, 4400, 4400, 30]);
    assert.equal(screen.queryByText('Level before the visit'), null);
  });
});
