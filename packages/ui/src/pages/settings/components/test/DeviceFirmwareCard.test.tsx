import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  focusManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { AxiosError } from 'axios';
import {
  createDefaultSettingsResponse,
  type DeviceFirmwareSendDTO,
  type GetDeviceFirmwareResponseDTO,
} from 'shared';

import DeviceDetails from '../../../devices/DeviceDetails.tsx';
import { DeviceFirmwareCard } from '../DeviceFirmwareCard.tsx';
import apiClient from '@/api/apiClient';
import RegionalPreferencesProvider from '@/contexts/RegionalPreferencesProvider';
import { renderWithProviders } from '@/test/render.tsx';

const file = (build: string, running = false) => ({
  id: running ? 1 : 2,
  build,
  builtAt: running ? '2026-05-01T09:15:00' : '2026-05-17T23:40:12',
  size: 1_153_434,
  fileName: `${build}.bin`,
  uploadedAt: running ? '2026-05-01T10:00:00.000Z' : '2026-05-17T10:00:00.000Z',
  role: running ? ('running' as const) : ('previous' as const),
});

const sent = (
  overrides: Partial<DeviceFirmwareSendDTO> = {},
): DeviceFirmwareSendDTO => ({
  id: 'aaaa0001',
  build: '7be20312',
  state: 'waiting',
  reason: null,
  sentAt: '2026-05-17T10:00:00.000Z',
  finishedAt: null,
  unseen: false,
  ...overrides,
});

const page = (
  sends: DeviceFirmwareSendDTO[] = [],
): GetDeviceFirmwareResponseDTO => ({
  running: '0a1b2c3d',
  files: [file('0a1b2c3d', true), file('7be20312')],
  sends,
});

const SLEEPING = {
  status: 'online',
  signals: [
    {
      key: 'sleep',
      label_key: 'devices.signals.sleep',
      value: { kind: 'timestamp', value: '2100-01-01T10:30:00.000Z' },
      display: { kind: 'none' },
    },
  ],
};

const SETTINGS = {
  ...createDefaultSettingsResponse(),
  timezone: 'Asia/Tokyo',
  time_format: 'h24',
};

let firmware = page();
let providers: object[] = [];
let device: Record<string, unknown> = SLEEPING;
/** While set, the server refuses anything that changes something. */
let refusal: string | null = null;
/** While set, answers to such changes wait for it. */
let held: Promise<void> | null = null;
/** While set, a change is made but its answer never arrives. */
let lost = false;
const requests: string[] = [];
const uploads: string[] = [];
const queryClients: QueryClient[] = [];

apiClient.defaults.adapter = async (config) => {
  const method = config.method?.toUpperCase() ?? '';
  const url = config.url ?? '';
  requests.push(`${method} ${url}`);
  const respond = (data: unknown, status = 200) => ({
    data,
    status,
    statusText: '',
    headers: {},
    config,
  });
  if (config.data instanceof FormData) {
    const sentFile = config.data.get('file');
    if (sentFile instanceof File) uploads.push(sentFile.name);
  }
  if (method !== 'GET') await held;
  if (method !== 'GET' && refusal) {
    throw new AxiosError(
      'refused',
      undefined,
      config,
      null,
      respond({ message: refusal }, 400),
    );
  }
  if (url === '/settings') return respond(SETTINGS);
  if (url === '/devices/providers') return respond(providers);
  if (url === '/devices') return respond([]);
  if (url === '/devices/5') {
    return respond({
      id: 5,
      name: 'Hallway box',
      type: 'litterbox',
      provider: 'mqtt',
      enabled: true,
      account_enabled: true,
      config: {},
      ...device,
    });
  }
  if (method === 'POST' && url.endsWith('/send')) firmware = page([sent()]);
  if (method === 'DELETE') {
    firmware = page([sent({ state: 'cancelled' })]);
  }
  if (method !== 'GET' && lost) {
    throw new AxiosError('Network Error', 'ERR_NETWORK', config);
  }
  return respond(firmware);
};

