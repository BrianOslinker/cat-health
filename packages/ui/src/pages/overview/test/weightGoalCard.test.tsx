import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from 'i18next';
import {
  createDefaultSettingsResponse,
  type GetPetResponseDTO,
  type WeightStatusDTO,
  type WeightTrendsResponseDTO,
} from 'shared';

import WeightTrendCard from '../components/WeightTrendCard.tsx';
import apiClient from '@/api/apiClient';
import PetSelector from '@/components/navigation/PetSelector';
import { PetContext } from '@/contexts/PetContext';
import RegionalPreferencesProvider from '@/contexts/RegionalPreferencesProvider';
import en from '@/locales/en.json';
import { ensureTestI18n, renderWithProviders } from '@/test/render.tsx';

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
const MILO: GetPetResponseDTO = { ...LUNA, id: 2, name: 'Milo' };

const NOW = new Date();
const TRENDS: WeightTrendsResponseDTO = {
  points: [
    {
      date: NOW.toISOString().slice(0, 10),
      weight: 7230,
      timestamp: NOW.toISOString(),
      tracked: true,
    },
  ],
  untrackedIntervals: [],
  untrackedDayIntervals: [],
  rangeStart: new Date(NOW.getTime() - 86_400_000).toISOString(),
  rangeEnd: NOW.toISOString(),
  todayTracked: true,
};

function statusOf(overrides: Partial<WeightStatusDTO> = {}): WeightStatusDTO {
  return {
    pet_id: 1,
    latest: {
      date: NOW.toISOString().slice(0, 10),
      weight_g: 7180,
      timestamp: NOW.toISOString(),
    },
    goal_g: 6500,
    at_goal: false,
    alert: null,
    slow_loss: null,
    ...overrides,
  };
}

const ALERT = { since: '2026-06-04', loss_g: 388, loss_percent: 7 };

const SLOW_LOSS = {
  loss_g: 304,
  loss_percent: 5,
  before_from: '2026-05-04',
  before_to: '2026-05-31',
};

let statuses: WeightStatusDTO[] = [];
let trends = TRENDS;
let requests: { method?: string; url?: string; body: unknown }[] = [];

/* Installed for the life of the process, so no request reaches the network. */
apiClient.defaults.adapter = async (config) => {
  const isStatus = config.url?.endsWith('/weight-status') ?? false;
  if (config.method !== 'get') {
    requests.push({
      method: config.method,
      url: config.url,
      body: config.data ? JSON.parse(config.data) : null,
    });
  }
  return {
    data: isStatus ? statuses : config.method === 'get' ? trends : {},
    status: 200,
    statusText: 'OK',
    headers: {},
    config,
  };
};

const queryClients: QueryClient[] = [];

beforeEach(() => {
  statuses = [statusOf()];
  trends = TRENDS;
  requests = [];
});

afterEach(() => {
  cleanup();
  for (const client of queryClients.splice(0)) client.clear();
});

async function renderCard() {
  await ensureTestI18n();
  i18n.addResourceBundle('en', 'translation', en, true, true);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { gcTime: 0 } },
  });
  queryClients.push(client);
  client.setQueryData(['settings'], createDefaultSettingsResponse());
  await renderWithProviders(
    <QueryClientProvider client={client}>
      <RegionalPreferencesProvider>
        <PetContext.Provider
          value={{
            selectedPet: LUNA,
            setSelectedPet: () => {},
            pets: [LUNA, MILO],
            allPets: [LUNA, MILO],
            isLoading: false,
            error: null,
          }}
        >
          <PetSelector />
          <WeightTrendCard petId={1} />
        </PetContext.Provider>
      </RegionalPreferencesProvider>
    </QueryClientProvider>,
    { router: {} },
  );
}

