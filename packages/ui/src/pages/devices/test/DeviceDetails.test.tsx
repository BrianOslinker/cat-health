import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { createDefaultSettingsResponse } from 'shared';

import DeviceDetails from '../DeviceDetails.tsx';
import DeviceSettingsRedirect from '../../settings/devices/DeviceSettingsRedirect.tsx';
import apiClient from '@/api/apiClient';
import RegionalPreferencesProvider from '@/contexts/RegionalPreferencesProvider';
import { renderWithProviders } from '@/test/render.tsx';

const DEVICE = {
  id: 7,
  provider_account_id: 1,
  camera_link: null,
  recognition: null,
  live_feed: false,
  provider: 'mqtt',
  external_id: 'hall',
  name: 'Hall box',
  type: 'litterbox',
  config: { node: 'hall' },
  stored_secrets: [],
  enabled: true,
  account_enabled: true,
  account_health_state: null,
  last_seen: null,
  status: 'online',
  model: null,
  signals: [],
};

let device: Record<string, unknown> = DEVICE;
const patches: Record<string, unknown>[] = [];
const clients: QueryClient[] = [];

/* Installed for the life of the process, so no request reaches the network. */
apiClient.defaults.adapter = (config) => {
  if (config.method === 'patch') {
    const patch: Record<string, unknown> = JSON.parse(config.data);
    patches.push(patch);
    device = { ...device, ...patch };
  }
  const answers: Record<string, unknown> = {
    '/devices/7': device,
    '/devices': [],
    '/devices/providers': [],
    '/settings': createDefaultSettingsResponse(),
  };
  const answer = answers[config.url ?? ''];
  if (answer === undefined) return Promise.reject(new Error('not served'));
  return Promise.resolve({
    data: answer,
    status: 200,
    statusText: '',
    headers: {},
    config,
  });
};

beforeEach(() => {
  device = DEVICE;
  patches.splice(0);
});

afterEach(() => {
  cleanup();
  for (const client of clients.splice(0)) client.clear();
});

async function open(path: string) {
  const client = new QueryClient({
    /* A kept save's clean-up timer would hold the test run open. */
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { gcTime: 0 },
    },
  });
  clients.push(client);
  const router = createMemoryRouter(
    [
      { path: '/devices', element: <p>all devices</p> },
      { path: '/devices/:id', element: <DeviceDetails /> },
      { path: '/settings/devices', element: <p>device settings</p> },
      { path: '/settings/devices/:id', element: <DeviceSettingsRedirect /> },
    ],
    { initialEntries: [path] },
  );
  await renderWithProviders(
    <QueryClientProvider client={client}>
      <RegionalPreferencesProvider>
        <RouterProvider router={router} />
      </RegionalPreferencesProvider>
    </QueryClientProvider>,
  );
  await screen.findByRole('button', { name: 'Settings' });
  return { router, user: userEvent.setup() };
}

const nameField = () => screen.findByRole('textbox', { name: 'Device Name' });
const saveButton = () => screen.queryByRole('button', { name: 'Save Changes' });

describe('device settings', () => {
  it('open at their former address', async () => {
    const { router } = await open('/settings/devices/7');

    await nameField();
    assert.equal(router.state.location.pathname, '/devices/7');
  });

  it('go back to the devices from their former address', async () => {
    const { router, user } = await open('/settings/devices/7');
    await nameField();

    await user.click(screen.getAllByRole('button', { name: /Devices/ })[0]);

    await waitFor(() =>
      assert.equal(router.state.location.pathname, '/settings/devices'),
    );
  });

  it('save a new name and stay on the tab', async () => {
    const { user } = await open('/devices/7?tab=settings');
    assert.equal(saveButton(), null);

    await user.type(await nameField(), ' 2');
    await user.click(
      await screen.findByRole('button', { name: 'Save Changes' }),
    );

    await waitFor(() => assert.equal(saveButton(), null));
    assert.equal(patches[0].name, 'Hall box 2');
    assert.ok(await screen.findByDisplayValue('Hall box 2'));
  });

  it('add a camera to a device without one', async () => {
    const { user } = await open('/devices/7?tab=settings');
    assert.equal(screen.queryByRole('button', { name: 'Camera' }), null);

    await user.click(
      await screen.findByRole('button', { name: /Add a camera/ }),
    );

    assert.ok(await screen.findByRole('button', { name: 'Camera' }));
  });

  it('ask before another tab throws an edit away', async () => {
    const { user } = await open('/devices/7?tab=settings');

    await user.type(await nameField(), ' 2');
    await user.click(screen.getByRole('button', { name: 'History' }));

    await screen.findByText('Discard unsaved changes?');
    await user.click(screen.getByRole('button', { name: 'Discard' }));

    await waitFor(() =>
      assert.equal(
        screen.queryByRole('textbox', { name: 'Device Name' }),
        null,
      ),
    );
    assert.deepEqual(patches, []);
  });
});

describe("a device's own settings", () => {
  const lidWeight = {
    key: 'lid_weight',
    label: { text: 'Lid Weight' },
    group: 'config',
    placement: 'setting',
    type: { kind: 'number', min: 0, max: 1000, step: 1 },
    value: 491,
  };
  const controls = { settings: [lidWeight], actions: [], procedures: [] };

  it('keep an edit while the device reconnects after another save', async () => {
    device = { ...DEVICE, controls };
    const { user } = await open('/devices/7?tab=settings');
    const lid = await screen.findByDisplayValue('491');
    await user.clear(lid);
    await user.type(lid, '600');

    device = DEVICE;
    await user.type(await nameField(), ' 2');
    await user.click(
      await screen.findByRole('button', { name: 'Save Changes' }),
    );

    await screen.findByDisplayValue('Hall box 2');
    await waitFor(() => assert.equal(saveButton(), null));
    assert.ok(screen.getByDisplayValue('600'));
  });
});

describe('device tabs', () => {
  it('are kept in the address, and Back still leaves the device', async () => {
    const { router, user } = await open('/devices/7');

    await user.click(screen.getByRole('button', { name: 'Settings' }));
    await nameField();
    assert.equal(router.state.location.search, '?tab=settings');

    await user.click(screen.getAllByRole('button', { name: /Devices/ })[0]);
    assert.ok(await screen.findByText('all devices'));
  });
});
