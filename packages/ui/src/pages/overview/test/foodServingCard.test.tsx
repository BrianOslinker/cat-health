import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { cleanup, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from 'i18next';
import {
  createDefaultSettingsResponse,
  type GetDietaryNeedsResponse,
  type GetFoodDTO,
  type WeightStatusDTO,
} from 'shared';

import FoodIntakeCard from '../components/FoodIntakeCard.tsx';
import apiClient from '@/api/apiClient';
import RegionalPreferencesProvider from '@/contexts/RegionalPreferencesProvider';
import en from '@/locales/en.json';
import { ensureTestI18n, renderWithProviders } from '@/test/render.tsx';

const KIBBLE: GetFoodDTO = {
  id: 1,
  name: 'Indoor',
  brand: 'Acme',
  food_type: 'complete_dry',
  barcode: null,
  moisture_percent: null,
  calories_per_100g: 374.4,
  nutrients: null,
  serving_size_g: null,
  notes: null,
  created_at: 0,
  updated_at: 0,
};
const POUCH: GetFoodDTO = {
  ...KIBBLE,
  id: 2,
  name: 'Pouch',
  food_type: 'complete_wet',
  calories_per_100g: 80,
};

const NEEDS: GetDietaryNeedsResponse = {
  weight_kg: 5.4,
  target_weight_kg: 5.2,
  main_food_id: null,
  food: {
    tracked: true,
    setting: { preset: 'lose' },
    plan: ['aaha-2021'],
    band: {
      target: 193,
      tolerance: 10,
      lower: 183,
      upper: 203,
      unit: 'kcal',
      adjustments: [],
      origin: { kind: 'custom', source_event_id: null },
    },
    gap: null,
  },
  water: {
    tracked: false,
    setting: { preset: 'normal' },
    plan: [],
    band: null,
    gap: null,
  },
};
const STATUS: WeightStatusDTO = {
  pet_id: 1,
  latest: null,
  goal_g: 5200,
  at_goal: false,
  alert: null,
  slow_loss: null,
};
const LOGGED = [
  {
    date: '2026-06-04',
    amount: 120,
    tracked: true,
    lowerBound: null,
    upperBound: null,
  },
];

let needs = NEEDS;
let foods: GetFoodDTO[] = [];
let status = STATUS;
let logged: unknown[] = [];
let client: QueryClient;

/* Installed for the life of the process, so no request reaches the network. */
apiClient.defaults.adapter = (config) => {
  const url = config.url ?? '';
  let data: unknown = logged;
  if (url.endsWith('/settings')) data = createDefaultSettingsResponse();
  if (url.endsWith('/foods')) data = foods;
  if (url.endsWith('/dietary-needs')) data = needs;
  if (url.endsWith('/weight-status')) data = [status];
  return Promise.resolve({
    data,
    status: 200,
    statusText: '',
    headers: {},
    config,
  });
};

beforeEach(() => {
  needs = NEEDS;
  foods = [KIBBLE];
  status = STATUS;
  logged = [];
});

afterEach(() => {
  cleanup();
  client.clear();
});

async function show() {
  await ensureTestI18n();
  i18n.addResourceBundle('en', 'translation', en, true, true);
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  return renderWithProviders(
    <QueryClientProvider client={client}>
      <RegionalPreferencesProvider>
        <FoodIntakeCard petId={1} />
      </RegionalPreferencesProvider>
    </QueryClientProvider>,
    { router: {} },
  );
}

/** Every request the card makes has been answered. */
async function settled() {
  await waitFor(() => {
    assert.ok(client.getQueryCache().getAll().length >= 5);
    assert.equal(client.isFetching(), 0);
  });
}

describe('the grams on the food card', () => {
  it('lead when no meal was ever logged', async () => {
    await show();
    await screen.findByText('52 g a day');
    assert.ok(screen.getByText('Acme Indoor'));
    assert.ok(screen.getByText('49–54 g · 193 kcal'));
  });

  it('stand under the chart when meals are logged', async () => {
    logged = LOGGED;
    await show();
    await screen.findByText('52 g a day');
    assert.ok(screen.getByText(/^120/));
  });

  it('follow the chosen food', async () => {
    foods = [KIBBLE, POUCH];
    needs = { ...NEEDS, main_food_id: 2 };
    await show();
    await screen.findByText('241 g a day');
  });

  it('ask for a choice between several foods', async () => {
    foods = [KIBBLE, POUCH];
    await show();
    const link = await screen.findByRole('link', {
      name: 'Choose a main food',
    });
    assert.equal(link.getAttribute('href'), '/health');
  });

  it('ask for the calories of a food without any', async () => {
    foods = [{ ...KIBBLE, calories_per_100g: null }];
    await show();
    const link = await screen.findByRole('link', {
      name: 'Add the calories of Acme Indoor',
    });
    assert.equal(link.getAttribute('href'), '/settings/foods/1');
  });

  it('come with a warning while she loses weight too fast', async () => {
    status = {
      ...STATUS,
      alert: { since: '2026-06-04', loss_g: 388, loss_percent: 7 },
    };
    await show();
    await screen.findByText(
      'Losing weight quickly. Ask your vet before feeding less.',
    );
  });

  it('come without a warning otherwise', async () => {
    await show();
    await settled();
    assert.equal(screen.queryByText(/Ask your vet/), null);
  });

  it('are left out when her food is not tracked', async () => {
    needs = { ...NEEDS, food: { ...NEEDS.food, tracked: false } };
    const { container } = await show();
    await settled();
    assert.equal(container.textContent, '');
  });

  it('are left out without a complete food', async () => {
    foods = [{ ...KIBBLE, food_type: 'treat' }];
    const { container } = await show();
    await settled();
    assert.equal(container.textContent, '');
  });
});
