import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AxiosError } from 'axios';
import {
  createDefaultSettingsResponse,
  type BoxOrdersDTO,
  type StayAwakeDTO,
} from 'shared';

import { MissedCleans } from '../litterbox/MissedCleans.tsx';
import { SleepingBoxSettings } from '../litterbox/SleepingBoxSettings.tsx';
import { SleepingBoxSetup } from '../litterbox/SleepingBoxSetup.tsx';
import apiClient from '@/api/apiClient';
import RegionalPreferencesProvider from '@/contexts/RegionalPreferencesProvider';
import { renderWithProviders } from '@/test/render.tsx';

const NOTHING_ASKED: BoxOrdersDTO = {
  current: {
    litter_full_kg: 4.4,
    deep_clean_days: 21,
    box_g: 1500,
    lid_g: 400,
    scale_kg: 4.6,
  },
  live: null,
  isAtZero: false,
  cats: [{ key: 'cat1_kg', name: 'Miso', kg: 4.1 }],
  settings: null,
  clean: null,
  nextCheckIn: '2100-01-01T12:30:00.000Z',
  isLate: false,
};
const ASKED_AT = '2100-01-01T12:00:00.000Z';
const FULL_WAITS: BoxOrdersDTO = {
  ...NOTHING_ASKED,
  settings: { state: 'waiting', at: ASKED_AT, values: { litter_full_kg: 4.6 } },
};
const SCOOP_WAITS: BoxOrdersDTO = {
  ...NOTHING_ASKED,
  clean: { state: 'waiting', at: ASKED_AT, what: 'scoop' },
};
const ASLEEP: StayAwakeDTO = {
  state: 'off',
  until: null,
  nextCheckIn: '2100-01-01T12:30:00.000Z',
  webPage: null,
};
const AWAKE: StayAwakeDTO = {
  state: 'awake',
  until: '2100-01-01T13:00:00.000Z',
  nextCheckIn: null,
  webPage: 'http://litterbox-2.local/',
};
const SETTINGS = {
  ...createDefaultSettingsResponse(),
  timezone: 'Asia/Tokyo',
  time_format: 'h24',
};

