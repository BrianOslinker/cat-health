import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import {
  createDefaultSettingsResponse,
  type GetPetResponseDTO,
  type LitterboxTrendsResponseDTO,
  type LitterSummaryResponseDTO,
} from 'shared';

import LitterboxDetails from '../LitterboxDetails.tsx';
import apiClient from '@/api/apiClient';
import { PetContext } from '@/contexts/PetContext';
import RegionalPreferencesProvider from '@/contexts/RegionalPreferencesProvider';
import { renderWithProviders } from '@/test/render.tsx';

const NO_VISITS: LitterboxTrendsResponseDTO = {
  days: [],
  lastPee: null,
  lastPoop: null,
};

let visits = NO_VISITS;
let summary: LitterSummaryResponseDTO | null = null;

/* Installed for the life of the process, so no request reaches the network. */
apiClient.defaults.adapter = async (config) => {
  const isSummary = config.url?.endsWith('/litter-summary');
  if (isSummary && summary === null) throw new Error('not here');
  return {
    data: isSummary
      ? summary
      : config.url?.endsWith('/weight-status')
        ? []
        : visits,
    status: 200,
    statusText: 'OK',
    headers: {},
    config,
  };
};

const queryClients: QueryClient[] = [];

afterEach(() => {
  cleanup();
  visits = NO_VISITS;
  summary = null;
  for (const client of queryClients.splice(0)) {
    client.clear();
  }
});

const LUNA: GetPetResponseDTO = {
  id: 1,
  name: 'Luna',
  breed: 'Ragdoll',
  birth_date: null,
  microchip: null,
  sex: 'unknown',
  altered: 'unknown',
  presence: null,
  closed_at: null,
};

/** Sibling routes stand in for where back can land; one history entry is a cold start. */
async function renderColdStart() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  queryClients.push(client);
  client.setQueryData(['settings'], createDefaultSettingsResponse());

  const router = createMemoryRouter(
    [
      { path: '/litterbox', element: <LitterboxDetails /> },
      { path: '/', element: <h2>overview index</h2> },
      { path: '*', element: <h2>no such route</h2> },
    ],
    { initialEntries: ['/litterbox'] },
  );

  await renderWithProviders(
    <QueryClientProvider client={client}>
      <RegionalPreferencesProvider>
        <PetContext.Provider
          value={{
            selectedPet: LUNA,
            setSelectedPet: () => {},
            pets: [LUNA],
            allPets: [LUNA],
            isLoading: false,
            error: null,
          }}
        >
          <RouterProvider router={router} />
        </PetContext.Provider>
      </RegionalPreferencesProvider>
    </QueryClientProvider>,
  );
}

describe('LitterboxDetails timeline', () => {
  it('opens at today and says what its marks mean', async () => {
    visits = {
      ...NO_VISITS,
      days: [
        {
          date: '2026-05-04',
          tracked: true,
          events: [
            {
              type: 'urination',
              timestamp: '2026-05-04T08:00:00.000Z',
              straining: true,
            },
          ],
        },
      ],
    };
    Object.defineProperty(HTMLElement.prototype, 'scrollWidth', {
      configurable: true,
      get: () => 900,
    });
    try {
      await renderColdStart();
      assert.ok(await screen.findByText('very small pee, not counted'));
      const timeline = document.querySelector(
        '.litterbox-details-dot-timeline',
      );
      assert.equal(timeline?.scrollLeft, 900);
    } finally {
      Reflect.deleteProperty(HTMLElement.prototype, 'scrollWidth');
    }
  });
});

describe('LitterboxDetails box change', () => {
  it('marks the day in the visit history and shows it as not fully recorded', async () => {
    const dates = ['2026-05-03', '2026-05-04', '2026-05-05'];
    visits = {
      ...NO_VISITS,
      days: dates.map((date) => ({ date, tracked: true, events: [] })),
    };
    summary = {
      verdict: 'learning',
      good_days: 2,
      compare_after_days: 56,
      first_estimate_on: null,
      recent_pees: null,
      usual_pees_per_day: null,
      today_incomplete: false,
      long_pee_gap: null,
      last_pee: null,
      last_poop: null,
      boxes: [],
      boxes_changed_on: '2026-05-04',
      days: dates.map((date) => ({
        date,
        tracked: date !== '2026-05-04',
        pees: 0,
        poops: 0,
      })),
      pees: [],
      amount: null,
      small_pees: [],
      small_poops: [],
      repeated_strain: [],
      unassigned: [],
    };
    await renderColdStart();

    const history = () => [
      ...document.querySelectorAll('.litterbox-dot-grid-column'),
    ];
    await waitFor(() =>
      assert.deepEqual(
        history().map((column) => column.classList.contains('boxes-changed')),
        [false, true, false],
      ),
    );
    assert.deepEqual(
      history().map(
        (column) =>
          column.querySelector('.litterbox-dot-grid-untracked-fill') !== null,
      ),
      [false, true, false],
    );
  });
});

describe('LitterboxDetails back navigation', () => {
  it('returns to the overview index on a cold start', async () => {
    await renderColdStart();

    const [back] = screen.getAllByRole('button', { name: 'Overview' });
    assert.ok(back);
    await userEvent.click(back);

    assert.ok(screen.getByText('overview index'));
    assert.equal(screen.queryByText('no such route'), null);
  });
});
