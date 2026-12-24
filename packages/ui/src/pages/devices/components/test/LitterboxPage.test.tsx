import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createDefaultSettingsResponse,
  type ActionControl,
  type DeviceSignal,
  type EntityDTO,
  type GetDeviceResponseDTO,
} from 'shared';

import { LitterboxSetup } from '../litterbox/LitterboxSetup.tsx';
import { ProviderDeviceView } from '../ProviderDeviceView.tsx';
import apiClient from '@/api/apiClient';
import RegionalPreferencesProvider from '@/contexts/RegionalPreferencesProvider';
import { renderWithProviders } from '@/test/render.tsx';

let events: { timestamp: string }[] = [];
let movements: { timestamp: string }[] = [];
let posted: { url?: string; data: unknown }[] = [];
let client: QueryClient;

/** The server's list: a scale movement is in it unless it is left out. */
const eventPage = (params?: { scale_movement?: boolean; limit?: number }) => {
  const shown =
    params?.scale_movement === false ? events : [...movements, ...events];
  return { data: shown.slice(0, params?.limit), total: shown.length };
};

/* Installed for the life of the process, so no request reaches the network. */
apiClient.defaults.adapter = (config) => {
  if (config.method === 'post') {
    posted.push({ url: config.url, data: JSON.parse(config.data ?? '{}') });
  }
  const answers = new Map<string | undefined, unknown>([
    ['/settings', createDefaultSettingsResponse()],
    ['/events', eventPage(config.params)],
    ['/devices', []],
    ['/pets', [{ id: 1, name: 'Luna' }]],
  ]);
  return Promise.resolve({
    data: answers.get(config.url) ?? {},
    status: 200,
    statusText: '',
    headers: {},
    config,
  });
};

beforeEach(() => {
  events = [];
  movements = [];
  posted = [];
});

afterEach(() => {
  cleanup();
  client.clear();
});

const signal = (
  key: string,
  value: DeviceSignal['value'],
  more: Partial<DeviceSignal> = {},
): DeviceSignal =>
  ({
    key,
    label_key: `devices.signals.${key}`,
    value,
    display: { kind: 'none' },
    icon: 'litter',
    category: 'primary',
    ...more,
  }) as DeviceSignal;

const litter = signal(
  'litter_remaining',
  { kind: 'number', value: 2.9, unit: 'kg', decimals: 1, percent: 66 },
  {
    display: { kind: 'bar', fill: 0.66 },
    severity: { kind: 'percent', value: 66 },
  },
);
const waste = signal('waste_since_scoop', {
  kind: 'number',
  value: 112,
  unit: 'g',
});
const offline = signal('offline', {
  kind: 'timestamp',
  value: '2026-12-16T09:00:00.000Z',
});
const scaleFault = signal('scale_fault', {
  kind: 'flag',
  on: true,
  key: 'devices.signals.values.check_sensors',
  params: { sensors: '2' },
});

const scaleUnsteady = signal('scale_unsteady', {
  kind: 'flag',
  on: true,
  key: 'devices.signals.values.check_wiring',
});

const entity = (
  name: string,
  value: unknown,
  type = 'sensor',
  unit?: string,
): EntityDTO => ({ id: name, name, type, value, unit }) as EntityDTO;

const action = (name: string): ActionControl => ({
  key: `dev:${name}`,
  label: { text: name },
  args: {},
  confirm: false,
  available: true,
  group: 'primary',
});

function box({
  signals = [litter, waste],
  entities = [],
  actions = [],
  provider = 'esphome',
}: {
  signals?: DeviceSignal[];
  entities?: EntityDTO[];
  actions?: ActionControl[];
  provider?: string;
}): GetDeviceResponseDTO {
  return {
    id: 7,
    provider_account_id: 1,
    camera_link: null,
    recognition: null,
    live_feed: false,
    provider,
    external_id: 'box',
    name: 'Litterbox',
    type: 'litterbox',
    config: {},
    stored_secrets: [],
    enabled: true,
    account_enabled: true,
    account_health_state: null,
    last_seen: '2026-12-16T09:00:00.000Z',
    status: 'online',
    model: null,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    signals,
    state: { entities },
    controls: { settings: [], actions, procedures: [] },
  } as GetDeviceResponseDTO;
}