describe('the weight card', () => {
  it('shows the weight and how far it is from the goal', async () => {
    await renderCard();
    assert.ok(await screen.findByText('680 g above goal'));
    assert.ok(screen.getByText('7.18 kg'));
    assert.ok(screen.getByText('6.50 kg'));
  });

  it('suggests a vet when she is well below the goal', async () => {
    statuses = [statusOf({ goal_g: 7600 })];
    await renderCard();
    assert.ok(
      await screen.findByText('420 g below goal. Check with your vet.'),
    );
  });

  it('offers to set a goal when there is none', async () => {
    statuses = [statusOf({ goal_g: null })];
    await renderCard();
    assert.ok(await screen.findByText('Set a goal weight'));
  });

  it('claims no distance on a day nothing could weigh her', async () => {
    trends = { ...TRENDS, todayTracked: false };
    await renderCard();
    assert.ok(await screen.findByText(/^Last weighed /));
    assert.equal(screen.queryByText('680 g above goal'), null);
  });

  it('puts a fast-loss warning in place of the goal', async () => {
    statuses = [statusOf({ alert: ALERT })];
    await renderCard();
    assert.ok(
      await screen.findByText(/^Down 390 g \(7%\) since (4 Jun|Jun 4)\.$/),
    );
    assert.ok(screen.getByText('Call your vet.'));
    assert.equal(document.querySelector('.trend-icon'), null);
    assert.equal(screen.queryByText('680 g above goal'), null);
  });

  it('puts a slow loss under the goal, not in its place', async () => {
    statuses = [statusOf({ slow_loss: SLOW_LOSS })];
    await renderCard();
    assert.ok(await screen.findByText('Weight has drifted down'));
    assert.ok(
      screen.getByText(
        /^300 g \(5%\) lower than around (17 May|May 17)\. Worth mentioning to your vet\.$/,
      ),
    );
    assert.ok(screen.getByText('680 g above goal'));
  });

  it('drops the two-week arrow beside a slow loss', async () => {
    await renderCard();
    await screen.findByText('680 g above goal');
    assert.ok(document.querySelector('.trend-icon'));
    cleanup();
    statuses = [statusOf({ slow_loss: SLOW_LOSS })];
    await renderCard();
    await screen.findByText('Weight has drifted down');
    assert.equal(document.querySelector('.trend-icon'), null);
  });

  it('speaks a slow loss with the card', async () => {
    statuses = [statusOf({ slow_loss: SLOW_LOSS })];
    await renderCard();
    assert.ok(
      await screen.findByRole('button', { name: /Weight has drifted down/ }),
    );
  });
});

describe('the goal sheet', () => {
  async function openSheet() {
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole('button', { name: /Luna's weight and goal/ }),
    );
    return {
      user,
      field: await screen.findByRole('textbox', { name: 'Goal weight' }),
    };
  }

  it('saves the goal typed', async () => {
    await renderCard();
    const { user, field } = await openSheet();
    await user.clear(field);
    await user.type(field, '6,8');
    assert.ok(screen.getByText('380 g below the current weight, 7.18 kg'));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => assert.equal(requests.length, 1));
    assert.equal(requests[0].url, '/pets/1/dietary-needs');
    assert.deepEqual(requests[0].body, { target_weight_kg: 6.8 });
  });

  it('clears the goal when left empty', async () => {
    await renderCard();
    const { user, field } = await openSheet();
    await user.clear(field);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => assert.equal(requests.length, 1));
    assert.deepEqual(requests[0].body, { target_weight_kg: null });
  });

  it('dismisses a warning', async () => {
    statuses = [statusOf({ alert: ALERT })];
    await renderCard();
    const { user } = await openSheet();
    assert.ok(screen.getByText('Eating little or nothing for 24 hours?'));
    await user.click(screen.getByRole('button', { name: 'Dismiss warning' }));
    await waitFor(() => assert.equal(requests.length, 1));
    assert.equal(requests[0].url, '/pets/1/weight-alert/dismiss');
  });

  it('dismisses a note about a slow loss', async () => {
    statuses = [statusOf({ slow_loss: SLOW_LOSS })];
    await renderCard();
    const { user } = await openSheet();
    assert.ok(
      screen.getByText(
        /300 g \(5%\) lower over the last 4 weeks than from (4 May|May 4) to (31 May|May 31)\./,
      ),
    );
    await user.click(screen.getByRole('button', { name: 'Dismiss note' }));
    await waitFor(() => assert.equal(requests.length, 1));
    assert.equal(requests[0].url, '/pets/1/slow-weight-loss/dismiss');
  });
});

describe('the pet switcher', () => {
  it('marks only the cat with a warning', async () => {
    statuses = [statusOf(), statusOf({ pet_id: 2, alert: ALERT })];
    await renderCard();
    assert.ok(await screen.findByTitle('Milo, lost weight quickly'));
    assert.ok(screen.getByTitle('Luna'));
  });
});