afterEach(() => {
  cleanup();
  mock.timers.reset();
  focusManager.setFocused(undefined);
  for (const client of queryClients.splice(0)) client.clear();
  firmware = page();
  providers = [];
  device = SLEEPING;
  refusal = null;
  held = null;
  lost = false;
  requests.splice(0);
  uploads.splice(0);
});

function createClient() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: 0 },
    },
  });
  queryClients.push(client);
  client.setQueryData(['settings'], SETTINGS);
  return client;
}

async function renderCard() {
  const client = createClient();
  await renderWithProviders(
    <QueryClientProvider client={client}>
      <RegionalPreferencesProvider>
        <DeviceFirmwareCard deviceId={5} />
      </RegionalPreferencesProvider>
    </QueryClientProvider>,
  );
  await screen.findByRole('heading', { name: 'Versions' });
}

const button = (name: string | RegExp) =>
  screen.getByRole<HTMLButtonElement>('button', { name });
const fileInput = () =>
  screen.getByLabelText<HTMLInputElement>('Firmware file');
const pick = () =>
  fireEvent.change(fileInput(), {
    target: { files: [new File(['x'], 'box.bin')] },
  });
const choose = () => {
  pick();
  fireEvent.click(button('Upload'));
};
const latest = () => within(screen.getByRole('status'));
const firmwareReads = () =>
  requests.filter((request) => request === 'GET /devices/5/firmware').length;

