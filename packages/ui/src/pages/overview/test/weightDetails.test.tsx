import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from 'i18next';
import {
  createDefaultSettingsResponse,
  type GetPetResponseDTO,
  type WeighInDTO,
  type WeightStatusDTO,
  type WeightTrendsResponseDTO,
} from 'shared';

import WeightDetails from '../WeightDetails.tsx';
import apiClient from '@/api/apiClient';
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

const DAY_MS = 86_400_000;
/* The dates below are in 2026, and the app adds the year to any other year's. */
mock.timers.enable({
  apis: ['Date'],
  now: new Date('2026-06-20T12:00:00.000Z'),
});
const NOW = Date.now();

function weighIn(daysAgo: number, overrides: Partial<WeighInDTO>): WeighInDTO {
  const timestamp = new Date(NOW - daysAgo * DAY_MS).toISOString();
  return {
    date: timestamp.slice(0, 10),
    timestamp,
    weight_g: 7180,
    device_id: 1,
    device_name: 'Hall box',
    ...overrides,
  };
}

function statusOf(overrides: Partial<WeightStatusDTO> = {}): WeightStatusDTO {
  return {
    pet_id: 1,
    latest: {
      date: new Date(NOW).toISOString().slice(0, 10),
      weight_g: 7180,
      timestamp: new Date(NOW).toISOString(),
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
let weighIns: WeighInDTO[] = [];
let requests: { url?: string; body: unknown }[] = [];
/** Two weeks of days, rising from 6.9 kg. */
const TRENDS: WeightTrendsResponseDTO = {
  points: Array.from({ length: 15 }, (_, index) => {
    const timestamp = new Date(NOW - (14 - index) * 86_400_000).toISOString();
    return {
      date: timestamp.slice(0, 10),
      weight: 6900 + 20 * index,
      timestamp,
      tracked: true,
    };
  }),
  untrackedIntervals: [],
  untrackedDayIntervals: [],
  rangeStart: new Date(NOW - 14 * 86_400_000).toISOString(),
  rangeEnd: new Date(NOW).toISOString(),
  todayTracked: true,
};
let daysAsked: unknown[] = [];
let statusFails = false;
/** Holds back the answers for any span but the first, until called. */
let held: Promise<void> | null = null;

/* Installed for the life of the process, so no request reaches the network. */
apiClient.defaults.adapter = async (config) => {
  const isStatus = config.url?.endsWith('/weight-status') ?? false;
  if (config.method !== 'get') {
    requests.push({
      url: config.url,
      body: config.data ? JSON.parse(config.data) : null,
    });
  } else if (config.url?.endsWith('/weigh-ins')) {
    daysAsked.push(config.params?.days);
  }
  if (isStatus && statusFails) throw new Error('not here');
  if (held && config.params?.days !== 30 && !isStatus) await held;
  if (config.url?.endsWith('/devices')) {
    return { data: [], status: 200, statusText: 'OK', headers: {}, config };
  }
  if (config.url?.includes('/weight-trends/')) {
    return { data: TRENDS, status: 200, statusText: 'OK', headers: {}, config };
  }
  return {
    data: isStatus ? statuses : config.method === 'get' ? weighIns : {},
    status: 200,
    statusText: 'OK',
    headers: {},
    config,
  };
};

const queryClients: QueryClient[] = [];

beforeEach(() => {
  statuses = [statusOf()];
  weighIns = [
    weighIn(0, {}),
    weighIn(1, { weight_g: 7240, device_id: 2, device_name: 'Upstairs box' }),
  ];
  requests = [];
  daysAsked = [];
  statusFails = false;
  held = null;
});

afterEach(() => {
  cleanup();
  for (const client of queryClients.splice(0)) client.clear();
});

async function renderPage() {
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
            pets: [LUNA],
            allPets: [LUNA],
            isLoading: false,
            error: null,
          }}
        >
          <WeightDetails />
        </PetContext.Provider>
      </RegionalPreferencesProvider>
    </QueryClientProvider>,
    { router: {} },
  );
}

/** The distance under the bar, whose grams are set apart from its side. */
const distance = (text: string) => (_: string, element: Element | null) =>
  element?.className.includes?.('weight-goal-distance') === true &&
  element.textContent === text;

/** The goal bar above the chart says the same words. */
const CHART_GOAL = { selector: '.time-line-chart-level *' };

