import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import { act, cleanup, screen } from '@testing-library/react';
import { subDays } from 'date-fns';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from 'i18next';
import {
  createDefaultSettingsResponse,
  type GetPetResponseDTO,
  type LitterSummaryResponseDTO,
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

/* The dates below are in 2026, and the app adds the year to any other year's. */
mock.timers.enable({
  apis: ['Date'],
  now: new Date('2026-06-20T12:00:00.000Z'),
});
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

const SETTINGS = { ...createDefaultSettingsResponse(), timezone: 'UTC' };

let settings = SETTINGS;

let isFailing = false;
let statuses: WeightStatusDTO[] = [];
let trends = TRENDS;
let peeGaps: Record<string, LitterSummaryResponseDTO['long_pee_gap']> = {};

/* Installed for the life of the process, so no request reaches the network. */
apiClient.defaults.adapter = async (config) => {
  const url = config.url ?? '';
  let data: unknown = trends;
  if (isFailing) throw new Error('offline');
  if (url.endsWith('/weight-status')) data = statuses;
  if (url.endsWith('/settings')) data = settings;
  if (url.endsWith('/litter-summary')) {
    data = { long_pee_gap: peeGaps[url] ?? null };
  }
  return {
    data,
    status: 200,
    statusText: 'OK',
    headers: {},
    config,
  };
};

const queryClients: QueryClient[] = [];

beforeEach(() => {
  isFailing = false;
  statuses = [statusOf()];
  settings = SETTINGS;
  trends = TRENDS;
  peeGaps = {};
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
  client.setQueryData(['settings'], settings);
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

/** Words under the bar, whose numbers are set apart. */
const goalMark = (text: string) => (_: string, element: Element | null) =>
  element?.classList.contains('weight-goal-mark') === true &&
  element.textContent === text;

const distance = (text: string) => (_: string, element: Element | null) =>
  element?.className.includes?.('weight-goal-distance') === true &&
  element.textContent === text;

/** A weigh-in a day over two weeks, from one weight steadily to another. */
function trendsFrom(from: number, to: number): WeightTrendsResponseDTO {
  const points = Array.from({ length: 15 }, (_, index) => {
    const timestamp = subDays(NOW, 14 - index).toISOString();
    return {
      date: timestamp.slice(0, 10),
      weight: from + ((to - from) * index) / 14,
      timestamp,
      tracked: true,
    };
  });
  return { ...TRENDS, points, rangeStart: points[0].timestamp };
}

const GAINING = trendsFrom(6900, 7230);

describe('the weight card', () => {
  it('shows the weight and how far it is from the goal', async () => {
    await renderCard();
    assert.ok(await screen.findByText(distance('680 g above')));
    assert.ok(screen.getByText('7.18 kg'));
  });

  it('keeps the weight when a later refresh fails', async () => {
    await renderCard();
    await screen.findByText('7.18 kg');

    isFailing = true;
    await act(async () => {
      await queryClients[0].refetchQueries();
      /* The query library tells the card in a later turn. */
      await new Promise((resolve) => setTimeout(resolve, 10));
    });

    assert.ok(screen.getByText('7.18 kg'));
  });

  it('gives the time of the only weigh-in of the day', async () => {
    await renderCard();
    assert.ok(await screen.findByText(/^12:00/));
  });

  it('gives that time in the household time zone and format', async () => {
    settings = { ...SETTINGS, timezone: 'Asia/Tokyo', time_format: 'h24' };
    await renderCard();
    assert.ok(await screen.findByText('21:00'));
  });

  it('dates an older weigh-in as the chart does', async () => {
    const [point] = TRENDS.points;
    const older = { date: '2026-06-04', timestamp: '2026-06-04T12:00:00.000Z' };
    trends = { ...TRENDS, points: [{ ...point, ...older }] };
    statuses = [statusOf({ latest: { ...older, weight_g: 7180 } })];
    await renderCard();
    await screen.findByText('7.18 kg');
    assert.match(
      document.querySelector('.weight-time')?.textContent ?? '',
      /^(4 Jun|Jun 4)$/,
    );
  });

  it('claims no single time for the middle of several weigh-ins', async () => {
    const [point] = TRENDS.points;
    trends = { ...TRENDS, points: [{ ...point, weight: 7130 }, point] };
    await renderCard();
    assert.ok(await screen.findByText('today'));
    assert.equal(screen.queryByText(/^12:00/), null);
  });

  it('names the mark on the bar, for a screen reader too', async () => {
    await renderCard();
    const mark = await screen.findByText(goalMark('Goal 6.50 kg'));
    assert.equal(mark.closest('[aria-hidden]'), null);
    cleanup();
    statuses = [statusOf({ goal_g: null })];
    await renderCard();
    await screen.findByText('Set a goal weight');
    assert.equal(screen.queryByText('Goal'), null);
  });

  it('says how far off she is while she counts as at the goal', async () => {
    statuses = [statusOf({ goal_g: 7100, at_goal: true })];
    await renderCard();
    assert.ok(await screen.findByText(goalMark('At goal 7.10 kg')));
    assert.ok(screen.getByText(distance('80 g above')));
  });

  it('says only the distance when she is well below the goal', async () => {
    statuses = [statusOf({ goal_g: 7600 })];
    await renderCard();
    assert.ok(await screen.findByText(distance('420 g below')));
    assert.equal(screen.queryByText(/vet/), null);
  });

  it('points past the end of the bar for a weight beyond it', async () => {
    await renderCard();
    await screen.findByText(distance('680 g above'));
    assert.equal(document.querySelector('.past-end'), null);
    cleanup();
    statuses = [statusOf({ goal_g: 5000 })];
    await renderCard();
    await screen.findByText(distance('2,180 g above'));
    assert.ok(document.querySelector('.past-end:not(.below)'));
    cleanup();
    statuses = [statusOf({ goal_g: 9000 })];
    await renderCard();
    await screen.findByText(distance('1,820 g below'));
    assert.ok(document.querySelector('.past-end.below'));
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
    assert.equal(screen.queryByText(distance('680 g above')), null);
  });

  it('puts a fast-loss warning in place of the goal', async () => {
    statuses = [statusOf({ alert: ALERT })];
    await renderCard();
    assert.ok(
      await screen.findByText(/^Down 390 g \(7%\) since (4 Jun|Jun 4)\.$/),
    );
    assert.ok(screen.getByText('Call your vet.'));
    assert.equal(document.querySelector('.trend-icon'), null);
    assert.equal(screen.queryByText(distance('680 g above')), null);
  });

  it('puts a slow loss under the goal, not in its place', async () => {
    statuses = [statusOf({ slow_loss: SLOW_LOSS })];
    await renderCard();
    assert.ok(await screen.findByText('Weight has drifted down'));
    assert.ok(
      screen.getByText(/^300 g \(5%\) lower than around (17 May|May 17)\.$/),
    );
    assert.ok(screen.getByText(distance('680 g above')));
  });

  it('drops the two-week arrow beside a slow loss', async () => {
    trends = GAINING;
    await renderCard();
    await screen.findByText(distance('680 g above'));
    assert.ok(document.querySelector('.trend-icon'));
    cleanup();
    statuses = [statusOf({ slow_loss: SLOW_LOSS })];
    await renderCard();
    await screen.findByText('Weight has drifted down');
    assert.equal(document.querySelector('.trend-icon'), null);
  });

  it('names the way the weight went', async () => {
    trends = GAINING;
    await renderCard();
    assert.ok(await screen.findByText('Gaining'));
    cleanup();
    trends = trendsFrom(7430, 7230);
    await renderCard();
    assert.ok(await screen.findByText('Losing'));
    cleanup();
    trends = trendsFrom(7230, 7230);
    await renderCard();
    assert.ok(await screen.findByText('Steady'));
  });

  it('puts the distance on the side the weight is on', async () => {
    await renderCard();
    const above = await screen.findByText(distance('680 g above'));
    assert.equal(above.classList.contains('below'), false);
    cleanup();
    statuses = [statusOf({ goal_g: 7600 })];
    await renderCard();
    const below = await screen.findByText(distance('420 g below'));
    assert.ok(below.classList.contains('below'));
  });

  it('colours the arrow by the goal, and not without one', async () => {
    const arrow = () => document.querySelector('.trend-icon')?.classList;
    trends = GAINING;
    await renderCard();
    await screen.findByText('Gaining');
    assert.ok(arrow()?.contains('bad'));
    cleanup();
    statuses = [statusOf({ goal_g: null })];
    await renderCard();
    await screen.findByText('Gaining');
    assert.ok(arrow()?.contains('neutral'));
  });

  it('leaves the arrow out until there are enough weighed days', async () => {
    await renderCard();
    await screen.findByText(distance('680 g above'));
    assert.equal(document.querySelector('.trend-icon'), null);
  });

  it('leaves the arrow out on a day nothing could weigh her', async () => {
    trends = { ...GAINING, todayTracked: false };
    await renderCard();
    await screen.findByText(/^Last weighed /);
    assert.equal(document.querySelector('.trend-icon'), null);
  });

  it('speaks the arrow and since when', async () => {
    trends = {
      ...GAINING,
      points: GAINING.points.map((point, index) => ({
        ...point,
        date: `2026-06-${String(index + 1).padStart(2, '0')}`,
        timestamp: `2026-06-${String(index + 1).padStart(2, '0')}T12:00:00.000Z`,
      })),
    };
    await renderCard();
    assert.ok(await screen.findByText(/^gaining since (1 Jun|Jun 1)$/));
  });

  it('dates both ends of the chart', async () => {
    trends = {
      ...GAINING,
      points: GAINING.points.map((point, index) => ({
        ...point,
        date: `2026-06-${String(index + 1).padStart(2, '0')}`,
        timestamp: `2026-06-${String(index + 1).padStart(2, '0')}T12:00:00.000Z`,
      })),
      rangeEnd: '2026-06-15T18:00:00.000Z',
    };
    await renderCard();
    assert.ok(await screen.findByText(/^(1 Jun|Jun 1)$/));
    assert.ok(screen.getByText(/^(15 Jun|Jun 15)$/));
  });

  it('dates a chart of a single day once', async () => {
    trends = {
      ...TRENDS,
      points: [
        {
          ...TRENDS.points[0],
          date: '2026-06-15',
          timestamp: '2026-06-15T12:00:00.000Z',
        },
      ],
      rangeEnd: '2026-06-15T18:00:00.000Z',
    };
    await renderCard();
    await screen.findByText(distance('680 g above'));
    assert.ok(screen.getByText(/^(15 Jun|Jun 15)$/));
  });

  it('names itself and links to the weight page', async () => {
    await renderCard();
    assert.ok(await screen.findByRole('heading', { name: 'Weight' }));
    const link = screen.getByRole('link', { name: 'Open weight details' });
    assert.equal(link.getAttribute('href'), '/overview/weight');
    assert.equal(link.textContent, 'Details');
  });

  it('keeps the link with nothing weighed yet', async () => {
    trends = { ...TRENDS, points: [] };
    await renderCard();
    assert.ok(await screen.findByText('No weight data available'));
    assert.ok(screen.getByRole('link', { name: 'Open weight details' }));
  });
});

describe('the pet switcher', () => {
  it('marks only the cat with a warning', async () => {
    statuses = [statusOf(), statusOf({ pet_id: 2, alert: ALERT })];
    await renderCard();
    assert.ok(await screen.findByTitle('Milo: Lost weight quickly'));
    assert.ok(screen.getByTitle('Luna'));
  });

  it('marks a cat that has gone long without a pee', async () => {
    peeGaps = { '/pets/2/litter-summary': { hours: 99 } };
    await renderCard();
    assert.ok(await screen.findByTitle('Milo: No pee recorded for 4 days'));
    assert.ok(screen.getByTitle('Luna'));
  });

  it('names the missing pee before the lost weight', async () => {
    statuses = [statusOf(), statusOf({ pet_id: 2, alert: ALERT })];
    peeGaps = { '/pets/2/litter-summary': { hours: 99 } };
    await renderCard();
    assert.ok(
      await screen.findByTitle(
        'Milo: No pee recorded for 4 days. Lost weight quickly',
      ),
    );
  });
});