const providers = (page: React.ReactElement) => (
  <QueryClientProvider client={client}>
    <RegionalPreferencesProvider>{page}</RegionalPreferencesProvider>
  </QueryClientProvider>
);

async function show(page: React.ReactElement) {
  client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity, staleTime: Infinity },
      mutations: { gcTime: Infinity },
    },
  });
  client.setQueryData(['settings'], createDefaultSettingsResponse());
  const view = await renderWithProviders(providers(page), { router: {} });
  return (next: React.ReactElement) => view.rerender(providers(next));
}

const showBox = (options: Parameters<typeof box>[0]) =>
  show(<ProviderDeviceView device={box(options)} />);

const visit = (more: object, data: object = {}) => ({
  id: 1,
  parent_event_id: null,
  pet_id: null,
  caused_by: 'unknown',
  attributed_by: null,
  device_id: 7,
  timestamp: new Date().toISOString(),
  timestamp_precision: null,
  recorded_at: new Date().toISOString(),
  human_reviewed: false,
  note: null,
  note_updated_at: null,
  data: {
    type: 'litterbox_use',
    elimination_type: 'no_elimination',
    duration: 8,
    elimination_weight: 0,
    sample_rate_hz: 10,
    segments: null,
    ...data,
  },
  ...more,
});

const fold = (name: string) => {
  const details = screen.getByRole('heading', { name }).closest('details');
  assert.ok(details);
  return details;
};

describe('the status line of a litter box', () => {
  it('is left out when all is well', async () => {
    await showBox({ entities: [entity('State Machine', 'empty')] });
    assert.equal(screen.queryByText('A cat is inside'), null);
  });

  it('says a cat is inside', async () => {
    await showBox({ entities: [entity('State Machine', 'eliminating')] });
    assert.ok(screen.getByText('A cat is inside'));
  });

  it('says to check the wiring of a scale that keeps moving', async () => {
    await showBox({ signals: [scaleUnsteady, litter] });
    assert.ok(screen.getByText(/^Scale unsteady, check the wiring\./));
  });

  it('puts a scale fault ahead of an unsteady scale', async () => {
    await showBox({ signals: [scaleUnsteady, scaleFault, litter] });
    assert.ok(screen.getByText(/^Scale fault\./));
    assert.equal(screen.queryByText(/^Scale unsteady/), null);
  });

  it('puts being offline ahead of a scale fault', async () => {
    await showBox({ signals: [offline, scaleFault, litter] });
    assert.ok(screen.getByText(/^Offline since/));
    assert.equal(screen.queryByText(/^Scale fault\./), null);
  });
});

describe('the litter card', () => {
  const over = signal('litter_remaining', {
    kind: 'number',
    value: 4.8,
    unit: 'kg',
    decimals: 1,
    percent: 110,
  });

  it('leads with the litter while nothing is due', async () => {
    await showBox({ signals: [waste, litter] });
    assert.ok(screen.getByText('2.9 kg · 66%').closest('.litter-card-lead'));
  });

  it('doubts a litter reading well above full', async () => {
    await showBox({ signals: [over, waste] });
    const label = screen.getByText('Litter above full');
    assert.ok(label.closest('.litter-card-lead'));
  });

  it('does not doubt the last reading of a box that is offline', async () => {
    await showBox({ signals: [offline, over] });
    assert.ok(screen.getByText('4.8 kg · 110%'));
    assert.equal(screen.queryByText('Litter above full'), null);
    assert.equal(screen.queryByText('Litter low'), null);
  });

  it('leads with what is due', async () => {
    const due = signal(
      'deep_clean',
      { kind: 'days', value: -2 },
      { severity: { kind: 'ratio', value: -0.1 } },
    );
    await showBox({ signals: [litter, due] });
    assert.ok(screen.getByText('2 days overdue').closest('.litter-card-lead'));
  });

  it('keeps the last readings of a box that is offline', async () => {
    await showBox({ signals: [offline, litter] });
    assert.ok(screen.getByText('2.9 kg · 66%'));
  });
});

