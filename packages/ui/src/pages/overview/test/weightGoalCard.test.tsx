import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { cleanup, screen } from '@testing-library/react';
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

/* Installed for the life of the process, so no request reaches the network. */
apiClient.defaults.adapter = async (config) => {
  const isStatus = config.url?.endsWith('/weight-status') ?? false;
  return {
    data: isStatus ? statuses : trends,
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

function arrowTone() {
  return document.querySelector('.trend-icon')?.getAttribute('class') ?? '';
}

/** Two weigh-ins far enough apart to be a gain. */
const GAINING: WeightTrendsResponseDTO = {
  ...TRENDS,
  points: [
    { ...TRENDS.points[0], weight: 6900 },
    { ...TRENDS.points[0], weight: 7230 },
  ],
};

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

  it('does not show a gain over the goal as good', async () => {
    trends = GAINING;
    await renderCard();
    await screen.findByText('680 g above goal');
    assert.match(arrowTone(), /gaining bad/);
  });

  it('shows a gain under the goal as good', async () => {
    trends = GAINING;
    statuses = [statusOf({ goal_g: 7600 })];
    await renderCard();
    await screen.findByText(/below goal/);
    assert.match(arrowTone(), /gaining good/);
  });

  it('shows only a gentle loss over the goal as good', async () => {
    const losing = (from: number) => ({
      ...TRENDS,
      points: [
        {
          ...TRENDS.points[0],
          weight: from,
          timestamp: new Date(NOW.getTime() - 14 * 86_400_000).toISOString(),
        },
        TRENDS.points[0],
      ],
    });
    trends = losing(7370);
    await renderCard();
    await screen.findByText('680 g above goal');
    assert.match(arrowTone(), /losing good/);
    cleanup();
    trends = losing(7780);
    await renderCard();
    await screen.findByText('680 g above goal');
    assert.match(arrowTone(), /losing bad/);
  });

  it('speaks a slow loss with the card', async () => {
    statuses = [statusOf({ slow_loss: SLOW_LOSS })];
    await renderCard();
    assert.ok(
      await screen.findByRole('button', { name: /Weight has drifted down/ }),
    );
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