describe('a sleeping litter box', () => {
  let orders: BoxOrdersDTO | null;
  /** What the server answers a change with. */
  let next: BoxOrdersDTO;
  let isRefusing: boolean;
  let stayAwake: StayAwakeDTO;
  let asked: unknown[];
  let client: QueryClient;

  beforeEach(() => {
    orders = NOTHING_ASKED;
    next = FULL_WAITS;
    isRefusing = false;
    stayAwake = ASLEEP;
    asked = [];
    client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { gcTime: 0 } },
    });
    apiClient.defaults.adapter = async (config) => {
      const respond = (data: unknown) => ({
        data,
        status: 200,
        statusText: '',
        headers: {},
        config,
      });
      if (config.url === '/settings') return respond(SETTINGS);
      if (config.url?.endsWith('/stay-awake')) return respond(stayAwake);
      if (config.method === 'get') return respond(orders);
      asked.push(JSON.parse(String(config.data)));
      if (isRefusing) throw new AxiosError('refused', 'ERR_BAD_REQUEST');
      orders = next;
      return respond(orders);
    };
  });

  afterEach(() => {
    cleanup();
    client.clear();
  });

  const show = (element: React.ReactElement) =>
    renderWithProviders(
      <QueryClientProvider client={client}>
        <RegionalPreferencesProvider>{element}</RegionalPreferencesProvider>
      </QueryClientProvider>,
    );
  const row = (name: string) => screen.findByRole('group', { name });
  const press = async (within_: HTMLElement, name: string | RegExp) =>
    userEvent.click(within(within_).getByRole('button', { name }));

  describe('its settings', () => {
    const showSettings = () => show(<SleepingBoxSettings deviceId={7} />);

    it('stand as the box last said', async () => {
      showSettings();

      assert.ok(within(await row('Full litter weight')).getByText('4.4 kg'));
      assert.ok(
        within(await row('Deep clean reminder')).getByText('Every 21 days'),
      );
      assert.ok(within(await row('Miso')).getByText('4.1 kg'));
    });

    it('are left out when the box takes none from the app', async () => {
      orders = null;
      showSettings();

      await waitFor(() => assert.equal(client.isFetching(), 0));
      assert.equal(screen.queryByRole('group'), null);
    });

    it('are sent one at a time, and say when the box will take it', async () => {
      showSettings();
      const full = await row('Full litter weight');
      await press(full, 'Edit');
      const dialog = await screen.findByRole('dialog');
      const field = within(dialog).getByRole('textbox');
      await userEvent.clear(field);
      await userEvent.type(field, '4.6');
      await press(dialog, 'Save');

      await within(full).findByText(/Changing to 4\.6 kg\..*21:30/);
      assert.ok(within(full).getByText('4.4 kg'));
      assert.deepEqual(asked, [{ litter_full_kg: 4.6 }]);
    });

    it('can have a waiting change taken back', async () => {
      orders = FULL_WAITS;
      next = NOTHING_ASKED;
      showSettings();
      const full = await row('Full litter weight');
      await press(full, 'Cancel change');

      await waitFor(() =>
        assert.equal(within(full).queryByText(/Changing/), null),
      );
      assert.deepEqual(asked, [{ litter_full_kg: null }]);
    });

    it('keep the question open when a change is not saved', async () => {
      isRefusing = true;
      showSettings();
      await press(await row('Miso'), 'Edit');
      const dialog = await screen.findByRole('dialog');
      await press(dialog, 'Save');

      await within(dialog).findByText('The change could not be saved.');
    });

    for (const [what, change, text] of [
      ['the box is late', { isLate: true, nextCheckIn: null }, /missed its/],
      [
        'the box did not take it',
        {
          settings: {
            state: 'not_taken',
            at: ASKED_AT,
            values: { litter_full_kg: 4.6 },
          },
        },
        /hasn't taken it yet/,
      ],
      [
        'the box refused it',
        {
          settings: {
            state: 'refused',
            at: ASKED_AT,
            values: { litter_full_kg: 4.6 },
          },
        },
        "The box didn't accept 4.6 kg.",
      ],
      [
        'the box has it',
        {
          settings: {
            state: 'applied',
            at: ASKED_AT,
            values: { litter_full_kg: 4.6 },
          },
        },
        /^Changed .*21:00/,
      ],
    ] as const satisfies [string, Partial<BoxOrdersDTO>, string | RegExp][]) {
      it(`say when ${what}`, async () => {
        orders = { ...FULL_WAITS, ...change };
        showSettings();

        await within(await row('Full litter weight')).findByText(text);
        assert.equal(
          within(await row('Miso')).getByRole('status').textContent,
          '',
        );
      });
    }
  });

  describe('weighing its litter as full', () => {
    const weighNow = async () =>
      within(await row('Full litter weight')).getByRole('button', {
        name: 'Weigh now',
      });
    const showWith = async (live: BoxOrdersDTO['live']) => {
      orders = { ...NOTHING_ASKED, live };
      show(<SleepingBoxSettings deviceId={7} />);
      return weighNow();
    };

    it('has to wait while the box sleeps', async () => {
      assert.ok((await showWith(null)).hasAttribute('disabled'));
    });

    it('has to wait while the box moves', async () => {
      const button = await showWith({ kg: 9.1, litter_kg: null });

      assert.ok(button.hasAttribute('disabled'));
    });

    it('names the weight, then sends it', async () => {
      await userEvent.click(await showWith({ kg: 4.612, litter_kg: 2.86 }));
      const dialog = await screen.findByRole('dialog');
      within(dialog).getByText(/weighs 2\.9 kg now/);
      await press(dialog, 'Weigh now');

      await waitFor(() => assert.deepEqual(asked, [{ litter_full_kg: 2.9 }]));
    });
  });

  it('cannot take a weight from a box that has begun to move', async () => {
    orders = { ...NOTHING_ASKED, live: { kg: 4.612, litter_kg: 2.9 } };
    show(<SleepingBoxSettings deviceId={7} />);
    await press(await row('Full litter weight'), 'Weigh now');
    const dialog = await screen.findByRole('dialog');
    client.setQueriesData(
      { predicate: ({ state }) => state.data === orders },
      { ...orders, live: { kg: 9.1, litter_kg: null } },
    );

    await within(dialog).findByText(/Wait until the box stands still/);
    const confirm = within(dialog).getByRole('button', { name: 'Weigh now' });
    assert.ok(confirm.hasAttribute('disabled'));
  });

  describe('its setup', () => {
    const PAGES = {
      Calibration: 'http://litterbox-2.local/calibrate',
      Diagnostics: 'http://litterbox-2.local/status',
      "All the box's settings": 'http://litterbox-2.local/?all=1',
    };
    const showSetup = async () => {
      show(<SleepingBoxSetup deviceId={7} />);
      await screen.findByText(/^(Keeps the box on|Awake until)/);
    };
    const shown = (name: string) =>
      screen.findByRole('group', { name, hidden: true });

    it('shows what the box last said, but changes nothing while it sleeps', async () => {
      await showSetup();

      within(await shown('On the scale')).getByText(
        '4.6 kg at the last check-in',
      );
      for (const [name, value] of [
        ['Empty box weight', '1,500 g'],
        ['Lid weight', '400 g'],
      ]) {
        const group = await shown(name);
        within(group).getByText(value);
        const edit = within(group).getByRole('button', { hidden: true });
        assert.ok(edit.hasAttribute('disabled'));
      }
    });

    it('opens no page of a box that sleeps', async () => {
      await showSetup();

      for (const name of Object.keys(PAGES)) {
        const open = within(await shown(name)).getByRole('button', {
          hidden: true,
        });
        assert.ok(open.hasAttribute('disabled'));
      }
      assert.equal(screen.getAllByText(/need the box awake/).length, 2);
    });

    it('links to the pages of a box that is awake', async () => {
      stayAwake = AWAKE;
      await showSetup();

      for (const [name, href] of Object.entries(PAGES)) {
        const link = await within(await shown(name)).findByRole('link', {
          hidden: true,
        });
        assert.equal(link.getAttribute('href'), href);
      }
      assert.equal(screen.queryByText(/need the box awake/), null);
    });

    it('gives the live weight, and changes the empty box weight, while awake', async () => {
      stayAwake = AWAKE;
      orders = { ...NOTHING_ASKED, live: { kg: 9.1, litter_kg: null } };
      await showSetup();
      within(await shown('On the scale')).getByText('9.1 kg');
      const box = await shown('Empty box weight');
      await waitFor(() =>
        assert.ok(!within(box).getByRole('button').hasAttribute('disabled')),
      );
      await press(box, 'Edit');
      const dialog = await screen.findByRole('dialog');
      const field = within(dialog).getByRole('textbox');
      await userEvent.clear(field);
      await userEvent.type(field, '1690');
      await press(dialog, 'Save');

      await waitFor(() => assert.deepEqual(asked, [{ box_g: 1690 }]));
    });

    it('still opens the pages of a box that takes no settings from the app', async () => {
      stayAwake = AWAKE;
      orders = null;
      await showSetup();

      await within(await shown('Calibration')).findByRole('link');
      assert.equal(screen.queryByText('Empty box weight'), null);
    });
  });

  describe('a clean it did not notice', () => {
    const showCleans = async () => {
      show(<MissedCleans deviceId={7} />);
      await userEvent.click(await screen.findByText('Clean not noticed?'));
    };
    const button = (name: string) => screen.getByRole('button', { name });

    it('is told to the box after a question', async () => {
      next = SCOOP_WAITS;
      await showCleans();
      await userEvent.click(button('Scoop not noticed'));
      const dialog = await screen.findByRole('dialog');
      assert.deepEqual(asked, []);
      await press(dialog, 'Set to zero');

      await screen.findByText(/next check-in, about 21:30/);
      assert.deepEqual(asked, [{ what: 'scoop' }]);
    });

    it('can be taken back, and holds up the other kind until then', async () => {
      orders = SCOOP_WAITS;
      next = NOTHING_ASKED;
      await showCleans();
      assert.ok(button('Deep clean not noticed').hasAttribute('disabled'));
      await userEvent.click(button('Cancel “Scoop not noticed”'));

      await waitFor(() => button('Scoop not noticed'));
      assert.deepEqual(asked, [{ what: null }]);
    });

    it('is not there to tell when the box is at zero', async () => {
      orders = { ...NOTHING_ASKED, isAtZero: true };
      await showCleans();

      assert.ok(button('Scoop not noticed').hasAttribute('disabled'));
      assert.ok(!button('Deep clean not noticed').hasAttribute('disabled'));
    });

    it('says when something happened in the box first', async () => {
      orders = {
        ...NOTHING_ASKED,
        clean: { state: 'changed', at: ASKED_AT, what: 'scoop' },
      };
      await showCleans();

      await screen.findByText(/^Not done, because/);
    });
  });
});
