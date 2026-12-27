import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import {
  createDefaultSettingsResponse,
  DEFAULT_LITTERBOX_BOX_RULES,
  DEFAULT_LITTERBOX_PET_RULES,
  type LitterboxRulesDTO,
  type LitterboxRulesPreviewDTO,
} from 'shared';

import LitterboxRulesPage from '../LitterboxRulesPage.tsx';
import DeviceDetails from '../../devices/DeviceDetails.tsx';
import apiClient from '@/api/apiClient';
import RegionalPreferencesProvider from '@/contexts/RegionalPreferencesProvider';
import { renderWithProviders } from '@/test/render.tsx';

const RULES: LitterboxRulesDTO = {
  box: {
    ...DEFAULT_LITTERBOX_BOX_RULES,
    min_still_s: 7,
    min_still_with_waste_s: 5,
  },
  pets: [
    { pet_id: 1, ...DEFAULT_LITTERBOX_PET_RULES },
    { pet_id: 2, ...DEFAULT_LITTERBOX_PET_RULES },
  ],
};

const PREVIEW: LitterboxRulesPreviewDTO = {
  visits: 190,
  changes: [
    {
      event_id: 11,
      timestamp: '2026-05-17T10:01:00.000Z',
      from: { pet_id: 1, elimination_type: 'no_elimination' },
      to: { pet_id: 1, elimination_type: 'urination' },
    },
  ],
  weight_changes: 4,
  reviewed: { total: 3, matching: 3 },
};

interface Request {
  method: string;
  url: string;
  data: unknown;
}

const requests: Request[] = [];
let rescoreFails = false;
let previewResult = PREVIEW;
/** While set, the answers to requests whose URL ends this way wait for it. */
let held: { suffix: string; until: Promise<void> } | null = null;

/** Holds such answers back until the returned function is called. */
function hold(suffix: string) {
  let release = () => {};
  const until = new Promise<void>((resolve) => {
    release = resolve;
  });
  held = { suffix, until };
  return release;
}

apiClient.defaults.adapter = async (config) => {
  const method = config.method?.toUpperCase() ?? '';
  const url = config.url ?? '';
  const data: unknown =
    typeof config.data === 'string' ? JSON.parse(config.data) : config.data;
  if (method !== 'GET') requests.push({ method, url, data });
  const respond = (body: unknown) => ({
    data: body,
    status: 200,
    statusText: 'OK',
    headers: {},
    config,
  });
  if (held && url.endsWith(held.suffix)) await held.until;
  if (url.endsWith('/preview')) return respond(previewResult);
  if (url.endsWith('/reidentify')) {
    if (rescoreFails) throw new Error('re-score failed');
    return respond({});
  }
  if (method === 'PUT') return respond(data);
  return respond(RULES);
};

const queryClients: QueryClient[] = [];

afterEach(() => {
  cleanup();
  requests.splice(0);
  rescoreFails = false;
  previewResult = PREVIEW;
  held = null;
  for (const client of queryClients.splice(0)) client.clear();
});

const PETS = [
  { id: 1, name: 'Light cat', closed_at: null },
  { id: 2, name: 'Heavy cat', closed_at: null },
];

interface Seed {
  device?: Record<string, unknown>;
  rules?: LitterboxRulesDTO;
  pets?: { id: number; name: string; closed_at: string | null }[];
  numberFormat?: 'decimal_comma';
}

