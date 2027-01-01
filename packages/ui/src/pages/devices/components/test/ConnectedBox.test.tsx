import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createDefaultSettingsResponse,
  type BoxOrdersDTO,
  type DeviceSignal,
  type EntityDTO,
  type GetDeviceFirmwareResponseDTO,
  type GetDeviceResponseDTO,
} from 'shared';

import DeviceSettingsTab from '../DeviceSettingsTab.tsx';
import { ProviderDeviceView } from '../ProviderDeviceView.tsx';
import apiClient from '@/api/apiClient';
import RegionalPreferencesProvider from '@/contexts/RegionalPreferencesProvider';
import { renderWithProviders } from '@/test/render.tsx';

const ASKED_AT = '2100-01-01T12:00:00.000Z';
const ONLINE: BoxOrdersDTO = {
  current: {
    litter_full_kg: 4.4,
    deep_clean_days: 21,
    box_g: 1500,
    lid_g: 400,
    measured_box_g: null,
    auto_box_weight: null,
    auto_full_litter: null,
    scale_kg: 4.6,
  },
  live: { kg: 4.7, litter_kg: 2.8, cat_inside: false, box_state: 'normal' },
  isAtZero: false,
  cats: [{ key: 'cat1_kg', name: 'Miso', kg: 4.1 }],
  settings: null,
  clean: null,
  nextCheckIn: null,
  isLate: false,
  isAlwaysOn: true,
  hasCalibrationPage: true,
  webPage: 'http://litterbox.local/',
};
const OFFLINE: BoxOrdersDTO = { ...ONLINE, live: null, webPage: null };
const FAULT = {
  key: 'scale_fault',
  label_key: 'devices.signals.scale_fault',
  value: { kind: 'flag', on: true, key: 'devices.signals.values.check_wiring' },
  display: { kind: 'none' },
  icon: 'scale',
  category: 'primary',
} as DeviceSignal;

const UPDATES: GetDeviceFirmwareResponseDTO = {
  running: '0a1b2c3d',
  files: [],
  sends: [
    {
      id: 'aaaa0001',
      build: '7be20312',
      state: 'waiting',
      reason: null,
      sentAt: '2026-12-16T09:00:00.000Z',
      finishedAt: null,
      unseen: false,
    },
  ],
};

const reading = (
  name: string,
  value: unknown,
  more: Partial<EntityDTO> = {},
): EntityDTO => ({
  id: name,
  name,
  type: 'sensor',
  value,
  ...more,
});

const box = (more: Partial<GetDeviceResponseDTO> = {}): GetDeviceResponseDTO =>
  ({
    id: 7,
    provider_account_id: 1,
    camera_link: null,
    recognition: null,
    live_feed: false,
    provider: 'mqtt',
    external_id: 'litterbox',
    name: 'Litterbox',
    type: 'litterbox',
    config: { node: 'litterbox', power: 'mains' },
    stored_secrets: [],
    enabled: true,
    account_enabled: true,
    account_health_state: null,
    last_seen: '2026-12-16T09:00:00.000Z',
    status: 'online',
    model: null,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    signals: [],
    state: {
      entities: [
        reading('Box State', 'normal'),
        reading('Zero Drift', -4, { unit: 'g', accuracyDecimals: 0 }),
        reading('Uptime', 7560, { unit: 's' }),
        reading('Reset Reason', 'Power On'),
        reading('Chip Temperature', 41.6, { unit: '°C', accuracyDecimals: 1 }),
      ],
    },
    ...more,
  }) as GetDeviceResponseDTO;