describe('the firmware card', () => {
  it('names the running version and the one before it', async () => {
    firmware = page();
    firmware.files[0].fileName = 'b9f62a8, ULP.bin';
    firmware.files[1].fileName = 'battery-0b86856.ota.bin';
    await renderCard();

    const [running, previous] = screen
      .getAllByRole('listitem')
      .map((item) => within(item));
    running.getByText('Running');
    running.getByText('b9f62a8, ULP');
    running.getByText('Build 0a1b2c3d · built 2026-05-01 09:15 · 1.10 MB');
    assert.equal(running.queryByRole('button'), null);
    previous.getByText('Previous');
    previous.getByText('battery-0b86856');
  });

  it('names builds that do not say when they were built', async () => {
    firmware = page();
    firmware.files = firmware.files.map((f) => ({ ...f, builtAt: null }));
    await renderCard();

    screen.getByText('Build 7be20312 · 1.10 MB');
    assert.equal(screen.queryByText(/· built/), null);
  });

  it('says what runs when its file is not here', async () => {
    firmware = { ...page(), files: [file('7be20312')] };
    await renderCard();

    screen.getByText("Running now: build 0a1b2c3d, whose file isn't here.");
  });

  it('advises the cable until the box has once gone back', async () => {
    await renderCard();
    screen.getByText(/keep its USB cable at hand/);
  });

  it('drops that advice once the box has gone back', async () => {
    firmware = page([sent(), sent({ id: 'b2', state: 'went_back' })]);
    await renderCard();
    assert.equal(screen.queryByText(/USB cable/), null);
  });

  it('uploads a file under the name it is given', async () => {
    const user = userEvent.setup();
    await renderCard();

    pick();
    const field = await screen.findByLabelText('Name');
    await user.clear(field);
    await user.type(field, 'New settings');
    await user.click(button('Upload'));

    await waitFor(() => assert.deepEqual(uploads, ['New settings.bin']));
  });

  it('keeps the refusal of an upload and lets the file be chosen again', async () => {
    await renderCard();
    refusal = 'This firmware is for litterbox-9, not litterbox-2';

    choose();

    const alert = await screen.findByRole('alert');
    assert.match(alert.textContent ?? '', /for litterbox-9, not litterbox-2/);
    assert.equal(fileInput().value, '');
    refusal = null;
    choose();
    await screen.findByText('7be20312 uploaded.');
    assert.equal(screen.queryByRole('alert'), null);
  });

  it('takes one upload at a time', async () => {
    await renderCard();
    let release = () => {};
    held = new Promise((resolve) => {
      release = resolve;
    });

    choose();
    await waitFor(() => assert.equal(button('Uploading…').disabled, true));
    pick();
    release();
    await screen.findByText('7be20312 uploaded.');

    assert.equal(
      requests.filter((request) => request.startsWith('POST')).length,
      1,
    );
  });

  it('asks before sending and says when the box will collect it', async () => {
    const user = userEvent.setup();
    await renderCard();

    await user.click(button('Send 7be20312 to the box'));
    const dialog = within(await screen.findByRole('dialog'));
    // 10:30 UTC is 19:30 in the household's zone.
    dialog.getByText(/collect it at its next check-in, around .*19:30/);
    assert.equal(
      requests.some((request) => request.startsWith('POST')),
      false,
    );
    await user.click(dialog.getByRole('button', { name: 'Send to box' }));

    await latest().findByText('7be20312: Waiting for the box');
    latest().getByText(/around .*19:30/);
    assert.ok(requests.includes('POST /devices/5/firmware/2/send'));
  });

  it('reads the page again when the answer to a send is lost', async () => {
    const user = userEvent.setup();
    await renderCard();
    lost = true;

    await user.click(button('Send 7be20312 to the box'));
    await user.click(button('Send to box'));

    await latest().findByText('7be20312: Waiting for the box');
    assert.match(
      screen.getByRole('alert').textContent ?? '',
      /The update could not be sent/,
    );
  });

  describe('keyboard focus', () => {
    const focusOn = (element: HTMLElement) =>
      waitFor(() => assert.equal(document.activeElement, element));

    it('goes to the latest update after a send', async () => {
      const user = userEvent.setup();
      await renderCard();

      await user.click(button('Send 7be20312 to the box'));
      await user.click(button('Send to box'));

      await focusOn(screen.getByRole('status'));
    });

    it('goes to the refusal of a send, with the dialog closed', async () => {
      const user = userEvent.setup();
      await renderCard();
      refusal = 'The box already runs this firmware';

      await user.click(button('Send 7be20312 to the box'));
      await user.click(button('Send to box'));

      const alert = await screen.findByRole('alert');
      assert.match(alert.textContent ?? '', /already runs this firmware/);
      await focusOn(alert);
      assert.equal(screen.queryByRole('dialog'), null);
    });

    it('goes to the refusal of a cancel, with the update still waiting', async () => {
      const user = userEvent.setup();
      firmware = page([sent()]);
      await renderCard();
      refusal = 'Device 5 not found';

      await user.click(button('Cancel update'));

      const alert = await screen.findByRole('alert');
      assert.match(alert.textContent ?? '', /Device 5 not found/);
      await focusOn(alert);
      latest().getByText('7be20312: Waiting for the box');
    });

    it('goes to the latest update after a cancel', async () => {
      const user = userEvent.setup();
      firmware = page([sent()]);
      await renderCard();

      await user.click(button('Cancel update'));

      await focusOn(screen.getByRole('status'));
    });

    it('returns to the upload button after an upload', async () => {
      await renderCard();
      // Nothing holds focus, as after a browser drops it from a disabled button.
      assert.equal(document.activeElement, document.body);

      choose();

      await screen.findByText('7be20312 uploaded.');
      await focusOn(button('Upload firmware file'));
    });

    it('returns to the send button when the dialog is closed', async () => {
      const user = userEvent.setup();
      await renderCard();
      const opener = button('Send 7be20312 to the box');

      await user.click(opener);
      await user.click(button('Cancel'));

      await focusOn(opener);
      assert.equal(
        requests.some((request) => request.startsWith('POST')),
        false,
      );
    });
  });

  it('says an awake box will collect it shortly', async () => {
    firmware = page([sent()]);
    device = { status: 'online', signals: [] };
    await renderCard();

    await latest().findByText('The box is awake and will collect it shortly.');
  });

  it('says an offline box will collect it when it next checks in', async () => {
    firmware = page([sent()]);
    device = { status: 'offline', signals: [] };
    await renderCard();

    await latest().findByText(
      'The box will collect it when it next checks in.',
    );
  });

  it('gives no time once the box is past due', async () => {
    firmware = page([sent()]);
    device = {
      status: 'online',
      signals: [
        {
          ...SLEEPING.signals[0],
          value: { kind: 'timestamp', value: '2020-01-01T10:30:00.000Z' },
        },
      ],
    };
    await renderCard();

    await latest().findByText(
      'The box will collect it when it next checks in.',
    );
  });

  it('cancels a waiting update', async () => {
    const user = userEvent.setup();
    firmware = page([sent({ reason: 'battery' })]);
    await renderCard();
    latest().getByText(
      '7be20312: Waiting: the box said not yet (the battery was too low)',
    );

    await user.click(button('Cancel update'));

    await latest().findByText('7be20312: Cancelled');
    assert.equal(screen.queryByRole('button', { name: 'Cancel update' }), null);
  });

  it('says so when the box checked in without seeing the update', async () => {
    firmware = page([sent({ unseen: true })]);
    await renderCard();

    latest().getByText(
      "The box checked in but didn't see this update. Check the app's broker permissions.",
    );
  });

  it('puts results and reasons into words', async () => {
    const done = (
      id: string,
      state: DeviceFirmwareSendDTO['state'],
      reason: DeviceFirmwareSendDTO['reason'] = null,
    ) =>
      sent({
        id,
        build: id,
        state,
        reason,
        finishedAt: '2026-05-17T11:00:00.000Z',
      });
    const words = [
      [done('b1', 'installed'), 'b1: Installed'],
      [
        done('b2', 'went_back', 'broker'),
        "b2: Went back: couldn't reach the broker",
      ],
      [
        done('b3', 'failed', 'checksum'),
        'b3: Failed: the downloaded file was damaged',
      ],
      [
        done('b4', 'installed', 'scale'),
        "b4: Installed, although it didn't pass its own test (the scale didn't respond)",
      ],
    ] as const;
    for (const [send, text] of words) {
      firmware = page([send]);
      await renderCard();
      latest().getByText(text);
      cleanup();
    }
  });

  describe('on the device settings page', () => {
    const renderSettings = async (capabilities: object) => {
      const client = createClient();
      providers = [{ name: 'mqtt', capabilities }];
      client.setQueryData(['providers'], providers);
      const router = createMemoryRouter(
        [{ path: '/devices/:id', element: <DeviceDetails /> }],
        { initialEntries: ['/devices/5?tab=settings'] },
      );
      await renderWithProviders(
        <QueryClientProvider client={client}>
          <RegionalPreferencesProvider>
            <RouterProvider router={router} />
          </RegionalPreferencesProvider>
        </QueryClientProvider>,
      );
      await screen.findByRole('textbox', { name: 'Device Name' });
    };
    const section = () => screen.queryByRole('heading', { name: 'Firmware' });

    it('is there for a box whose provider takes firmware', async () => {
      await renderSettings({ supports_firmware: true });

      assert.notEqual(section(), null);
    });

    it('is not there for any other', async () => {
      await renderSettings({});

      assert.equal(section(), null);
    });
  });

  describe('refreshing', () => {
    /** Ticks well past one interval and gives any request time to leave. */
    const tick = () =>
      act(async () => {
        mock.timers.tick(60_000);
        await new Promise((resolve) => setImmediate(resolve));
      });

    it('follows a waiting update until it ends', async () => {
      mock.timers.enable({ apis: ['setInterval'] });
      firmware = page([sent()]);
      await renderCard();

      firmware = page([sent({ state: 'installed' })]);
      await tick();

      await latest().findByText('7be20312: Installed');
      const reads = firmwareReads();
      await tick();
      assert.equal(firmwareReads(), reads);
    });

    it('stops while the page is hidden', async () => {
      mock.timers.enable({ apis: ['setInterval'] });
      firmware = page([sent()]);
      await renderCard();
      const reads = firmwareReads();

      focusManager.setFocused(false);
      await tick();

      assert.equal(firmwareReads(), reads);
    });
  });
});
