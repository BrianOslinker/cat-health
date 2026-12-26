import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { createDefaultSettingsResponse, type GetPetResponseDTO } from 'shared';

import Settings from '../Settings.tsx';
import Overview from '../../overview/Overview.tsx';
import apiClient from '@/api/apiClient';
import { PetContext } from '@/contexts/PetContext';
import RegionalPreferencesProvider from '@/contexts/RegionalPreferencesProvider';
import { renderWithProviders } from '@/test/render.tsx';

let saved = createDefaultSettingsResponse();
let saveFails = false;
let settingsLoad: Promise<void> | null = null;
let saveHeld: Promise<void> | null = null;
let releaseSave = () => {};
let saves = 0;

/* Only the settings answer. Everything else stays loading, which is all the
   Overview needs to draw its header. */
apiClient.defaults.adapter = async (config) => {
  if (config.url !== '/settings') return await new Promise(() => {});
  if (config.method === 'patch') {
    saves += 1;
    if (saveHeld) await saveHeld;
    if (saveFails) throw new Error('save failed');
    saved = { ...saved, ...JSON.parse(String(config.data)) };
  } else if (settingsLoad) {
    await settingsLoad;
  }
  return { data: saved, status: 200, statusText: 'OK', headers: {}, config };
};

const clients: QueryClient[] = [];

afterEach(() => {
  cleanup();
  saved = createDefaultSettingsResponse();
  saveFails = false;
  settingsLoad = null;
  releaseSave();
  saveHeld = null;
  saves = 0;
  for (const client of clients.splice(0)) client.clear();
});

const PET = { id: 1, name: 'Luna', closed_at: null } as GetPetResponseDTO;

async function open(path: '/' | '/settings') {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: 0 },
    },
  });
  clients.push(client);
  const router = createMemoryRouter(
    [
      { path: '/', element: <Overview /> },
      { path: '/settings', element: <Settings /> },
    ],
    { initialEntries: [path] },
  );
  await renderWithProviders(
    <QueryClientProvider client={client}>
      <RegionalPreferencesProvider>
        <PetContext.Provider
          value={{
            selectedPet: PET,
            setSelectedPet: () => {},
            pets: [PET],
            allPets: [PET],
            isLoading: false,
            error: null,
          }}
        >
          <RouterProvider router={router} />
        </PetContext.Provider>
      </RegionalPreferencesProvider>
    </QueryClientProvider>,
  );
  return { client, router };
}

const logFoodButtons = () =>
  screen.queryAllByRole('button', { name: 'Log Food' });
const toggle = () =>
  screen.findByRole<HTMLInputElement>('switch', { name: 'Log food button' });

describe('Log food button setting', () => {
  it('shows the button in both places by default', async () => {
    await open('/');
    // The header's and the floating one; CSS shows one of them at any width.
    await waitFor(() => assert.equal(logFoodButtons().length, 2));
  });

  it('hides both, without showing them while the settings load', async () => {
    saved = { ...saved, show_log_food_button: false };
    let release = () => {};
    settingsLoad = new Promise((resolve) => (release = resolve));
    const { client } = await open('/');

    assert.equal(logFoodButtons().length, 0);
    release();
    await waitFor(() =>
      assert.equal(client.getQueryState(['settings'])?.status, 'success'),
    );
    assert.equal(logFoodButtons().length, 0);
  });

  it('is switched off in Settings and gone from the Overview', async () => {
    const user = userEvent.setup();
    const { router } = await open('/settings');
    await waitFor(async () => assert.equal((await toggle()).disabled, false));
    assert.equal((await toggle()).checked, true);

    await user.click(await toggle());
    await waitFor(() => assert.equal(saved.show_log_food_button, false));
    await waitFor(async () => assert.equal((await toggle()).disabled, false));
    assert.equal((await toggle()).checked, false);

    await router.navigate('/');
    await screen.findByRole('heading', { name: 'Overview' });
    assert.equal(logFoodButtons().length, 0);
  });

  it('keeps the keyboard on the switch while it saves', async () => {
    saveHeld = new Promise((resolve) => (releaseSave = resolve));
    const user = userEvent.setup();
    await open('/settings');
    await waitFor(async () => assert.equal((await toggle()).disabled, false));

    (await toggle()).focus();
    await user.keyboard(' ');
    await waitFor(() => assert.equal(saves, 1));
    // A disabled control loses focus in a browser, though not in jsdom.
    assert.equal((await toggle()).disabled, false);
    assert.equal((await toggle()).checked, false);

    await user.keyboard(' ');
    assert.equal((await toggle()).checked, false);
    releaseSave();
    await waitFor(() => assert.equal(saved.show_log_food_button, false));
    assert.equal(saves, 1);
  });

  it('goes back on and says so when the save fails', async () => {
    saveFails = true;
    const user = userEvent.setup();
    await open('/settings');
    await waitFor(async () => assert.equal((await toggle()).disabled, false));

    await user.click(await toggle());
    assert.ok(
      await screen.findByText('Could not save the Log food button setting'),
    );
    assert.equal((await toggle()).checked, true);
  });
});
