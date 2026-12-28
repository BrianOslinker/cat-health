import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from 'i18next';
import {
  createDefaultSettingsResponse,
  type GetDietaryNeedsResponse,
  type GetFoodDTO,
  type GetPetResponseDTO,
  type WeightStatusDTO,
} from 'shared';

import Health from '../Health.tsx';
import apiClient from '@/api/apiClient';
import { PetContext } from '@/contexts/PetContext';
import RegionalPreferencesProvider from '@/contexts/RegionalPreferencesProvider';
import en from '@/locales/en.json';
import { ensureTestI18n, renderWithProviders } from '@/test/render.tsx';

const LUNA: GetPetResponseDTO = {
  id: 1,
  name: 'Luna',
  breed: 'Ragdoll',
  birth_date: '2020-01-01',
  microchip: null,
  sex: 'female',
  altered: 'altered',
  presence: null,
  closed_at: null,
};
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
const WARNING = 'Losing weight quickly. Ask your vet before feeding less.';

type WeightCheck = 'answers' | 'fails' | 'hangs';

let needs = NEEDS;
let foods: GetFoodDTO[] = [];
let status = STATUS;
let weightCheck: WeightCheck = 'answers';
let client: QueryClient;

/* Installed for the life of the process, so no request reaches the network. */
apiClient.defaults.adapter = async (config) => {
  const url = config.url ?? '';
  let data: unknown = null;
  if (url.endsWith('/settings')) data = createDefaultSettingsResponse();
  if (url.endsWith('/foods')) data = foods;
  if (url.endsWith('/dietary-needs')) data = needs;
  if (url.endsWith('/weight-status')) {
    if (weightCheck === 'fails') throw new Error('no answer');
    if (weightCheck === 'hangs') await new Promise(() => {});
    data = [status];
  }
  return { data, status: 200, statusText: '', headers: {}, config };
};

beforeEach(() => {
  needs = NEEDS;
  foods = [KIBBLE];
  status = STATUS;
  weightCheck = 'answers';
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
          <Health />
        </PetContext.Provider>
      </RegionalPreferencesProvider>
    </QueryClientProvider>,
    { router: {} },
  );
}

/** The food card's words, once they hold `text`. */
async function foodCardWith(text: string): Promise<HTMLElement> {
  const card = await screen.findByRole('button', { name: /^Food/ });
  await waitFor(() => assert.ok(card.textContent?.includes(text), text));
  return card;
}

describe('the food card on Health', () => {
  it('leads with the grams of the only complete food', async () => {
    await show();
    const card = await foodCardWith('52g a day');
    assert.match(card.textContent ?? '', /Acme Indoor · 49–54 g/);
  });

  it('keeps the calories the grams come from', async () => {
    await show();
    const card = await foodCardWith('52g a day');
    assert.match(card.textContent ?? '', /Calories183–203 kcal/);
  });

  it('tells a screen reader the amount', async () => {
    await show();
    await screen.findByRole('button', { name: /^Food: 52 g a day/ });
  });

  it('follows the chosen food', async () => {
    foods = [KIBBLE, POUCH];
    needs = { ...NEEDS, main_food_id: 2 };
    await show();
    await foodCardWith('241g a day');
  });

  it('leads with the calories until a food is chosen', async () => {
    foods = [KIBBLE, POUCH];
    await show();
    const card = await foodCardWith('Choose a main food');
    assert.match(card.textContent ?? '', /183–203kcal a day/);
  });

  it('leads with the calories when the food has none saved', async () => {
    foods = [{ ...KIBBLE, calories_per_100g: null }];
    await show();
    const card = await foodCardWith('No calories saved');
    assert.match(card.textContent ?? '', /183–203kcal a day/);
  });

  it('links to a food without calories from its editor', async () => {
    foods = [{ ...KIBBLE, calories_per_100g: null }];
    await show();
    fireEvent.click(await foodCardWith('No calories saved'));
    const link = await screen.findByRole('link', {
      name: 'Add the calories of Acme Indoor',
    });
    assert.equal(link.getAttribute('href'), '/settings/foods/1');
  });

  it('warns while she loses weight too fast', async () => {
    status = {
      ...STATUS,
      alert: { since: '2026-06-04', loss_g: 388, loss_percent: 7 },
    };
    await show();
    const card = await foodCardWith(WARNING);
    assert.match(card.getAttribute('aria-label') ?? '', /Ask your vet/);
  });

  it('warns of it beside calories too', async () => {
    status = {
      ...STATUS,
      alert: { since: '2026-06-04', loss_g: 388, loss_percent: 7 },
    };
    foods = [KIBBLE, POUCH];
    await show();
    await foodCardWith('Choose a main food');
    await foodCardWith(WARNING);
    cleanup();

    foods = [{ ...KIBBLE, calories_per_100g: null }];
    await show();
    await foodCardWith('183–203');
    await foodCardWith(WARNING);
  });

  it('does not warn otherwise', async () => {
    await show();
    const card = await foodCardWith('52g a day');
    assert.ok(!card.textContent?.includes(WARNING));
  });

  it('holds the grams back until her weight is checked', async () => {
    weightCheck = 'hangs';
    await show();
    const card = await foodCardWith('183–203 kcal');
    await waitFor(() => assert.equal(client.isFetching(), 1));
    assert.ok(!card.textContent?.includes('g a day'));
  });

  it('says so when her weight cannot be checked', async () => {
    weightCheck = 'fails';
    await show();
    const card = await foodCardWith('Could not check for fast weight loss');
    assert.ok(!card.textContent?.includes('52g a day'));
  });

  it('takes the grams away when a later weight check fails', async () => {
    await show();
    await foodCardWith('52g a day');
    weightCheck = 'fails';
    await client.refetchQueries({ queryKey: ['weightStatus'] });
    const card = await foodCardWith('Could not check for fast weight loss');
    assert.ok(!card.textContent?.includes('52g a day'));
  });

  it('tells a screen reader what is missing', async () => {
    foods = [KIBBLE, POUCH];
    await show();
    await screen.findByRole('button', { name: /Choose a main food/ });
  });

  it('has no grams when her food is not tracked', async () => {
    needs = { ...NEEDS, food: { ...NEEDS.food, tracked: false } };
    await show();
    const card = await foodCardWith('No target');
    assert.ok(!card.textContent?.includes('g a day'));
  });
});
