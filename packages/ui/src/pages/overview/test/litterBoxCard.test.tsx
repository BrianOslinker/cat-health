import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { cleanup, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from 'i18next';
import { MemoryRouter } from 'react-router';
import { format, subDays, subHours } from 'date-fns';
import {
  createDefaultSettingsResponse,
  type FountainSummaryResponseDTO,
  type GetPetResponseDTO,
  type LitterSummaryResponseDTO,
} from 'shared';

import LitterBoxCard from '../components/LitterBoxCard.tsx';
import LitterSummarySections from '../components/LitterSummarySections.tsx';
import apiClient from '@/api/apiClient';
import { PetContext } from '@/contexts/PetContext';
import RegionalPreferencesProvider from '@/contexts/RegionalPreferencesProvider';
import en from '@/locales/en.json';
import { ensureTestI18n, renderWithProviders } from '@/test/render.tsx';

const MILO: GetPetResponseDTO = {
  id: 1,
  name: 'Milo',
  breed: 'Ragdoll',
  birth_date: null,
  microchip: null,
  sex: 'unknown',
  altered: 'unknown',
  presence: null,
  closed_at: null,
};

const NOW = new Date();
const BOX = {
  device_id: 1,
  name: 'Hall box',
  working: true,
  last_seen: NOW.toISOString(),
  sleeps: false,
};

function summaryOf(
  overrides: Partial<LitterSummaryResponseDTO> = {},
): LitterSummaryResponseDTO {
  return {
    verdict: 'usual',
    good_days: 40,
    early_after_days: 14,
    firm_after_days: 28,
    first_estimate_on: null,
    recent_pees: 11,
    usual_pees: { min: 8, max: 14 },
    today_incomplete: false,
    long_pee_gap: null,
    last_pee: null,
    last_poop: null,
    boxes: [BOX, { ...BOX, device_id: 2, name: 'Attic box', sleeps: true }],
    box_added_on: null,
    days: Array.from({ length: 14 }, (_, index) => ({
      date: format(subDays(NOW, 13 - index), 'yyyy-MM-dd'),
      tracked: true,
      pees: index === 13 ? 0 : 2,
      poops: 1,
    })),
    pees: [],
    small_pees: [],
    totals: {
      days: 13,
      pees: 26,
      poops: 13,
      no_poop_days: 0,
      typical_ml: 56,
    },
    unassigned: [],
    ...overrides,
  };
}

let summary = summaryOf();
let isFailing = false;
let fountain: FountainSummaryResponseDTO;

/* Installed for the life of the process, so no request reaches the network. */
apiClient.defaults.adapter = async (config) => {
  if (isFailing) throw new Error('offline');
  const answers: Record<string, unknown> = {
    '/pets/1/litter-summary': summary,
    '/fountain': fountain,
  };
  return {
    data: answers[config.url ?? ''] ?? [],
    status: 200,
    statusText: 'OK',
    headers: {},
    config,
  };
};

const queryClients: QueryClient[] = [];

beforeEach(() => {
  summary = summaryOf();
  isFailing = false;
  fountain = { has_readings: true, yesterday_ml: 81, usual_ml: 78 };
});

afterEach(() => {
  cleanup();
  for (const client of queryClients.splice(0)) client.clear();
});

async function renderLitter(node: React.ReactNode) {
  await ensureTestI18n();
  i18n.addResourceBundle('en', 'translation', en, true, true);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  queryClients.push(client);
  client.setQueryData(['settings'], createDefaultSettingsResponse());
  await renderWithProviders(
    <QueryClientProvider client={client}>
      <RegionalPreferencesProvider>
        <PetContext.Provider
          value={{
            selectedPet: MILO,
            setSelectedPet: () => {},
            pets: [MILO],
            allPets: [MILO],
            isLoading: false,
            error: null,
          }}
        >
          <MemoryRouter>{node}</MemoryRouter>
        </PetContext.Provider>
      </RegionalPreferencesProvider>
    </QueryClientProvider>,
  );
}

const renderCard = () => renderLitter(<LitterBoxCard petId={1} />);
const renderPage = () => renderLitter(<LitterSummarySections pet={MILO} />);

describe('LitterBoxCard', () => {
  it('gives the count beside the usual range', async () => {
    await renderCard();
    assert.ok(await screen.findByText('No clear change in the number of pees'));
    assert.ok(
      screen.getByText(
        '11 pees in the last 7 full days. Expected for Milo: 8 to 14.',
      ),
    );
  });

  it('counts the good days while it is learning', async () => {
    summary = summaryOf({
      verdict: 'learning',
      good_days: 5,
      recent_pees: null,
      usual_pees: null,
    });
    await renderCard();
    assert.ok(await screen.findByText(/5 of 14 full days so far/));
  });

  it('calls an early range an estimate', async () => {
    summary = summaryOf({ good_days: 20 });
    await renderCard();
    assert.ok(await screen.findByText('No clear change so far'));
  });

  it('says to look at the cat when there are fewer pees', async () => {
    summary = summaryOf({ verdict: 'fewer', recent_pees: 3 });
    await renderCard();
    assert.ok(await screen.findByText('Fewer pees than usual'));
    assert.ok(screen.getByText(/look for pee outside the boxes/));
  });

  it('puts an offline box ahead of a usual count', async () => {
    summary = summaryOf({
      today_incomplete: true,
      boxes: [{ ...BOX, working: false }],
    });
    await renderCard();
    assert.ok(await screen.findByText('Today is incomplete'));
    assert.ok(screen.getByText(/Hall box offline since/));
  });

  it('puts a long time without a pee ahead of a usual count', async () => {
    summary = summaryOf({ long_pee_gap: { hours: 75 } });
    await renderCard();
    assert.ok(await screen.findByText('No pee recorded for 3 days'));
    assert.ok(screen.getByText(/call a vet today/));
    assert.equal(screen.queryByText(/No clear change/), null);
  });

  it('puts a long time without a pee ahead of an offline box', async () => {
    summary = summaryOf({
      long_pee_gap: { hours: 100 },
      today_incomplete: true,
      boxes: [{ ...BOX, working: false }],
    });
    await renderCard();
    assert.ok(await screen.findByText('No pee recorded for 4 days'));
    assert.ok(screen.getByText(/Some visits may be missing/));
    assert.ok(screen.getByText(/Hall box offline since/));
  });

  it('says so when a cat has no pee on record', async () => {
    summary = summaryOf({ long_pee_gap: { hours: null } });
    await renderCard();
    assert.ok(await screen.findByText('No pee recorded yet'));
  });

  it('mentions recent visits that left next to nothing', async () => {
    summary = summaryOf({
      small_pees: [subDays(NOW, 5), subDays(NOW, 1), NOW].map((at) =>
        at.toISOString(),
      ),
    });
    await renderCard();
    assert.ok(
      await screen.findByText(
        /2 visits in the last 2 days left little or no pee/,
      ),
    );
  });

  it('does not let an offline box hide a count that is off', async () => {
    summary = summaryOf({
      verdict: 'fewer',
      recent_pees: 3,
      today_incomplete: true,
      boxes: [{ ...BOX, working: false }],
    });
    await renderCard();
    assert.ok(await screen.findByText('Fewer pees than usual'));
    assert.ok(screen.getByText(/Hall box offline since/));
  });

  it('counts today apart from the comparison', async () => {
    const { days } = summaryOf();
    summary = summaryOf({
      days: days.map((day, index) =>
        index === 13 ? { ...day, pees: 10 } : day,
      ),
    });
    await renderCard();
    assert.ok(await screen.findByText('Today so far: 10 pees'));
  });

  it('tells 33 hours from a day', async () => {
    summary = summaryOf({ last_pee: subHours(NOW, 33).toISOString() });
    await renderCard();
    assert.ok(await screen.findByText('33 h ago'));
  });

  it('says when a recent visit has no cat', async () => {
    summary = summaryOf({
      unassigned: [
        { event_id: 7, timestamp: NOW.toISOString(), device_name: null },
      ],
    });
    await renderCard();
    assert.ok(await screen.findByText(/1 recent visit has no cat/));
    assert.equal(screen.queryByText(/boxes are working/), null);
  });

  it('keeps the vet line when the visits cannot be loaded', async () => {
    isFailing = true;
    await renderCard();
    assert.ok(await screen.findByText('Could not load litter box visits'));
    assert.ok(screen.getByText('Call a vet now, day or night.'));
  });
});

describe('LitterSummarySections', () => {
  it('gives one piece of advice when it has been long', async () => {
    summary = summaryOf({
      verdict: 'fewer',
      recent_pees: 0,
      long_pee_gap: { hours: 200 },
    });
    await renderPage();
    assert.ok(await screen.findByText(/call a vet today/));
    assert.ok(screen.getByText(/^0 pees in the last 7 full days/));
    assert.equal(screen.queryByText(/If you're unsure/), null);
  });

  it('offers to name the cat of a visit that has none', async () => {
    summary = summaryOf({
      unassigned: [
        {
          event_id: 7,
          timestamp: NOW.toISOString(),
          device_name: 'Attic box',
        },
      ],
    });
    await renderPage();
    assert.ok(await screen.findByText('1 visit has no cat'));
    assert.ok(screen.getByRole('button', { name: 'Choose cat' }));
  });

  it('says so when yesterday has no fountain total', async () => {
    fountain = { has_readings: true, yesterday_ml: null, usual_ml: 78 };
    await renderPage();
    assert.ok(await screen.findByText('No fountain total for yesterday.'));
  });

  it('leaves the fountain out of a house that has none', async () => {
    fountain = { has_readings: false, yesterday_ml: null, usual_ml: null };
    await renderPage();
    await screen.findByText('No clear change in the number of pees');
    assert.equal(screen.queryByText('Fountain, all cats'), null);
  });
});
