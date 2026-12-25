import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from 'i18next';
import {
  createDefaultSettingsResponse,
  type GetDietaryNeedsResponse,
  type GetFoodDTO,
  type GetPetResponseDTO,
  type PutDietaryNeedsRequest,
} from 'shared';

import { FoodBandSheet } from '../components/FoodBandSheet.tsx';
import apiClient from '@/api/apiClient';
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

function food(id: number, name: string, food_type: GetFoodDTO['food_type']) {
  return {
    id,
    name,
    brand: null,
    food_type,
    barcode: null,
    moisture_percent: null,
    calories_per_100g: 374,
    nutrients: null,
    serving_size_g: null,
    notes: null,
    created_at: 0,
    updated_at: 0,
  } satisfies GetFoodDTO;
}
const KIBBLE = food(1, 'Kibble', 'complete_dry');
const POUCH = food(2, 'Pouch', 'complete_wet');
const TREAT = food(3, 'Crunchies', 'treat');

const NEEDS: GetDietaryNeedsResponse = {
  weight_kg: 5.4,
  target_weight_kg: 5.2,
  main_food_id: null,
  food: {
    tracked: true,
    setting: { preset: 'lose' },
    plan: ['fediaf-2025', 'aaha-2021'],
    band: null,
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

/* Installed for the life of the process, so no request reaches the network. */
apiClient.defaults.adapter = (config) =>
  Promise.resolve({
    data: createDefaultSettingsResponse(),
    status: 200,
    statusText: '',
    headers: {},
    config,
  });

let client: QueryClient;

afterEach(() => {
  cleanup();
  client.clear();
});

async function openEditor(foods: GetFoodDTO[]) {
  const saved: PutDietaryNeedsRequest[] = [];
  await ensureTestI18n();
  i18n.addResourceBundle('en', 'translation', en, true, true);
  client = new QueryClient();
  await renderWithProviders(
    <QueryClientProvider client={client}>
      <RegionalPreferencesProvider>
        <FoodBandSheet
          open
          onClose={() => {}}
          pet={LUNA}
          needs={NEEDS}
          foods={foods}
          today="2026-06-04"
          onSave={(change) => {
            saved.push(change);
            return Promise.resolve(true);
          }}
          error={null}
          isSaving={false}
        />
      </RegionalPreferencesProvider>
    </QueryClientProvider>,
    { router: {} },
  );
  await screen.findByLabelText('Target weight');
  return saved;
}

describe('the main food in the food editor', () => {
  it('is saved when chosen', async () => {
    const saved = await openEditor([KIBBLE, POUCH, TREAT]);
    fireEvent.change(screen.getByLabelText('Main food'), {
      target: { value: '2' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => assert.equal(saved[0]?.main_food_id, 2));
  });

  it('offers complete foods only', async () => {
    await openEditor([KIBBLE, POUCH, TREAT]);
    assert.equal(screen.queryByRole('option', { name: 'Crunchies' }), null);
  });

  it('is not asked for with one complete food', async () => {
    await openEditor([KIBBLE, TREAT]);
    assert.equal(screen.queryByLabelText('Main food'), null);
  });
});