async function renderAt(path: string, seed: Seed = {}) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity, staleTime: Infinity },
      mutations: { retry: false, gcTime: 0 },
    },
  });
  queryClients.push(client);
  client.setQueryData(['settings'], {
    ...createDefaultSettingsResponse(),
    ...(seed.numberFormat ? { number_format: seed.numberFormat } : {}),
  });
  client.setQueryData(['pets'], seed.pets ?? PETS);
  if (seed.rules) client.setQueryData(['litterboxRules', 5], seed.rules);
  client.setQueryData(['devices'], []);
  client.setQueryData(
    ['providers'],
    [
      { name: 'esphome', capabilities: { supports_visit_rules: true } },
      { name: 'surepet', capabilities: {} },
    ],
  );
  client.setQueryData(['device', 5], {
    id: 5,
    name: 'Hallway box',
    type: 'litterbox',
    provider: 'esphome',
    enabled: true,
    external_id: 'box-1',
    config: {},
    stored_secrets: [],
    ...seed.device,
  });

  const router = createMemoryRouter(
    [
      {
        path: '/settings/devices/:id/litterbox-rules',
        element: <LitterboxRulesPage />,
      },
      { path: '/devices/:id', element: <DeviceDetails /> },
      { path: '/settings/devices', element: <p>device list</p> },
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
  return { router, client };
}

async function renderRulesPage(seed?: Seed) {
  const page = await renderAt('/settings/devices/5/litterbox-rules', seed);
  await screen.findByRole('region', { name: 'This box' });
  return page;
}

const group = (name: string) => within(screen.getByRole('region', { name }));
const field = (groupName: string, label: string) =>
  group(groupName).getByLabelText<HTMLInputElement>(label);
const button = (name: string) =>
  screen.getByRole<HTMLButtonElement>('button', { name });
const saveButton = () => button('Save Changes');
const rescoreSwitch = () =>
  screen.getByRole('switch', {
    name: 'Also re-score past visits in this box',
  });

async function retype(
  user: ReturnType<typeof userEvent.setup>,
  input: HTMLElement,
  value: string,
) {
  await user.clear(input);
  if (value) await user.type(input, value);
}

describe('LitterboxRulesPage', () => {
  it('shows the saved box values and one group per cat', async () => {
    await renderRulesPage();

    assert.equal(field('This box', 'Minimum still').value, '7');
    assert.equal(field('This box', 'Most movement').value, '');
    assert.equal(field('Light cat', 'Minimum still').placeholder, '7');
    assert.ok(group('Heavy cat').getByRole('radio', { name: 'Wobble' }));
    assert.equal(saveButton().disabled, true);
  });

  it('says how far each setting reaches', async () => {
    await renderRulesPage();

    assert.ok(
      group('This box').getByText(
        "Wobble is how much the weight moves while the cat is still: a steady cat is peeing, a moving one is pooping. Still moments shorter than the minimum don't count, and two that are closer together than the merge gap count as one.",
      ),
    );
    const catNote = screen.getByText(
      "Cat rules apply to every litter box. An empty time uses this box's value. Duration calls a squat up to the longest pee a pee. With sway also counts how slowly the cat sways, and uses the longest pee only for squats too short to measure it.",
    );
    assert.equal(
      catNote.nextElementSibling,
      screen.getByRole('region', { name: 'Light cat' }),
    );
    assert.equal(field('This box', 'Most movement').placeholder, 'No limit');
    assert.ok(
      screen.getByText(
        'Visits you reviewed stay as they are, and waste weights never change.',
      ),
    );
  });

  it("writes a range in the user's number format", async () => {
    const user = userEvent.setup();
    await renderRulesPage({ numberFormat: 'decimal_comma' });

    await retype(user, field('This box', 'Most movement'), '0');

    assert.equal(
      group('This box').getByRole('alert').textContent,
      'Enter a number from 0,5 to 100',
    );
  });

  it('forgets unreadable text in a field the new rules hide', async () => {
    const duration = {
      ...RULES,
      pets: [{ ...RULES.pets[0], rule: 'duration' as const }, RULES.pets[1]],
    };
    const { client } = await renderRulesPage({ rules: duration });
    const input = field('Light cat', 'Longest pee');
    Object.defineProperty(input, 'validity', {
      get: () => ({ badInput: true }),
    });
    fireEvent.input(input, { target: { value: '' } });
    assert.equal(saveButton().disabled, true);

    client.setQueryData(['litterboxRules', 5], RULES);

    await waitFor(() =>
      assert.equal(group('Light cat').queryByLabelText('Longest pee'), null),
    );
    assert.equal(button('Preview changes').disabled, false);
    /* Nothing is left that differs from what is saved. */
    assert.equal(saveButton().disabled, true);
  });

  it('reveals "Longest pee" when a cat is set to Duration', async () => {
    const user = userEvent.setup();
    await renderRulesPage();
    assert.equal(group('Light cat').queryByLabelText('Longest pee'), null);

    await user.click(
      group('Light cat').getByRole('radio', { name: 'Duration' }),
    );

    assert.equal(field('Light cat', 'Longest pee').value, '10');
    assert.equal(group('Heavy cat').queryByLabelText('Longest pee'), null);
  });

  it('saves "With sway" as duration and keeps the longest pee', async () => {
    const user = userEvent.setup();
    await renderRulesPage();

    await user.click(
      group('Light cat').getByRole('radio', { name: 'With sway' }),
    );
    assert.equal(field('Light cat', 'Longest pee').value, '10');
    await user.click(button('Preview changes'));
    await screen.findByText('1 of 190 visits would change');

    const { pets } = requests[0].data as typeof RULES;
    assert.deepEqual(pets, [
      { ...RULES.pets[0], rule: 'duration', with_sway: true },
      RULES.pets[1],
    ]);
  });

  it('shows a saved "With sway", and drops it for Duration', async () => {
    const user = userEvent.setup();
    const saved = { ...RULES.pets[0], rule: 'duration' as const };
    await renderRulesPage({
      rules: { ...RULES, pets: [{ ...saved, with_sway: true }, RULES.pets[1]] },
    });
    const radio = (name: string) =>
      group('Light cat').getByRole('radio', { name });
    assert.equal(radio('With sway').getAttribute('aria-checked'), 'true');

    await user.click(radio('Duration'));
    await user.click(button('Preview changes'));
    await screen.findByText('1 of 190 visits would change');

    const { pets } = requests[0].data as typeof RULES;
    assert.deepEqual(pets[0], saved);
  });

  it('previews the unsaved values and lists what would change', async () => {
    const user = userEvent.setup();
    await renderRulesPage();

    await retype(user, field('This box', 'Merge gap'), '3');
    await user.click(button('Preview changes'));

    assert.ok(await screen.findByText('1 of 190 visits would change'));
    assert.ok(screen.getByText('Little or nothing left → Pee'));
    assert.ok(screen.getByText(/· Light cat$/));
    assert.ok(screen.getByText('Cat weight would change on 4 visits'));
    assert.ok(screen.getByText('Visits you reviewed: 3 of 3 match'));
    assert.deepEqual(requests, [
      {
        method: 'POST',
        url: '/devices/5/litterbox-rules/preview',
        data: { ...RULES, box: { ...RULES.box, merge_gap_s: 3 } },
      },
    ]);
  });

  it('lists 50 changes and counts the rest', async () => {
    const user = userEvent.setup();
    await renderRulesPage();
    previewResult = {
      ...PREVIEW,
      changes: Array.from({ length: 53 }, (_, index) => ({
        ...PREVIEW.changes[0],
        event_id: index + 1,
      })),
    };

    await user.click(button('Preview changes'));

    assert.ok(await screen.findByText('53 of 190 visits would change'));
    assert.equal(
      screen.getAllByText('Little or nothing left → Pee').length,
      50,
    );
    assert.ok(screen.getByText('… and 3 more'));
  });

  it('removes the preview results once a value changes', async () => {
    const user = userEvent.setup();
    await renderRulesPage();
    await user.click(button('Preview changes'));
    await screen.findByText('1 of 190 visits would change');

    await retype(user, field('This box', 'Merge gap'), '2');

    assert.equal(screen.queryByText('1 of 190 visits would change'), null);
    assert.equal(screen.queryByText('Little or nothing left → Pee'), null);
  });

  it('saves with one PUT and no re-score', async () => {
    const user = userEvent.setup();
    const { router } = await renderRulesPage();

    await retype(user, field('This box', 'Merge gap'), '3');
    await user.click(saveButton());

    await waitFor(() =>
      assert.equal(router.state.location.pathname, '/devices/5'),
    );
    assert.deepEqual(
      requests.map((r) => `${r.method} ${r.url}`),
      ['PUT /devices/5/litterbox-rules'],
    );
  });

  it('saves then re-scores when the switch is on', async () => {
    const user = userEvent.setup();
    await renderRulesPage();

    await user.click(rescoreSwitch());
    await user.click(saveButton());

    await waitFor(() => assert.equal(requests.length, 2));
    assert.deepEqual(
      requests.map((r) => `${r.method} ${r.url}`),
      [
        'PUT /devices/5/litterbox-rules',
        'POST /devices/5/litterbox-visits/reidentify',
      ],
    );
  });

  it('stays put and says so when the re-score fails after the save', async () => {
    const user = userEvent.setup();
    const { router } = await renderRulesPage();
    rescoreFails = true;

    await retype(user, field('This box', 'Merge gap'), '3');
    await user.click(rescoreSwitch());
    await user.click(saveButton());

    assert.ok(
      await screen.findByText(
        "The rules were saved, but past visits weren't re-scored.",
      ),
    );
    assert.equal(
      router.state.location.pathname,
      '/settings/devices/5/litterbox-rules',
    );
    assert.equal(field('This box', 'Merge gap').value, '3');
    assert.equal(saveButton().disabled, false);
    await user.click(rescoreSwitch());
    assert.equal(saveButton().disabled, true);
  });

  it('keeps edits and follows the rest when the saved rules change underneath', async () => {
    const user = userEvent.setup();
    const { client } = await renderRulesPage();
    await retype(user, field('This box', 'Merge gap'), '3');
    await user.click(button('Preview changes'));
    await screen.findByText('1 of 190 visits would change');

    client.setQueryData(
      ['pets'],
      [PETS[0], { id: 3, name: 'New cat', closed_at: null }],
    );
    client.setQueryData(['litterboxRules', 5], {
      box: { ...RULES.box, wobble_threshold_g: 6 },
      pets: [RULES.pets[0], { ...RULES.pets[1], pet_id: 3 }],
    });

    await screen.findByRole('region', { name: 'New cat' });
    assert.equal(screen.queryByRole('region', { name: 'Heavy cat' }), null);
    assert.equal(field('This box', 'Merge gap').value, '3');
    assert.equal(field('This box', 'Wobble threshold').value, '6');
    assert.equal(screen.queryByText('1 of 190 visits would change'), null);
    assert.equal(saveButton().disabled, false);
  });

  it('follows the saved rules while nothing is edited', async () => {
    const { client } = await renderRulesPage();

    client.setQueryData(['litterboxRules', 5], {
      ...RULES,
      box: { ...RULES.box, merge_gap_s: 4 },
    });

    await waitFor(() =>
      assert.equal(field('This box', 'Merge gap').value, '4'),
    );
    assert.equal(saveButton().disabled, true);
  });

  it('does not show a preview that answers after a value changed', async () => {
    const user = userEvent.setup();
    await renderRulesPage();
    const release = hold('/preview');
    await user.click(button('Preview changes'));
    await waitFor(() => assert.equal(requests.length, 1));

    await retype(user, field('This box', 'Merge gap'), '2');
    release();
    await new Promise((resolve) => setTimeout(resolve, 50));

    assert.equal(screen.queryByText('1 of 190 visits would change'), null);
  });

  it('refuses text an optional number field cannot read', async () => {
    await renderRulesPage();
    const input = field('This box', 'Most movement');
    let badInput = true;
    Object.defineProperty(input, 'validity', { get: () => ({ badInput }) });

    fireEvent.input(input, { target: { value: '' } });

    assert.equal(
      group('This box').getByRole('alert').textContent,
      'Enter a number from 0.5 to 100',
    );
    assert.equal(button('Preview changes').disabled, true);
    assert.equal(saveButton().disabled, true);

    badInput = false;
    fireEvent.input(input, { target: { value: '' } });

    assert.equal(group('This box').queryByRole('alert'), null);
    assert.equal(button('Preview changes').disabled, false);
  });

  it('keeps unreadable text marked when the saved value changes underneath', async () => {
    const { client } = await renderRulesPage();
    const input = field('This box', 'Most movement');
    Object.defineProperty(input, 'validity', {
      get: () => ({ badInput: true }),
    });
    fireEvent.input(input, { target: { value: '' } });

    client.setQueryData(['litterboxRules', 5], {
      ...RULES,
      box: { ...RULES.box, max_movement_g: 20, merge_gap_s: 4 },
    });

    await waitFor(() =>
      assert.equal(field('This box', 'Merge gap').value, '4'),
    );
    assert.equal(input.value, '');
    assert.ok(group('This box').getByRole('alert'));
    assert.equal(saveButton().disabled, true);
  });

  it('saves every value, decimals and an absent limit included', async () => {
    const user = userEvent.setup();
    await renderRulesPage();

    await retype(user, field('This box', 'Merge gap'), '2.5');
    await user.click(saveButton());

    await waitFor(() => assert.equal(requests.length, 1));
    assert.deepEqual(requests[0].data, {
      box: {
        wobble_threshold_g: 4,
        merge_gap_s: 2.5,
        min_still_s: 7,
        min_still_with_waste_s: 5,
        max_movement_g: null,
        cat_weight_method: 'steadiest',
      },
      pets: RULES.pets,
    });
  });

  it('still re-scores when the page is left during the save', async () => {
    const user = userEvent.setup();
    const { router } = await renderRulesPage();
    const release = hold('/litterbox-rules');
    await user.click(rescoreSwitch());
    await user.click(saveButton());
    await waitFor(() => assert.equal(requests.length, 1));

    await router.navigate('/settings/devices');
    await screen.findByText('device list');
    release();

    await waitFor(() =>
      assert.equal(
        requests.at(-1)?.url,
        '/devices/5/litterbox-visits/reidentify',
      ),
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(router.state.location.pathname, '/settings/devices');
  });

  it("keeps a closed profile's group once its error is fixed", async () => {
    const user = userEvent.setup();
    await renderRulesPage({
      pets: [PETS[0], { ...PETS[1], closed_at: '2026-01-01' }],
      rules: {
        ...RULES,
        pets: [RULES.pets[0], { ...RULES.pets[1], min_still_with_waste_s: 9 }],
      },
    });
    const input = field('Heavy cat', 'Minimum still if waste left');

    await retype(user, input, '4');

    assert.equal(field('Heavy cat', 'Minimum still if waste left'), input);
    assert.equal(input.value, '4');
  });

  it('marks a waste minimum above the plain minimum and blocks both actions', async () => {
    const user = userEvent.setup();
    await renderRulesPage();

    await retype(user, field('Heavy cat', 'Minimum still if waste left'), '9');

    assert.equal(
      group('Heavy cat').getByRole('alert').textContent,
      "Can't be longer than the minimum still",
    );
    assert.equal(button('Preview changes').disabled, true);
    assert.equal(saveButton().disabled, true);
  });

  it('treats zero as out of range and an empty required value as missing', async () => {
    const user = userEvent.setup();
    await renderRulesPage();

    await retype(user, field('This box', 'Most movement'), '0');
    assert.equal(
      group('This box').getByRole('alert').textContent,
      'Enter a number from 0.5 to 100',
    );
    assert.equal(saveButton().disabled, true);

    await retype(user, field('This box', 'Most movement'), '');
    await retype(user, field('This box', 'Wobble threshold'), '');
    assert.equal(
      group('This box').getByRole('alert').textContent,
      'Enter a number from 0.5 to 100',
    );
    assert.equal(button('Preview changes').disabled, true);
  });
});

describe('litter box rules link on the Settings tab', () => {
  const link = () => screen.queryByRole('link', { name: /Visit rules/ });

  it('links an ESPHome litter box to its rules', async () => {
    await renderAt('/devices/5?tab=settings');

    assert.equal(
      link()?.getAttribute('href'),
      '/settings/devices/5/litterbox-rules',
    );
  });

  it('has no link on a fountain', async () => {
    await renderAt('/devices/5?tab=settings', {
      device: { type: 'water_fountain' },
    });

    assert.ok(screen.getByRole('textbox', { name: 'Device Name' }));
    assert.equal(link(), null);
  });
});
