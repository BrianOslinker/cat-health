import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AxiosError } from 'axios';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createDefaultSettingsResponse,
  type ActionControl,
  type DeviceSignal,
  type EntityDTO,
  type GetBatteryHistoryResponseDTO,
  type GetDeviceResponseDTO,
  type SettingControl,
} from 'shared';

import DeviceSettingsTab from '../DeviceSettingsTab.tsx';
import { ProviderDeviceView } from '../ProviderDeviceView.tsx';
import apiClient from '@/api/apiClient';
import RegionalPreferencesProvider from '@/contexts/RegionalPreferencesProvider';
import { renderWithProviders } from '@/test/render.tsx';

let events: { timestamp: string }[] = [];
let movements: { timestamp: string }[] = [];
let posted: { url?: string; data: unknown }[] = [];
let patched: unknown[] = [];
let repairedAt: string | null = null;
let undone = 0;
let battery: GetBatteryHistoryResponseDTO | null = null;
let client: QueryClient;

/** The server's list: a scale movement is in it unless it is left out. */
const eventPage = (params?: { scale_movement?: boolean; limit?: number }) => {
  const shown =
    params?.scale_movement === false ? events : [...movements, ...events];
  return { data: shown.slice(0, params?.limit), total: shown.length };
};

/* Installed for the life of the process, so no request reaches the network. */
apiClient.defaults.adapter = (config) => {
  if (config.method === 'patch') {
    patched.push(JSON.parse(config.data));
  }
  if (config.method === 'post') {
    posted.push({ url: config.url, data: JSON.parse(config.data ?? '{}') });
  }
  if (config.url === '/devices/7/scale-repair') {
    if (config.method === 'post') repairedAt = new Date().toISOString();
    if (config.method === 'delete') {
      repairedAt = null;
      undone += 1;
    }
  }
  const answers = new Map<string | undefined, unknown>([
    ['/settings', createDefaultSettingsResponse()],
    ['/events', eventPage(config.params)],
    ['/devices', []],
    ['/devices/7/scale-repair', { repaired_at: repairedAt }],
    ['/devices/providers', []],
    ...(battery ? ([['/devices/7/battery', battery]] as const) : []),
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
  patched = [];
  repairedAt = null;
  undone = 0;
  battery = null;
  window.localStorage.clear();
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
const litterNow = signal('litter_remaining', {
  kind: 'number',
  value: 3.562,
  unit: 'kg',
  decimals: 1,
  percent: 89,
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

const baseUnstable = signal('base_unstable', {
  kind: 'flag',
  on: true,
  key: 'devices.signals.values.check_feet',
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

const setting = (
  name: string,
  value: number | null,
  more: { min?: number; max?: number; step?: number; unit?: string } = {},
): SettingControl => ({
  key: `dev:number.${name}`,
  label: { text: name },
  type: { kind: 'number', min: 0, max: 20_000, step: 1, unit: 'g', ...more },
  placement: 'setting',
  group: 'config',
  value,
});

function box({
  signals = [litter, waste],
  entities = [],
  actions = [],
  settings = [],
  provider = 'esphome',
}: {
  signals?: DeviceSignal[];
  entities?: EntityDTO[];
  actions?: ActionControl[];
  settings?: SettingControl[];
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
    controls: { settings, actions, procedures: [] },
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

  it('clears that warning only once a repair is confirmed', async () => {
    const user = userEvent.setup();
    const update = await showBox({ signals: [scaleUnsteady, litter] });
    const button = { name: "I've repaired the wiring" };
    await user.click(screen.getByRole('button', button));
    assert.ok(screen.getByText(/moves 10 times within an hour/));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    assert.deepEqual(posted, []);

    await user.click(screen.getByRole('button', button));
    await user.click(screen.getByRole('button', { name: 'Clear warning' }));
    await waitFor(() =>
      assert.deepEqual(
        posted.map(({ url }) => url),
        ['/devices/7/scale-repair'],
      ),
    );
    update(<ProviderDeviceView device={box({ signals: [litter] })} />);
    assert.ok(await screen.findByText(/^Warning cleared at .+ Watching for/));
  });

  it('can take a repair back', async () => {
    repairedAt = new Date().toISOString();
    const user = userEvent.setup();
    await showBox({ signals: [litter] });
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => assert.equal(undone, 1));
    await waitFor(() =>
      assert.equal(screen.queryByText(/^Warning cleared/), null),
    );
  });

  it('warns again when the scale moves after a repair', async () => {
    repairedAt = new Date().toISOString();
    await showBox({ signals: [scaleUnsteady, litter] });
    assert.ok(screen.getByText(/^Scale unsteady, check the wiring\./));
    assert.equal(screen.queryByText(/^Warning cleared/), null);
  });

  it('puts a scale fault ahead of an unsteady scale', async () => {
    await showBox({ signals: [scaleUnsteady, scaleFault, litter] });
    assert.ok(screen.getByText(/^Scale fault\./));
    assert.equal(screen.queryByText(/^Scale unsteady/), null);
  });

  it('says to check how a box stands that wobbled in recent visits', async () => {
    await showBox({ signals: [baseUnstable, litter] });
    assert.ok(screen.getByText(/^The box may not stand firmly/));
    assert.ok(screen.getByText('Not standing firmly'));
  });

  it('still says a cat is inside a box that wobbles', async () => {
    await showBox({
      signals: [baseUnstable, litter],
      entities: [entity('State Machine', 'eliminating')],
    });
    assert.ok(screen.getByText('A cat is inside'));
    assert.ok(screen.getByText(/^The box may not stand firmly/));
  });

  it('blames the wiring alone for a scale that also moves without a cat', async () => {
    await showBox({ signals: [baseUnstable, scaleUnsteady, litter] });
    assert.ok(screen.getByText(/^Scale unsteady, check the wiring\./));
    assert.equal(screen.queryByText(/^The box may not stand firmly/), null);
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
    assert.ok(await screen.findByText('Poop, 60 g · 3m 1s'));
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

  it('does not call the scale fine just after a repair', async () => {
    repairedAt = new Date().toISOString();
    await showBox({});
    const scale = within(fold('Scale health'));
    assert.ok(await scale.findByText('Watching'));
    assert.equal(scale.queryByText('No recent problem'), null);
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

  it('charts the temperature of a battery box below its value', async () => {
    const now = {
      at: '2026-12-16T09:00:00.000Z',
      volts: 4,
      percent: 80,
      chipTempC: 19,
    };
    battery = {
      from: '2026-12-15T09:00:00.000Z',
      to: now.at,
      points: [{ ...now, at: '2026-12-15T09:00:00.000Z' }, now],
      gapMs: 10_800_000,
      silentSince: null,
      daysLeft: null,
      reservePercent: 10,
      latest: now,
      charges: [],
      drain: null,
      wakes: { lastDay: null, perDay: null },
    };
    await showBox({
      provider: 'mqtt',
      entities: [entity('Chip Temperature', 19, 'sensor', '°C')],
    });

    const chart = await screen.findByRole('img', {
      name: /^Chip temperature/,
      hidden: true,
    });
    const technical = fold('Technical readings');
    assert.ok(technical.contains(chart));
    const value = within(technical).getByText('Chip temperature (ESP32)');
    assert.ok(
      value.compareDocumentPosition(chart) & Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it('offers no corrections for a box that takes none', async () => {
    await showBox({ provider: 'mqtt' });
    assert.equal(screen.queryByText('Clean not noticed?'), null);
  });
});

describe('a weight the box goes by that no longer fits', () => {
  const full = signal('litter_remaining', {
    kind: 'number',
    value: 4.34,
    unit: 'kg',
    decimals: 1,
    percent: 100,
  });
  const cleaned = (grams: number, signals = [litter]) => ({
    signals,
    entities: [entity('Measured Box Weight', grams)],
    settings: [
      setting('empty_box_weight', 1690),
      setting('full_litter_weight', 4, { unit: 'kg', step: 0.1 }),
    ],
  });

  it('is not mentioned while it fits', async () => {
    await showBox(cleaned(1700));
    assert.equal(screen.queryByRole('button', { name: 'Not now' }), null);
  });

  it('is replaced by what the box weighed at its last deep clean', async () => {
    const user = userEvent.setup();
    await showBox(cleaned(1750));
    assert.ok(screen.getByText(/weighed 60 g more than the stored weight/));

    await user.click(
      screen.getByRole('button', { name: 'Use last deep clean: 1,750 g' }),
    );
    await user.click(screen.getByRole('button', { name: 'Use this weight' }));
    await waitFor(() =>
      assert.deepEqual(patched, [{ 'dev:number.empty_box_weight': 1750 }]),
    );
  });

  it('is replaced by the litter there is now', async () => {
    const user = userEvent.setup();
    await showBox(cleaned(1690, [full]));
    assert.ok(screen.getByText(/340 g more litter than your full weight/));

    await user.click(
      screen.getByRole('button', { name: 'Use current litter: 4.3 kg' }),
    );
    await user.click(screen.getByRole('button', { name: 'Use as full' }));
    await waitFor(() =>
      assert.deepEqual(patched, [{ 'dev:number.full_litter_weight': 4.3 }]),
    );
  });

  it('stays as it is after "Not now", also at the next look', async () => {
    const user = userEvent.setup();
    await showBox(cleaned(1750));
    await user.click(screen.getByRole('button', { name: 'Not now' }));
    assert.equal(screen.queryByText(/than the stored weight/), null);

    cleanup();
    await showBox(cleaned(1750));
    assert.equal(screen.queryByText(/than the stored weight/), null);
    assert.deepEqual(patched, []);
  });

  it('is not mentioned while the scale is in doubt', async () => {
    await showBox(cleaned(1750, [scaleUnsteady, full]));
    assert.equal(screen.queryByText(/than the stored weight/), null);
    assert.equal(screen.queryByText(/than your full weight/), null);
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
  const showSettings = (options: Parameters<typeof box>[0]) =>
    show(
      <DeviceSettingsTab
        device={box(options)}
        onDirtyChange={() => {}}
        onAddCamera={() => {}}
      />,
    );
  /* What is folded away counts as hidden. */
  const row = (name: string) =>
    within(screen.getByRole('group', { name, hidden: true }));
  const press = (
    user: ReturnType<typeof userEvent.setup>,
    of: string,
    on: string,
  ) => user.click(row(of).getByRole('button', { name: on, hidden: true }));
  const type = async (
    user: ReturnType<typeof userEvent.setup>,
    label: string,
    text: string,
  ) => {
    const field = screen.getByLabelText(label);
    await user.clear(field);
    await user.type(field, text);
  };
  const cats = ['Milo', 'Luna'].flatMap((cat) => [
    entity(`${cat} Weight`, 5),
    entity(`${cat} Daily Visits`, 1),
  ]);

  it('goes from the everyday settings to what the device is', async () => {
    await showSettings({
      entities: cats,
      actions: [action('action.set_cat_weight')],
      settings: [
        setting('litter_change_interval', 30, { unit: 'd' }),
        setting('empty_box_weight', 3291),
      ],
    });

    const headings = screen
      .getAllByRole('heading', { level: 2, hidden: true })
      .map((heading) => heading.textContent);
    assert.deepEqual(headings, [
      'Litter',
      "Cats' weights",
      'Scale setup',
      'About this device',
      'Litterbox',
    ]);
  });

  it('shows how each weight stands', async () => {
    await showSettings({
      settings: [
        setting('litter_change_interval', 30, { unit: 'd' }),
        setting('full_litter_weight', 4.400000095, { unit: 'kg', step: 0.1 }),
        setting('empty_box_weight', 3291),
      ],
    });

    row('Deep clean reminder').getByText('Every 30 days');
    row('Full litter weight').getByText('4.4 kg');
    row('Empty box weight').getByText('3,291 g');
  });

  it('sends only the number that was edited', async () => {
    const user = userEvent.setup();
    await showSettings({
      settings: [
        setting('full_litter_weight', 4.4, { unit: 'kg', step: 0.1, max: 20 }),
        setting('lid_weight', 491),
      ],
    });

    await press(user, 'Full litter weight', 'Edit');
    await type(user, 'Full litter weight (kg)', '4,6');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      assert.deepEqual(patched, [{ 'dev:number.full_litter_weight': 4.6 }]),
    );
  });

  it('names the litter there is now on the button that makes it full', async () => {
    const user = userEvent.setup();
    await showSettings({
      signals: [litterNow],
      settings: [setting('full_litter_weight', 4, { unit: 'kg', step: 0.1 })],
      actions: [action('button.set_full_litter_weight')],
    });

    await press(user, 'Full litter weight', 'Use current litter: 3.6 kg');
    screen.getByText(/weighs 3\.6 kg now/);
    await user.click(screen.getByRole('button', { name: 'Use as full' }));

    await waitFor(() => assert.equal(posted.length, 1));
  });

  it('offers the weight of the last deep clean beside the stored one', async () => {
    const user = userEvent.setup();
    await showSettings({
      entities: [entity('Measured Box Weight', 1702.4)],
      settings: [setting('empty_box_weight', 1690)],
    });

    await press(user, 'Empty box weight', 'Use last deep clean: 1,702 g');
    await user.click(screen.getByRole('button', { name: 'Use this weight' }));
    await waitFor(() =>
      assert.deepEqual(patched, [{ 'dev:number.empty_box_weight': 1702 }]),
    );
  });

  it('offers no weight that is stored already', async () => {
    await showSettings({
      entities: [entity('Measured Box Weight', 1690.015)],
      settings: [setting('empty_box_weight', 1690)],
    });
    assert.equal(screen.queryByText(/Use last deep clean/), null);
  });

  it('offers to weigh the litter where the box does not say how much there is', async () => {
    await showSettings({
      actions: [action('button.set_full_litter_weight')],
    });

    row('Full litter weight').getByRole('button', {
      name: 'Weigh now',
      hidden: true,
    });
  });

  it('refuses a number the box would not take', async () => {
    const user = userEvent.setup();
    await showSettings({
      settings: [
        setting('litter_change_interval', 30, { unit: 'd', min: 7, max: 30 }),
      ],
    });

    await press(user, 'Deep clean reminder', 'Edit');
    await type(user, 'Deep clean reminder (d)', '60');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    screen.getByText('Enter a number from 7 to 30');
    assert.deepEqual(patched, []);
  });

  it("leaves out what only tunes the box's own verdicts", async () => {
    await showSettings({
      settings: [
        setting('classification_threshold', 4),
        setting('still_limit', 1.5),
        setting('lid_weight', 491),
      ],
    });

    row('Lid weight');
    assert.equal(screen.queryByText(/threshold|still_limit/), null);
  });

  it('still offers a setting it has no place for', async () => {
    await showSettings({ settings: [setting('night_light', 3)] });
    screen.getByText('night_light');
  });

  describe("the cats' weights", () => {
    const showCats = (entities = cats) =>
      showSettings({ entities, actions: [action('action.set_cat_weight')] });
    const correct = async (user: ReturnType<typeof userEvent.setup>) => {
      await user.click(
        screen.getByRole('button', { name: 'Correct a weight' }),
      );
      return within(await screen.findByRole('dialog'));
    };

    it('are only shown, with one way to correct them', async () => {
      await showCats();

      for (const cat of ['Milo', 'Luna']) {
        row(cat).getByText('5.00 kg');
        assert.equal(row(cat).queryByRole('button'), null);
      }
    });

    it("are corrected under the cat's own number", async () => {
      const user = userEvent.setup();
      await showCats();

      const dialog = await correct(user);
      await user.click(dialog.getByRole('radio', { name: 'Luna' }));
      dialog.getByText('Now 5.00 kg');
      await type(user, 'Weight (kg)', '5.4');
      await user.click(dialog.getByRole('button', { name: 'Save' }));

      await waitFor(() =>
        assert.deepEqual(posted[0]?.data, { cat: 2, weight: 5.4 }),
      );
    });

    it('warn of one the box may not know the cat by', async () => {
      const user = userEvent.setup();
      await showCats();

      const dialog = await correct(user);
      await type(user, 'Weight (kg)', '5,6');
      dialog.getByText(/more than 10% from 5\.00 kg.*Milo/);
      await user.click(dialog.getByRole('button', { name: 'Save anyway' }));

      await waitFor(() =>
        assert.deepEqual(posted[0]?.data, { cat: 1, weight: 5.6 }),
      );
    });

    const unlike = [
      entity('Milo Weight', 5),
      entity('Milo Daily Visits', 1),
      entity('Luna Weight', 7),
      entity('Luna Daily Visits', 0),
    ];

    it("warn of one that is like the other cat's", async () => {
      const user = userEvent.setup();
      await showCats(unlike);

      const dialog = await correct(user);
      await user.click(dialog.getByRole('radio', { name: 'Luna' }));
      await type(user, 'Weight (kg)', '5.2');

      const warning = dialog.getByText(/close to Milo's weight, 5\.00 kg/);
      assert.ok(warning.closest('[role="status"]'));
      dialog.getByRole('button', { name: 'Save anyway' });
    });

    it('say whose could not be sent', async () => {
      const user = userEvent.setup();
      await showCats(unlike);
      const answer = apiClient.defaults.adapter;
      apiClient.defaults.adapter = async () => {
        throw new AxiosError('refused', 'ERR_BAD_REQUEST');
      };
      try {
        const dialog = await correct(user);
        await user.click(dialog.getByRole('radio', { name: 'Luna' }));
        await user.click(dialog.getByRole('button', { name: 'Save' }));

        const failure = await screen.findByRole('alert');
        assert.match(failure.textContent, /^Luna: ./);
      } finally {
        apiClient.defaults.adapter = answer;
      }
    });

    it('refuse one no cat has', async () => {
      const user = userEvent.setup();
      await showCats();

      const dialog = await correct(user);
      await type(user, 'Weight (kg)', '5400');
      await user.click(dialog.getByRole('button', { name: 'Save anyway' }));

      dialog.getByText('Enter a number from 1 to 20');
      assert.equal(posted.length, 0);
    });

    it('ask for a first one only where there is none', async () => {
      const user = userEvent.setup();
      await showCats([
        entity('Milo Weight', 5),
        entity('Milo Daily Visits', 1),
        entity('Luna Weight', null),
        entity('Luna Daily Visits', 0),
      ]);

      row('Luna').getByText('No weight yet');
      assert.equal(row('Milo').queryByRole('button'), null);
      await user.click(
        row('Luna').getByRole('button', { name: 'Set starting weight' }),
      );
      const dialog = within(
        await screen.findByRole('dialog', { name: "Set Luna's weight" }),
      );
      assert.equal(dialog.queryByRole('radio'), null);
      await type(user, 'Weight (kg)', '4.2');
      await user.click(dialog.getByRole('button', { name: 'Save' }));

      await waitFor(() =>
        assert.deepEqual(posted[0]?.data, { cat: 2, weight: 4.2 }),
      );
    });
  });

  describe('calibrating', () => {
    const calibrating = (step: string) => ({
      entities: [entity('Calibration Step', step, 'text_sensor')],
      actions: [action('button.calibrate_scale')],
      settings: [setting('calibration_known_weight', 5277, { min: 1000 })],
    });

    it('tells the box a new known weight before it is pressed', async () => {
      const user = userEvent.setup();
      await showSettings(calibrating('Ready'));

      await press(user, 'Calibration', 'Calibrate scale');
      await type(user, 'Known weight (g)', '1969');
      await user.click(screen.getByRole('button', { name: 'Continue' }));

      await waitFor(() => assert.equal(posted.length, 1));
      assert.deepEqual(patched, [
        { 'dev:number.calibration_known_weight': 1969 },
      ]);
    });

    it('asks for the known weight at the second step, unfolded', async () => {
      const user = userEvent.setup();
      await showSettings(calibrating('Add weight, press again'));

      assert.equal(
        screen.getByText('Scale setup').closest('details')?.open,
        true,
      );
      await press(user, 'Calibration', 'Calibrate scale');
      screen.getByText('Is the known weight on the scale?');
    });
  });

  it('still offers an action it has no place for', async () => {
    await showSettings({ actions: [action('button.restart')] });
    screen.getByText('button.restart');
  });
});