describe('the weight page', () => {
  it('says the weight and its trend as the Overview card does', async () => {
    await renderPage();
    assert.ok(await screen.findByText('Gaining'));
    assert.equal(
      document.querySelector('.weight-reading .weight-value')?.textContent,
      '7.18 kg',
    );
  });

  it('lists each weigh-in with the box that took it', async () => {
    await renderPage();
    const row = (await screen.findByText('7.24 kg')).closest('li');
    assert.match(row?.textContent ?? '', /Upstairs box/);
    assert.doesNotMatch(row?.textContent ?? '', /Hall box/);
  });

  it('draws the goal line and how far she is from it', async () => {
    await renderPage();
    assert.ok(await screen.findByText('Goal 6.50 kg', CHART_GOAL));
    assert.ok(screen.getByText(distance('680 g above')));
    assert.equal(document.querySelectorAll('.time-line-chart-dots').length, 2);
  });

  it('draws each weigh-in as a dot of its own', async () => {
    weighIns = [weighIn(0, {}), weighIn(1, {}), weighIn(2, {})];
    await renderPage();
    await screen.findByText('Goal 6.50 kg', CHART_GOAL);
    const dots = document.querySelector('.time-line-chart-dots path');
    assert.equal(dots?.getAttribute('d')?.match(/M/g)?.length, 3);
  });

  it('starts the line at the oldest dot, not at the end of its day', async () => {
    weighIns = [
      weighIn(0, {}),
      weighIn(5, { weight_g: 7100 }),
      weighIn(5.2, { weight_g: 7300 }),
      weighIn(5.4, { weight_g: 7200 }),
    ];
    await renderPage();
    await screen.findByText('Goal 6.50 kg', CHART_GOAL);
    const startOf = (selector: string) =>
      document.querySelector(selector)?.getAttribute('d')?.split(' ')[1];
    const oldest = startOf('.time-line-chart-dots path');
    assert.ok(oldest);
    assert.equal(startOf('.time-line-chart-line'), oldest);
    assert.equal(startOf('.time-line-chart-area'), oldest);
  });

  it('picks a day at its middle weigh-in, not at its last', async () => {
    const user = userEvent.setup();
    const upstairs = { device_id: 2, device_name: 'Upstairs box' };
    weighIns = [
      weighIn(0, {}),
      weighIn(3, { weight_g: 7300, ...upstairs }),
      weighIn(3.1, { weight_g: 7100 }),
      weighIn(3.3, { weight_g: 7200 }),
      weighIn(6, {}),
    ];
    await renderPage();
    await user.click(await screen.findByRole('slider'));
    await user.keyboard('{End}{ArrowLeft}');
    const dot = document.querySelector<HTMLElement>(
      '.time-line-chart-reader .time-line-chart-dot',
    );
    assert.match(screen.getByRole('slider').ariaValueText ?? '', /7\.20 kg/);
    assert.equal(
      dot?.style.background,
      document.querySelector<HTMLElement>('.weight-history-chart-key')?.style
        .background,
    );
    assert.ok(
      Math.abs(parseFloat(dot?.style.left ?? '') - (1 - 3.3 / 30) * 100) < 0.01,
      `the dot is at ${dot?.style.left}`,
    );
  });

  it('draws the line on to the newest dot', async () => {
    weighIns = [
      weighIn(0, { weight_g: 7300 }),
      weighIn(0.1, { weight_g: 7100 }),
      weighIn(0.3, { weight_g: 7200 }),
      weighIn(5, {}),
    ];
    await renderPage();
    await screen.findByText('Goal 6.50 kg', CHART_GOAL);
    const line = document
      .querySelector('.time-line-chart-line')
      ?.getAttribute('d');
    assert.match(line ?? '', /400(\.0+)?[ ,][\d.]+$/);
  });

  it('makes room between the dots by the days drawn', async () => {
    const user = userEvent.setup();
    const chart = () => document.querySelector('.weight-history-chart');
    weighIns = [weighIn(0, {}), weighIn(20, {})];
    await renderPage();
    await screen.findByText('Goal 6.50 kg', CHART_GOAL);
    assert.ok(chart()?.classList.contains('roomy'));
    await user.click(screen.getByRole('radio', { name: '90 days' }));
    await waitFor(() => assert.ok(chart()?.classList.contains('close')));
    await user.click(screen.getByRole('radio', { name: 'All' }));
    await waitFor(() => assert.ok(chart()?.classList.contains('roomy')));
  });

  it('packs the dots over a long history', async () => {
    const user = userEvent.setup();
    weighIns = [weighIn(0, {}), weighIn(200, {})];
    await renderPage();
    await user.click(await screen.findByRole('radio', { name: 'All' }));
    await waitFor(() =>
      assert.ok(document.querySelector('.weight-history-chart.packed')),
    );
  });

  it('asks for the time span chosen', async () => {
    const user = userEvent.setup();
    await renderPage();
    await screen.findByText('Goal 6.50 kg', CHART_GOAL);
    await user.click(screen.getByRole('radio', { name: '90 days' }));
    await user.click(screen.getByRole('radio', { name: 'All' }));
    await waitFor(() => assert.deepEqual(daysAsked, [30, 90, undefined]));
  });

  it('shows older days when asked', async () => {
    weighIns = Array.from({ length: 16 }, (_, i) =>
      weighIn(i, { weight_g: 7000 + i * 10 }),
    );
    const user = userEvent.setup();
    await renderPage();
    await screen.findByText('Goal 6.50 kg', CHART_GOAL);
    assert.equal(screen.queryByText('7.15 kg'), null);
    await user.click(screen.getByRole('button', { name: 'Show earlier days' }));
    assert.ok(screen.getByText('7.15 kg'));
  });

  it('says when the warnings could not be loaded', async () => {
    statusFails = true;
    await renderPage();
    assert.ok(
      await screen.findByText(
        'Could not load the goal and any weight warnings.',
      ),
    );
  });

  it('keeps the shown span while another one loads', async () => {
    const user = userEvent.setup();
    await renderPage();
    await screen.findByText('Goal 6.50 kg', CHART_GOAL);
    const axis = () =>
      document.querySelector('.weight-history-chart-axis')?.textContent;
    const before = axis();
    let release = () => {};
    held = new Promise((resolve) => (release = resolve));
    await user.click(screen.getByRole('radio', { name: '90 days' }));
    assert.equal(axis(), before);
    release();
    await waitFor(() => assert.notEqual(axis(), before));
  });

  it('gives the year of a weigh-in from another year', async () => {
    weighIns = [weighIn(0, {}), weighIn(400, {})];
    await renderPage();
    const year = new Date(NOW - 400 * DAY_MS).getFullYear();
    assert.ok(
      await screen.findByRole('heading', { name: new RegExp(String(year)) }),
    );
  });

  it('says so when there is nothing to show', async () => {
    weighIns = [];
    await renderPage();
    assert.ok(await screen.findByText('No weigh-ins in this time.'));
  });

  it('dismisses a warning', async () => {
    statuses = [statusOf({ alert: ALERT })];
    const user = userEvent.setup();
    await renderPage();
    assert.ok(
      await screen.findByText(/Down 390 g \(7%\) since (4 Jun|Jun 4)\./),
    );
    assert.ok(screen.getByText('Eating little or nothing for 24 hours?'));
    await user.click(screen.getByRole('button', { name: 'Dismiss warning' }));
    await waitFor(() => assert.equal(requests.length, 1));
    assert.equal(requests[0].url, '/pets/1/weight-alert/dismiss');
  });

  it('dismisses a note about a slow loss', async () => {
    statuses = [statusOf({ slow_loss: SLOW_LOSS })];
    const user = userEvent.setup();
    await renderPage();
    assert.ok(
      await screen.findByText(
        /300 g \(5%\) lower over the last 4 weeks than from (4 May|May 4) to (31 May|May 31)\./,
      ),
    );
    await user.click(screen.getByRole('button', { name: 'Dismiss note' }));
    await waitFor(() => assert.equal(requests.length, 1));
    assert.equal(requests[0].url, '/pets/1/slow-weight-loss/dismiss');
  });
});

describe('the goal editor on the weight page', () => {
  it('opens from a button when there is no goal to tap', async () => {
    statuses = [statusOf({ goal_g: null })];
    const user = userEvent.setup();
    await renderPage();
    await user.click(
      await screen.findByRole('button', { name: 'Set a goal weight' }),
    );
    assert.ok(await screen.findByRole('textbox', { name: 'Goal weight' }));
  });

  async function openSheet() {
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole('button', { name: /^Change goal/ }),
    );
    return {
      user,
      field: await screen.findByRole('textbox', { name: 'Goal weight' }),
    };
  }

  it('saves the goal typed', async () => {
    await renderPage();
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
    await renderPage();
    const { user, field } = await openSheet();
    await user.clear(field);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => assert.equal(requests.length, 1));
    assert.deepEqual(requests[0].body, { target_weight_kg: null });
  });
});