describe('a litter box that stays connected over MQTT', () => {
  let orders: BoxOrdersDTO;
  let requested: string[];
  let device: GetDeviceResponseDTO;
  let client: QueryClient;

  beforeEach(() => {
    orders = ONLINE;
    requested = [];
    device = box();
    client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { gcTime: 0 } },
    });
    apiClient.defaults.adapter = (config) => {
      const url = config.url ?? '';
      requested.push(url);
      const answers = new Map<string, unknown>([
        ['/settings', createDefaultSettingsResponse()],
        ['/events', { data: [], total: 0 }],
        ['/devices/7/scale-repair', { repaired_at: null }],
        ['/devices/7/box-orders', orders],
        ['/devices/7', device],
        ['/devices/7/firmware', UPDATES],
        [
          '/devices/providers',
          [
            {
              name: 'mqtt',
              internal: false,
              category: 'local',
              capabilities: {
                supports_visit_rules: true,
                supports_stay_awake: true,
                supports_firmware: true,
              },
            },
          ],
        ],
      ]);
      return Promise.resolve({
        data: answers.get(url) ?? [],
        status: 200,
        statusText: '',
        headers: {},
        config,
      });
    };
  });

  afterEach(() => {
    cleanup();
    client.clear();
  });

  const show = (page: React.ReactElement) =>
    renderWithProviders(
      <QueryClientProvider client={client}>
        <RegionalPreferencesProvider>{page}</RegionalPreferencesProvider>
      </QueryClientProvider>,
      { router: {} },
    );
  const settled = () =>
    waitFor(() => assert.equal(client.isFetching(), 0, 'still loading'));
  const asked = (what: string) => requested.filter((url) => url.includes(what));

  describe('its page', () => {
    const showPage = async (device = box()) => {
      await show(<ProviderDeviceView device={device} />);
      await settled();
    };
    const scoop = () =>
      screen.getByRole('button', { name: 'Scoop not noticed', hidden: true });

    it('gives its readings, and asks for no battery', async () => {
      await showPage();
      for (const text of [
        'In place',
        '-4 g',
        '2.1 h',
        'Power On',
        'Chip temperature (ESP32)',
        '41.6 °C',
      ]) {
        assert.ok(screen.getByText(text), text);
      }
      assert.deepEqual(asked('battery'), []);
    });

    it('asks about an empty box that weighed something else', async () => {
      const current = { ...ONLINE.current, measured_box_g: 1420 };
      orders = { ...ONLINE, current };
      await showPage();
      assert.ok(screen.getByText(/weighed 80 g less than the stored weight/));
    });

    it('still asks with the automatic updates on, as they wait for the next clean or refill', async () => {
      const current = {
        ...ONLINE.current,
        measured_box_g: 1420,
        auto_box_weight: true,
        auto_full_litter: true,
      };
      orders = { ...ONLINE, current };
      const litter = {
        key: 'litter_remaining',
        label_key: 'devices.signals.litter_remaining',
        value: { kind: 'number', value: 4.8, unit: 'kg', decimals: 1 },
        display: { kind: 'none' },
        icon: 'litter',
        category: 'primary',
      } as DeviceSignal;
      await showPage(box({ signals: [litter] }));
      assert.ok(screen.getByText(/weighed 80 g less than the stored weight/));
      assert.ok(screen.getByText(/400 g more litter than your full weight/));
    });

    it('does not ask again while the new weight is on its way', async () => {
      const current = { ...ONLINE.current, measured_box_g: 1420 };
      const values = { box_g: 1420 };
      const settings = { state: 'waiting' as const, at: ASKED_AT, values };
      orders = { ...ONLINE, current, settings };
      await showPage();
      assert.equal(screen.queryByText(/than the stored weight/), null);
    });

    it('says that a cat is inside, and waits with a scoop until it is out', async () => {
      orders = { ...ONLINE, live: { ...ONLINE.live!, cat_inside: true } };
      await showPage();
      assert.ok(screen.getByText('A cat is inside'));
      assert.ok(scoop().hasAttribute('disabled'));
      assert.ok(screen.getByText('Not available until the cat is out.'));
    });

    it('asks no box that is connected directly for orders', async () => {
      await showPage(box({ provider: 'esphome', config: { host: 'a' } }));
      assert.deepEqual(asked('box-orders'), []);
    });

    it('cannot be told of a scoop while the scale has a fault', async () => {
      await showPage(box({ signals: [FAULT] }));
      assert.ok(scoop().hasAttribute('disabled'));
      assert.ok(screen.getByText('Not available until the scale is working.'));
    });

    it('says of a scoop that it happens now, not at a check-in', async () => {
      await showPage();
      await userEvent.click(screen.getByText('Clean not noticed?'));
      await userEvent.click(scoop());
      const dialog = await screen.findByRole('dialog');
      within(dialog).getByText(/once nothing moves/);
      assert.equal(within(dialog).queryByText(/check-in/), null);
    });
  });

  describe('its settings', () => {
    const showSettings = async () => {
      await show(
        <DeviceSettingsTab
          device={device}
          onDirtyChange={() => {}}
          onAddCamera={() => {}}
        />,
      );
      await settled();
    };
    const row = (name: string) =>
      screen.getByRole('group', { name, hidden: true });

    it('are those of a battery box, without what only that needs', async () => {
      await showSettings();
      row('Full litter weight');
      row('Miso');
      assert.ok(screen.getByText('Scale setup'));
      assert.equal(screen.queryByText(/Stay awake/), null);
      assert.deepEqual(asked('stay-awake'), []);
    });

    it('shows the firmware card on its settings', async () => {
      await showSettings();
      assert.ok(
        screen.getByRole('button', {
          name: 'Upload firmware file',
          hidden: true,
        }),
      );
    });

    it('says it collects an update once it is idle', async () => {
      await showSettings();
      screen.getByText(
        'The box will collect it once nobody is in it and it has been still for 10 seconds.',
      );
      assert.equal(screen.queryByText(/awake/i), null);
    });

    it('says an offline one collects it when it next checks in', async () => {
      device = box({ status: 'offline' });
      await showSettings();
      screen.getByText('The box will collect it when it next checks in.');
    });

    it('can be changed while it is online, and its pages opened', async () => {
      await showSettings();
      within(row('On the scale')).getByText('4.7 kg');
      const edit = within(row('Empty box weight')).getByRole('button', {
        hidden: true,
      });
      assert.ok(!edit.hasAttribute('disabled'));
      for (const [name, href] of [
        ['Calibration', 'http://litterbox.local/calibrate'],
        ["The box's own page", 'http://litterbox.local/'],
      ]) {
        const link = within(row(name)).getByRole('link', { hidden: true });
        assert.equal(link.getAttribute('href'), href);
      }
    });

    it('offer no calibration page the box does not have', async () => {
      orders = { ...ONLINE, hasCalibrationPage: false };
      await showSettings();
      assert.equal(
        screen.queryByRole('group', { name: 'Calibration', hidden: true }),
        null,
      );
    });

    it('wait for a box that is offline, and say so', async () => {
      orders = {
        ...OFFLINE,
        settings: {
          state: 'waiting',
          at: ASKED_AT,
          values: { litter_full_kg: 4.6 },
        },
      };
      await showSettings();
      within(row('Full litter weight')).getByText(
        'Changing to 4.6 kg. The box is offline. It takes this when it is back.',
      );
      screen.getByText(/need the box to be online/);
      assert.equal(screen.queryByText(/awake/i), null);
    });

    it('do not speak of a check-in when the box has not taken one', async () => {
      orders = {
        ...ONLINE,
        settings: {
          state: 'not_taken',
          at: ASKED_AT,
          values: { litter_full_kg: 4.6 },
        },
      };
      await showSettings();
      within(row('Full litter weight')).getByText(
        "Changing to 4.6 kg. The box hasn't taken it yet. It tries again by itself.",
      );
    });

    it('say what weighing the litter waits for', async () => {
      orders = OFFLINE;
      await showSettings();
      screen.getByText('Weigh now needs the box to be online.');
    });

    it('hide automatic weight switches when unsupported, and toggle them when supported', async () => {
      await showSettings();
      assert.equal(
        screen.queryByRole('switch', { name: 'Auto-update empty box weight' }),
        null,
      );
      assert.equal(
        screen.queryByRole('switch', { name: 'Auto-raise full litter weight' }),
        null,
      );
      cleanup();

      const sent: unknown[] = [];
      apiClient.patch = (async (_url: string, body: unknown) => {
        sent.push(body);
        return { data: orders };
      }) as typeof apiClient.patch;

      orders = {
        ...ONLINE,
        current: {
          ...ONLINE.current,
          auto_box_weight: false,
          auto_full_litter: false,
        },
      };
      await showSettings();
      const boxSwitch = screen.getByRole('switch', {
        name: 'Auto-update empty box weight',
        hidden: true,
      }) as HTMLInputElement;
      const fullSwitch = screen.getByRole('switch', {
        name: 'Auto-raise full litter weight',
        hidden: true,
      }) as HTMLInputElement;
      // The same row as its neighbours, or it loses their spacing and dividers.
      for (const each of [boxSwitch, fullSwitch]) {
        const row = each.closest('.box-setting-row');
        assert.ok(
          row?.parentElement?.querySelector(
            ':scope > .box-setting-row + .box-setting-row',
          ),
        );
      }
      assert.equal(boxSwitch.checked, false);
      assert.equal(fullSwitch.checked, false);

      await userEvent.click(boxSwitch);
      await waitFor(() => assert.deepEqual(sent, [{ auto_box_weight: true }]));
    });
  });
});