describe('the last visit', () => {
  it('says when a box has had none', async () => {
    await showBox({});
    assert.ok(await screen.findByText('No visits yet'));
  });

  it('gives its cat, its result and its length', async () => {
    events = [
      visit(
        { pet_id: 1, caused_by: 'pet' },
        {
          elimination_type: 'defecation',
          elimination_weight: 60,
          duration: 181,
        },
      ),
    ];
    await showBox({});
    assert.ok(await screen.findByText('Poop, 60 g · 3 min 1 s'));
    assert.ok(await screen.findByText('Luna'));
    assert.ok(screen.getByText('This box today: Luna 1'));
  });

  it('passes over a scale movement for the visit before it', async () => {
    movements = [visit({ id: 2 }, { below_cat_weight: true })];
    events = [visit({ pet_id: 1, caused_by: 'pet' })];
    await showBox({});
    assert.ok(await screen.findByText('This box today: Luna 1'));
    assert.equal(screen.queryByRole('button', { name: 'Choose cat' }), null);
  });

  it('asks for the cat of a visit that has none', async () => {
    events = [visit({})];
    await showBox({});
    assert.ok(await screen.findByRole('button', { name: 'Choose cat' }));
  });
});

describe('the folded sections', () => {
  it('opens the scale and names the sensor when it fails', async () => {
    await showBox({ signals: [litter, scaleFault], provider: 'mqtt' });
    const scale = fold('Scale health');
    assert.equal(scale.open, true);
    assert.ok(within(scale).getByText('Check sensor 2'));
  });

  it('opens the scale when it is unsteady', async () => {
    await showBox({ signals: [litter, scaleUnsteady] });
    const scale = fold('Scale health');
    assert.equal(scale.open, true);
    assert.ok(within(scale).getByText('Unsteady'));
  });

  it('claims no more than that nothing is wrong lately', async () => {
    await showBox({});
    assert.ok(within(fold('Scale health')).getByText('No recent problem'));
  });

  it('keeps a reading the page knows nothing of', async () => {
    await showBox({ entities: [entity('New Reading', 5, 'sensor', 'g')] });
    const technical = fold('Technical readings');
    assert.ok(within(technical).getByText('New Reading'));
    assert.ok(within(technical).getByText('5 g'));
  });

  it('says a missing reading is missing', async () => {
    await showBox({ entities: [entity('Raw Weight', null, 'sensor', 'kg')] });
    assert.ok(within(fold('Raw sensor values')).getByText('No reading'));
  });

  it('counts the scale checks that gave no reading', async () => {
    const missed = signal(
      'scale_missed_checks',
      { kind: 'number', value: 3 },
      { category: 'drawer' },
    );
    await showBox({ signals: [litter, missed], provider: 'mqtt' });
    const row = within(fold('Scale health'));
    assert.ok(row.getByText('Checks without a reading'));
    assert.ok(row.getByText('3'));
  });

  it('gives a long running time in hours', async () => {
    await showBox({ entities: [entity('Uptime', 7560, 'sensor', 's')] });
    assert.ok(within(fold('Technical readings')).getByText('2.1 h'));
  });

  it('offers no corrections for a box that takes none', async () => {
    await showBox({ provider: 'mqtt' });
    assert.equal(screen.queryByText('Clean not noticed?'), null);
  });
});

describe('a scoop the box did not notice', () => {
  const withWaste = (grams: number, more: EntityDTO[] = []) =>
    box({
      entities: [
        entity('Waste Weight', grams),
        entity('Visits since clean', grams === 0 ? 0 : 2),
        ...more,
      ],
      actions: [action('button.reset_clean')],
    });
  const button = () =>
    screen.getByRole<HTMLButtonElement>('button', {
      name: 'Scoop not noticed',
      hidden: true,
    });

  it('is corrected below the numbers it changes', async () => {
    await show(<ProviderDeviceView device={withWaste(80)} />);
    assert.ok(fold('Clean not noticed?').closest('.litter-card'));
  });

  it('says before it is sent that the litter level changes too', async () => {
    const user = userEvent.setup();
    await show(<ProviderDeviceView device={withWaste(80)} />);
    await user.click(button());
    assert.ok(screen.getByText(/current weight as the new litter level/));
  });

  it('is done only once the box reads zero', async () => {
    const user = userEvent.setup();
    const update = await show(<ProviderDeviceView device={withWaste(80)} />);

    await user.click(button());
    await user.click(screen.getByRole('button', { name: 'Set to zero' }));
    await waitFor(() => assert.equal(posted.length, 1));
    assert.equal(screen.queryByText('Done.'), null);

    update(<ProviderDeviceView device={withWaste(0)} />);
    assert.ok(await screen.findByText('Done.'));
  });

  it('cannot be corrected at zero', async () => {
    await show(<ProviderDeviceView device={withWaste(0)} />);
    assert.equal(button().disabled, true);
  });

  it('cannot be corrected while a cat is inside', async () => {
    const inside = [entity('State Machine', 'occupied')];
    await show(<ProviderDeviceView device={withWaste(80, inside)} />);
    assert.equal(button().disabled, true);
    assert.ok(screen.getByText('Not available until the cat is out.'));
  });

  it('cannot be corrected while the scale has a fault', async () => {
    const device = withWaste(80);
    await show(
      <ProviderDeviceView
        device={{ ...device, signals: [litter, scaleFault] }}
      />,
    );
    assert.equal(button().disabled, true);
    assert.ok(screen.getByText('Not available until the scale is working.'));
  });
});

describe('setting a litter box up', () => {
  it("sends a cat's weight under her own number", async () => {
    const user = userEvent.setup();
    const cats = ['Milo', 'Luna'].flatMap((cat) => [
      entity(`${cat} Weight`, 5),
      entity(`${cat} Daily Visits`, 1),
    ]);
    const device = box({
      entities: cats,
      actions: [action('action.set_cat_weight')],
    });
    await show(<LitterboxSetup device={device} />);

    await user.click(screen.getByRole('button', { name: "Set Luna's weight" }));
    await user.type(screen.getByLabelText('Weight (kg)'), '5.4');
    await user.click(screen.getByRole('button', { name: 'Set weight' }));

    await waitFor(() =>
      assert.deepEqual(posted[0]?.data, { cat: 2, weight: 5.4 }),
    );
  });

  it('refuses a weight no cat has', async () => {
    const user = userEvent.setup();
    const device = box({
      entities: [entity('Luna Weight', 5), entity('Luna Daily Visits', 1)],
      actions: [action('action.set_cat_weight')],
    });
    await show(<LitterboxSetup device={device} />);

    await user.click(screen.getByRole('button', { name: "Set Luna's weight" }));
    await user.type(screen.getByLabelText('Weight (kg)'), '5400');
    await user.click(screen.getByRole('button', { name: 'Set weight' }));

    assert.ok(screen.getByText('Enter a weight from 1 to 20 kg'));
    assert.equal(posted.length, 0);
  });

  it('asks for the known weight at the second step of a calibration', async () => {
    const user = userEvent.setup();
    const device = box({
      entities: [
        entity('Calibration Step', 'Add weight, press again', 'text_sensor'),
        entity('Calibration Known Weight', 5277, 'number', 'g'),
      ],
      actions: [action('button.calibrate_scale')],
    });
    await show(<LitterboxSetup device={device} />);

    await user.click(screen.getByRole('button', { name: 'Calibrate scale' }));
    assert.ok(screen.getByText('Is the known weight (5.3 kg) on the scale?'));
  });

  it('still offers an action it has no place for', async () => {
    await show(
      <LitterboxSetup device={box({ actions: [action('button.restart')] })} />,
    );
    assert.ok(screen.getByText('button.restart'));
  });
});
